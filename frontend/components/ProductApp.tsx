"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { TxBuilder, type Asset } from "@meshsdk/core";
import type { Role as CoreRole } from "@fiscus/core";
import {
  assertProviderReachable,
  buildClaimParts,
  buildDepositParts,
  fetchAuditorReceipts,
  fetchTreasuryBalance,
  fetchTreasuryUtxo,
  fetchVestingStreams,
  formatAda,
  loadProviderUrl,
  makeProvider,
  readPeriodUsage,
  saveProviderUrl,
  type ReceiptView,
  type VestingStream,
} from "@/lib/chain";
import { loadDeployment, type Deployment } from "@/lib/deployment";
import { api } from "@/lib/api";
import { landingPath } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";
import { useWallet } from "@/lib/wallet";
import WalletAuthAction from "@/components/WalletAuthAction";
import ChainNotice from "@/components/ChainNotice";
import ConnectionDrawer from "@/components/ConnectionDrawer";
import MemberList from "@/components/MemberList";
import TxPanel, { txBusy, type TxState } from "@/components/TxPanel";
import {
  Copy,
  explorerBase,
  hexToText,
  PeriodBar,
  ReceiptList,
  short,
  StreamList,
} from "@/components/widgets";

type Role = "treasury" | "auditor" | "beneficiary" | "visitor";
type Status = { kind: "idle" | "busy" | "ok" | "error"; message?: string };

