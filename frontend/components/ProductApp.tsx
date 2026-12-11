"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BrowserWallet, TxBuilder, type Asset } from "@meshsdk/core";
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
import WalletAuthAction from "@/components/WalletAuthAction";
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
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [providerUrl, setProviderUrl] = useState("");
  const [providerOpen, setProviderOpen] = useState(false);
  const [installed, setInstalled] = useState<{ name: string }[]>([]);
  const [wallet, setWallet] = useState<{ name: string; address: string; keyHash: string } | null>(null);
  const walletRef = useRef<BrowserWallet | null>(null);
  const [balance, setBalance] = useState<Asset[]>([]);
  const [usage, setUsage] = useState<{ spent: bigint; cap: bigint; resetAt: number } | null>(null);
  const [streams, setStreams] = useState<VestingStream[]>([]);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [depositAmount, setDepositAmount] = useState("10");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  useEffect(() => {
    setProviderUrl(loadProviderUrl());
    loadDeployment().then(setDeployment).catch((e) => setStatus({ kind: "error", message: (e as Error).message }));
    try {
      setInstalled(BrowserWallet.getInstalledWallets().map((w) => ({ name: w.name })));
    } catch {
      setInstalled([]);
    }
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
    async (connected = wallet) => {
      if (!deployment || !providerUrl) return;
      setStatus({ kind: "busy", message: "Reading the chain…" });
      try {
        const provider = makeProvider(providerUrl);
        await assertProviderReachable(provider, providerUrl);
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
        setStatus({ kind: "ok", message: "" });
      } catch (e) {
        setStatus({ kind: "error", message: (e as Error).message });
      }
    },
    [deployment, providerUrl, treasuryAddress, wallet],
  );

  const connect = useCallback(
    async (name: string) => {
      setStatus({ kind: "busy", message: `Connecting ${name}…` });
      try {
        const instance = await BrowserWallet.enable(name);
        walletRef.current = instance;
        const address = await instance.getChangeAddress();
        const { resolvePaymentKeyHash } = await import("@meshsdk/core");
        const connected = { name, address, keyHash: resolvePaymentKeyHash(address) };
        setWallet(connected);
        setStatus({ kind: "ok", message: "" });
        await refresh(connected);
      } catch (e) {
        setStatus({ kind: "error", message: (e as Error).message });
      }
    },
    [refresh],
  );

  // Connect already granted local signing; entering the workspace adds the
  // backend identity proof (signature over a nonce) and lands on the role screen.
  const enterWorkspace = useCallback(async () => {
    const instance = walletRef.current;
    if (!instance) return;
    setStatus({ kind: "busy", message: "Signing you in…" });
    try {
      const address = await instance.getChangeAddress();
      const { nonce } = await api.nonce();
      const signature = await instance.signData(address, nonce);
      const result = await api.login({ nonce, signature, address });
      await refreshSession();
      setStatus({ kind: "ok", message: "Signed in." });
      router.push(landingPath(result.roles as CoreRole[]));
    } catch (e) {
      setStatus({ kind: "error", message: (e as Error).message });
    }
  }, [refreshSession, router]);

  const saveProvider = useCallback(() => {
    saveProviderUrl(providerUrl);
    setProviderOpen(false);
    refresh();
  }, [providerUrl, refresh]);

  const runTx = useCallback(
    async (label: string, parts: ReturnType<typeof buildDepositParts>) => {
      if (!deployment) return;
      const instance = walletRef.current;
      if (!instance) return;
      setStatus({ kind: "busy", message: `${label}: building…` });
      try {
        const provider = makeProvider(providerUrl);
        const builder = new TxBuilder({ network: deployment.network, provider });
        const built = await builder.build(parts, { payer: instance });
        setStatus({ kind: "busy", message: `${label}: sign in your wallet…` });
        await built.sign();
        await built.submit();
        setStatus({ kind: "ok", message: `${label} confirmed · ${short(built.txHash)}` });
        await refresh();
      } catch (e) {
        setStatus({ kind: "error", message: `${label}: ${(e as Error).message}` });
      }
    },
    [deployment, providerUrl, refresh],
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
      setStatus({ kind: "error", message: `Deposit: ${(e as Error).message}` });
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
                onKeyDown={(e) => e.key === "Enter" && saveProvider()}
              />
              <button onClick={saveProvider} disabled={!providerUrl.trim()}>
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
            busy={status.kind === "busy"}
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

      {providerOpen && (
        <div className="provider-drawer">
          <input
            className="grow"
            value={providerUrl}
            onChange={(e) => setProviderUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && saveProvider()}
          />
          <button onClick={saveProvider}>Save</button>
        </div>
      )}

      <PeriodBar usage={usage} capLovelace={deployment.parameters.capLovelace} />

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

          <div className="members">
            <span className="eyebrow">Signers · {deployment.parameters.threshold} of {deployment.parameters.members.length}</span>
            {deployment.parameters.members.map((m, i) => (
              <div className="member" key={m}>
                <span className="member-ix">{String(i + 1).padStart(2, "0")}</span>
                <span className="mono">{short(m, 10, 6)}</span>
                <span className="member-tags">
                  {m === deployment.parameters.admin && <em className="tag">admin</em>}
                  {m === deployment.parameters.auditor && <em className="tag alt">auditor</em>}
                  {wallet?.keyHash === m && <em className="tag you">you</em>}
                </span>
              </div>
            ))}
          </div>

          {wallet && (
            <div className="deposit">
              <span className="eyebrow">Fund the treasury</span>
              <div className="row">
                <input value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} inputMode="decimal" />
                <span className="muted">ADA</span>
                <button onClick={deposit} disabled={status.kind === "busy"}>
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
          <div className="streams-head">
            <span className="eyebrow">Your streams</span>
            <span className="muted small">{streams.length} vesting</span>
          </div>
          <StreamList
            streams={streams}
            canClaim
            busy={status.kind === "busy"}
            onClaim={claim}
          />
        </section>
      )}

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