export default function ProductApp() {
  const router = useRouter();
  const { refresh: refreshSession } = useSession();
  const { wallet, installed, connect: connectWallet, reconnecting } = useWallet();
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [providerUrl, setProviderUrl] = useState("");
  const [providerOpen, setProviderOpen] = useState(false);
  const [balance, setBalance] = useState<Asset[]>([]);
  const [usage, setUsage] = useState<{ spent: bigint; cap: bigint; resetAt: number } | null>(null);
  const [streams, setStreams] = useState<VestingStream[]>([]);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [depositAmount, setDepositAmount] = useState("10");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [tx, setTx] = useState<TxState | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [chainLoading, setChainLoading] = useState(false);

  useEffect(() => {
    setProviderUrl(loadProviderUrl());
    loadDeployment().then(setDeployment).catch((e) => setStatus({ kind: "error", message: (e as Error).message }));
  }, []);

  const treasuryAddress = deployment?.scripts.wallet?.address ?? "";
  const tokenName = deployment?.scripts.wallet?.tokenName
    ? hexToText(deployment.scripts.wallet.tokenName)
    : "";
  const explorer = deployment ? explorerBase(deployment.network) : "https://preprod.cardanoscan.io";

  const roles = useMemo(() => {
    if (!deployment || !wallet) return { member: false, admin: false, auditor: false, beneficiary: streams.length > 0 };
    const p = deployment.parameters;
    return {
      member: p.members.includes(wallet.keyHash),
      admin: wallet.keyHash === p.admin,
      auditor: wallet.keyHash === p.auditor || wallet.address === p.auditorAddress,
      beneficiary: streams.length > 0,
    };
  }, [deployment, wallet, streams.length]);

  const role: Role = !wallet
    ? "visitor"
    : roles.auditor
      ? "auditor"
      : roles.member || roles.admin
        ? "treasury"
        : roles.beneficiary
          ? "beneficiary"
          : "visitor";

  const refresh = useCallback(
    async (connected = wallet, connection = providerUrl) => {
      if (!deployment || !connection) return;
      setChainLoading(true);
      setChainError(null);
      try {
        const provider = makeProvider(connection);
        await assertProviderReachable(provider, connection);
        const [bal, utxo, rec] = await Promise.all([
          treasuryAddress ? fetchTreasuryBalance(provider, treasuryAddress) : Promise.resolve<Asset[]>([]),
          fetchTreasuryUtxo(provider, deployment),
          fetchAuditorReceipts(provider, deployment),
        ]);
        setBalance(bal);
        setReceipts(rec);
        if (utxo) setUsage(readPeriodUsage(utxo, deployment, Date.now()));
        if (connected) {
          setStreams(await fetchVestingStreams(provider, deployment, connected.keyHash));
        }
      } catch (e) {
        setChainError((e as Error).message);
      } finally {
        setChainLoading(false);
      }
    },
    [deployment, providerUrl, treasuryAddress, wallet],
  );

  const connect = useCallback(
    async (name: string) => {
      setStatus({ kind: "busy", message: `Connecting ${name}…` });
      try {
        const connected = await connectWallet(name);
        setStatus({ kind: "ok", message: "" });
        await refresh(connected);
      } catch (e) {
        setStatus({ kind: "error", message: (e as Error).message });
      }
    },
    [connectWallet, refresh],
  );

  // Connect already granted local signing; entering the workspace adds the
  // backend identity proof (signature over a nonce) and lands on the role screen.
  const enterWorkspace = useCallback(async () => {
    const instance = wallet?.instance;
    if (!instance) return;
    setStatus({ kind: "busy", message: "Signing you in…" });
    try {
      const address = await instance.getChangeAddress();
      const { nonce } = await api.nonce();
      const signature = await instance.signData(nonce, address);
      const result = await api.login({ nonce, signature, address });
      await refreshSession();
      setStatus({ kind: "ok", message: "Signed in." });
      router.push(landingPath(result.roles as CoreRole[]));
    } catch (e) {
      setStatus({ kind: "error", message: (e as Error).message });
    }
  }, [refreshSession, router, wallet]);

  const saveProvider = useCallback(
    (url: string) => {
      saveProviderUrl(url);
      setProviderUrl(url);
      setProviderOpen(false);
      void refresh(wallet, url);
    },
    [wallet, refresh],
  );

  const runTx = useCallback(
    async (label: string, parts: ReturnType<typeof buildDepositParts>) => {
      if (!deployment) return;
      const instance = wallet?.instance;
      if (!instance) return;
      setTx({ label, phase: "building" });
      try {
        const provider = makeProvider(providerUrl);
        const builder = new TxBuilder({ network: deployment.network, provider });
        const built = await builder.build(parts, { payer: instance });
        setTx({ label, phase: "signing" });
        await built.sign();
        setTx({ label, phase: "submitting" });
        await built.submit();
        setTx({ label, phase: "confirmed", txHash: built.txHash });
        await refresh();
      } catch (e) {
        setTx({ label, phase: "error", error: (e as Error).message });
      }
    },
    [deployment, providerUrl, refresh, wallet],
  );

  const deposit = useCallback(async () => {
    if (!deployment || !providerUrl) return;
    const amount = Number(depositAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    try {
      const provider = makeProvider(providerUrl);
      const utxo = await fetchTreasuryUtxo(provider, deployment);
      if (!utxo) throw new Error("treasury UTxO not found");
      await runTx("Deposit", buildDepositParts(deployment, utxo, BigInt(Math.round(amount * 1e6))));
    } catch (e) {
      setTx({ label: "Deposit", phase: "error", error: (e as Error).message });
    }
  }, [deployment, providerUrl, depositAmount, runTx]);

  const claim = useCallback(
    (s: VestingStream) => {
      if (!deployment) return;
      return runTx("Claim", buildClaimParts(deployment, s));
    },
    [deployment, runTx],
  );

  const lovelaceBalance = balance.find((a) => a.unit === "lovelace");
  const outflowsThisPeriod = receipts.length;
  const totalClaimable = streams.reduce((sum, s) => sum + s.claimable, 0n);
  const totalLocked = streams.reduce((sum, s) => sum + s.remaining, 0n);

  // ---- first run: setup screen -------------------------------------------
  if (!providerUrl || !deployment) {
    return (
      <main className="onboarding">
        <div className="onboarding-mark">
          <span className="logo">FISCUS</span>
          <span className="logo-sub">policy-enforced treasury · on-chain receipts</span>
        </div>
        <p className="onboarding-lead">
          A treasury that pays only within the rules, and hands every auditor a
          verifiable receipt. Point it at the chain to begin.
        </p>
        <div className="onboarding-step">
          <span className="step-num">01</span>
          <div>
            <label className="field-label">Chain provider</label>
            <div className="row">
              <input
                className="grow"
                placeholder="https://<key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0"
                value={providerUrl}
                onChange={(e) => setProviderUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && saveProvider(providerUrl)}
              />
              <button onClick={() => saveProvider(providerUrl)} disabled={!providerUrl.trim()}>
                Continue
              </button>
            </div>
            <p className="hint">Kept in your browser. Nothing secret is bundled.</p>
          </div>
        </div>
        {deployment && installed.length > 0 && (
          <div className="onboarding-step">
            <span className="step-num">02</span>
            <div>
              <label className="field-label">Wallet</label>
              <div className="row">
                {installed.map((w) => (
                  <button key={w.name} className="secondary" onClick={() => connect(w.name)}>
                    {w.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        {status.message && <p className={status.kind === "error" ? "error" : "hint"}>{status.message}</p>}
      </main>
    );
  }

  return (
    <div className="app">
      <header className="masthead">
        <div className="wordmark">
          <span className="logo">FISCUS</span>
          <span className="logo-sub">treasury control room</span>
        </div>
        <div className="masthead-right">
          <span className={`net ${deployment.network}`}>{deployment.network}</span>
          {wallet && (
            <span className="wallet-chip" title={wallet.address}>
              <span className="dot" /> {short(wallet.address, 6, 4)}
            </span>
          )}
          <WalletAuthAction
            className="ghost"
            compact
            connected={Boolean(wallet)}
            available={installed.length > 0}
            busy={status.kind === "busy" || txBusy(tx) || reconnecting}
            onConnect={() => installed[0] && void connect(installed[0].name)}
            onEnter={() => void enterWorkspace()}
          />
          <button className="ghost" onClick={() => setProviderOpen((v) => !v)} aria-label="Provider settings">
            ⚙
          </button>
        </div>
      </header>

      {status.kind === "error" && status.message && (
        <p className="error small" role="alert">
          ⚠ {status.message}
        </p>
      )}

      <ConnectionDrawer
        open={providerOpen}
        initial={providerUrl}
        onClose={() => setProviderOpen(false)}
        onSave={saveProvider}
      />

      <ChainNotice
        error={chainError}
        loading={chainLoading}
        onRetry={() => void refresh()}
        onConfigure={() => setProviderOpen(true)}
      />

      <p className={`role-line ${role}`}>{roleCopy(role, roles, deployment.parameters.threshold, streams.length)}</p>

      <div className="split">
        {/* Position */}
        <section className="position">
          <div className="position-head">
            <span className="eyebrow">Treasury</span>
            <span className="nft">{tokenName}</span>
          </div>
          <div className="balance-big">
            {lovelaceBalance ? formatAda(lovelaceBalance.quantity) : "—"}
          </div>
          <div className="addr-row">
            <a className="mono addr" href={`${explorer}/address/${treasuryAddress}`} target="_blank" rel="noreferrer">
              {short(treasuryAddress, 12, 8)}
            </a>
            <Copy value={treasuryAddress} />
          </div>

          <PeriodBar usage={usage} capLovelace={deployment.parameters.capLovelace} />

          <MemberList
            members={deployment.parameters.members}
            admin={deployment.parameters.admin}
            auditor={deployment.parameters.auditor}
            me={wallet?.keyHash}
            label={`Signers · ${deployment.parameters.threshold} of ${deployment.parameters.members.length}`}
          />

          {wallet && (
            <div className="deposit">
              <span className="eyebrow">Fund the treasury</span>
              <div className="row">
                <input value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} inputMode="decimal" />
                <span className="muted">ADA</span>
                <button onClick={deposit} disabled={status.kind === "busy" || chainLoading || txBusy(tx)}>
                  Deposit
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Ledger */}
        <section className="ledger">
          <div className="ledger-head">
            <span className="eyebrow">Outflow ledger · {outflowsThisPeriod}</span>
            <span className="muted small">every payout mints a receipt to the auditor</span>
          </div>
          <ReceiptList
            receipts={receipts}
            explorer={explorer}
            emptyCopy="No outflow yet. The first approved payout will appear here with its transaction."
          />
        </section>
      </div>

      {wallet && streams.length > 0 && (
        <section className="streams">
          <div className="hero">
            <span className="eyebrow">Claimable now</span>
            <div className="hero-value">{formatAda(totalClaimable)}</div>
            <p className="hero-sub">
              {streams.length} vesting stream{streams.length === 1 ? "" : "s"} ·{" "}
              {formatAda(totalLocked)} still locked
            </p>
          </div>
          <StreamList
            streams={streams}
            canClaim
            busy={status.kind === "busy" || txBusy(tx) || reconnecting}
            onClaim={claim}
          />
        </section>
      )}

      <TxPanel tx={tx} explorer={explorer} onDismiss={() => setTx(null)} />

      <footer className="foot">
        <span>{status.message || "All amounts are on-chain."}</span>
      </footer>
    </div>
  );
}

function roleCopy(role: Role, roles: { admin: boolean }, threshold: number, streamCount: number): string {
  if (role === "auditor")
    return "Auditor — every approved payout forces a receipt to your address. This is your verifiable ledger.";
  if (role === "treasury")
    return `Treasury signer${roles.admin ? " (admin)" : ""} — payouts need ${threshold} signatures. Fund the treasury or review the ledger.`;
  if (role === "beneficiary")
    return `Beneficiary — you have ${streamCount} vesting stream${streamCount === 1 ? "" : "s"} to claim as they unlock.`;
  return "Public view — connect a treasury wallet to see your role, or deposit to fund the treasury.";
}
