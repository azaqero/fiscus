"use client";

import { BrowserWallet, TxBuilder } from "@meshsdk/core";
import type { Asset } from "@meshsdk/core";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  buildClaimParts,
  buildDepositParts,
  fetchTreasuryUtxo,
  formatAda,
  makeProvider,
  type VestingStream,
} from "@/lib/chain";
import { loadDeployment, type Deployment } from "@/lib/deployment";
import {
  permissionFor,
  SCREEN_META,
  type Permission,
  type ScreenKey,
} from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";
import { useChainSnapshot } from "@/lib/useChainSnapshot";
import {
  explorerBase,
  hexToText,
  PeriodBar,
  ReceiptList,
  short,
  StreamList,
} from "@/components/widgets";

type Status = { kind: "idle" | "busy" | "ok" | "error"; message?: string };

function beneficiaryHash(stream: VestingStream): string | null {
  const beneficiary = stream.datum.beneficiary as unknown as { kind?: string; hash?: string };
  return beneficiary.kind === "key" && beneficiary.hash ? beneficiary.hash : null;
}

function lovelaceOf(balance: Asset[]): Asset | undefined {
  return balance.find((asset) => asset.unit === "lovelace");
}

// ------------------------------ screen ---------------------------------------

export default function ScreenView({ screen }: { screen: ScreenKey }) {
  const { session } = useSession();
  const permission: Permission | null = session
    ? permissionFor(session.roles, screen)
    : null;

  const tenant = session?.tenants.find((t) => t.id === session.activeTenant) ?? null;
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [deploymentError, setDeploymentError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenant) {
      setDeployment(null);
      return;
    }
    let active = true;
    loadDeployment(tenant.name)
      .then((record) => active && setDeployment(record))
      .catch((cause) => active && setDeploymentError((cause as Error).message));
    return () => {
      active = false;
    };
  }, [tenant]);

  const snapshot = useChainSnapshot(deployment);
  const [providerDraft, setProviderDraft] = useState("");
  const [wallet, setWallet] = useState<{ address: string; keyHash: string } | null>(null);
  const walletRef = useRef<BrowserWallet | null>(null);
  const [installed, setInstalled] = useState<{ name: string }[]>([]);
  const [depositAmount, setDepositAmount] = useState("10");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  useEffect(() => {
    try {
      setInstalled(BrowserWallet.getInstalledWallets().map((w) => ({ name: w.name })));
    } catch {
      setInstalled([]);
    }
  }, []);

  useEffect(() => {
    setProviderDraft(snapshot.providerUrl);
  }, [snapshot.providerUrl]);

  const keyHash = wallet?.keyHash ?? session?.keyHash ?? null;
  const fundingTxs = useMemo(
    () => new Set(snapshot.receipts.map((receipt) => receipt.txHash)),
    [snapshot.receipts],
  );
  // The vesting script is global; only streams funded by this tenant's treasury
  // (i.e. whose tx also minted a receipt here) belong to the workspace.
  const tenantStreams = useMemo(
    () => snapshot.streams.filter((stream) => fundingTxs.has(stream.utxo.input.txHash)),
    [snapshot.streams, fundingTxs],
  );
  const myStreams = useMemo(
    () => snapshot.streams.filter((stream) => keyHash && beneficiaryHash(stream) === keyHash),
    [snapshot.streams, keyHash],
  );

  const connect = async (name: string) => {
    setStatus({ kind: "busy", message: `Connecting ${name}…` });
    try {
      const instance = await BrowserWallet.enable(name);
      walletRef.current = instance;
      const address = await instance.getChangeAddress();
      const { resolvePaymentKeyHash } = await import("@meshsdk/core");
      setWallet({ address, keyHash: resolvePaymentKeyHash(address) });
      setStatus({ kind: "ok", message: "" });
      await snapshot.refresh();
    } catch (cause) {
      setStatus({ kind: "error", message: (cause as Error).message });
    }
  };

  const runTx = async (label: string, parts: ReturnType<typeof buildDepositParts>) => {
    if (!deployment) return;
    const instance = walletRef.current;
    if (!instance) {
      setStatus({ kind: "error", message: `${label}: connect a wallet first.` });
      return;
    }
    setStatus({ kind: "busy", message: `${label}: building…` });
    try {
      const builder = new TxBuilder({
        network: deployment.network,
        provider: makeProvider(snapshot.providerUrl),
      });
      const built = await builder.build(parts, { payer: instance });
      setStatus({ kind: "busy", message: `${label}: sign in your wallet…` });
      await built.sign();
      await built.submit();
      setStatus({ kind: "ok", message: `${label} confirmed · ${short(built.txHash)}` });
      await snapshot.refresh();
    } catch (cause) {
      setStatus({ kind: "error", message: `${label}: ${(cause as Error).message}` });
    }
  };

  const deposit = async () => {
    if (!deployment) return;
    const amount = Number(depositAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    try {
      const provider = makeProvider(snapshot.providerUrl);
      const utxo = await fetchTreasuryUtxo(provider, deployment);
      if (!utxo) throw new Error("treasury UTxO not found");
      await runTx("Deposit", buildDepositParts(deployment, utxo, BigInt(Math.round(amount * 1e6))));
    } catch (cause) {
      setStatus({ kind: "error", message: `Deposit: ${(cause as Error).message}` });
    }
  };

  const claim = (stream: VestingStream) => {
    if (!deployment) return;
    void runTx("Claim", buildClaimParts(deployment, stream));
  };

  if (!session) return null;

  if (!snapshot.providerUrl) {
    return (
      <div className="app">
        <header className="page-head">
          <div className="crumb">
            <Link href="/app">Fiscus</Link>
            <span className="crumb-sep">/</span>
            <span>{SCREEN_META[screen].group}</span>
          </div>
          <h1 className="page-title">{SCREEN_META[screen].label}</h1>
          <p className="page-sub">
            Point the app at a Blockfrost-compatible provider to read the chain. The URL
            stays in your browser.
          </p>
        </header>
        <div className="row">
          <input
            className="grow"
            aria-label="Chain provider URL"
            placeholder="https://<key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0"
            value={providerDraft}
            onChange={(event) => setProviderDraft(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && snapshot.saveProvider(providerDraft)}
          />
          <button onClick={() => snapshot.saveProvider(providerDraft)} disabled={!providerDraft.trim()}>
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (!tenant) {
    return (
      <div className="app">
        <div className="empty">
          No active workspace. Ask an operator to add you to a tenant.
        </div>
      </div>
    );
  }

  if (deploymentError || !deployment) {
    return (
      <div className="app">
        <header className="page-head">
          <div className="crumb">
            <Link href="/app">Fiscus</Link>
            <span className="crumb-sep">/</span>
            <span>{SCREEN_META[screen].group}</span>
          </div>
          <h1 className="page-title">{SCREEN_META[screen].label}</h1>
          <p className="page-sub">
            {deploymentError ?? `Loading the "${tenant.name}" deployment record…`}
          </p>
        </header>
      </div>
    );
  }

  const explorer = explorerBase(deployment.network);
  const balance = lovelaceOf(snapshot.balance);
  const treasuryAddress = deployment.scripts.wallet?.address ?? "";
  const tokenName = deployment.scripts.wallet?.tokenName
    ? hexToText(deployment.scripts.wallet.tokenName)
    : "";

  const connectBar =
    !wallet && installed.length > 0 ? (
      <p className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {installed.map((candidate) => (
          <button key={candidate.name} className="secondary" onClick={() => void connect(candidate.name)}>
            Connect {candidate.name}
          </button>
        ))}
      </p>
    ) : null;

  const statusLine = status.message ? (
    <p className={status.kind === "error" ? "error small" : "hint"} role="status">
      {status.message}
    </p>
  ) : null;

  let body: React.ReactNode;

  switch (screen) {
    case "platform-console":
      body = (
        <section className="position">
          <span className="eyebrow">Platform operator</span>
          <p className="role-line">
            You operate the platform: tenant provisioning, the tenant directory and
            reports. Customer treasuries stay out of this view by design.
          </p>
          <div className="chips">
            <span className="chip">
              {session.tenants.length} workspace
              {session.tenants.length === 1 ? "" : "s"}
            </span>
            <span className="chip">tenant lifecycle</span>
            <span className="chip">reports</span>
          </div>
          <p className="hint">
            Provisioning and tenant updates run through the platform API; this view is
            read-only.
          </p>
        </section>
      );
      break;

    case "settings":
      body = (
        <section className="position">
          <div className="position-head">
            <span className="eyebrow">Treasury policy</span>
            <span className="nft">{tokenName || "—"}</span>
          </div>
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 18px", margin: 0 }}>
            <dt className="muted">M-of-N</dt>
            <dd style={{ margin: 0 }}>
              {deployment.parameters.threshold} of {deployment.parameters.members.length}
            </dd>
            <dt className="muted">Period cap</dt>
            <dd style={{ margin: 0 }}>
              {formatAda(deployment.parameters.capLovelace)} /{" "}
              {Math.round(deployment.parameters.intervalMs / 60_000)} min
            </dd>
            <dt className="muted">Categories</dt>
            <dd style={{ margin: 0 }}>{deployment.parameters.categories.join(", ")}</dd>
            <dt className="muted">Allowlist</dt>
            <dd style={{ margin: 0 }}>{deployment.parameters.allowlist.length} recipients</dd>
            <dt className="muted">Apply delay</dt>
            <dd style={{ margin: 0 }}>{deployment.parameters.applyDelayMs} ms</dd>
          </dl>
          <p className="hint">Policy changes are admin-only and run through the CLI.</p>
        </section>
      );
      break;

    case "treasury":
      body = (
        <>
          <PeriodBar usage={snapshot.usage} capLovelace={deployment.parameters.capLovelace} />
          <div className="split">
            <section className="position">
              <div className="position-head">
                <span className="eyebrow">Treasury</span>
                <span className="nft">{tokenName}</span>
              </div>
              <div className="balance-big">
                {balance ? formatAda(balance.quantity) : "—"}
              </div>
              <div className="addr-row">
                <a
                  className="mono addr"
                  href={`${explorer}/address/${treasuryAddress}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {short(treasuryAddress, 12, 8)}
                </a>
              </div>
              <div className="members">
                <span className="eyebrow">
                  Signers · {deployment.parameters.threshold} of {deployment.parameters.members.length}
                </span>
                {deployment.parameters.members.map((member, index) => (
                  <div className="member" key={member}>
                    <span className="member-ix">{String(index + 1).padStart(2, "0")}</span>
                    <span className="mono">{short(member, 10, 6)}</span>
                    <span className="member-tags">
                      {member === deployment.parameters.admin && <em className="tag">admin</em>}
                      {member === deployment.parameters.auditor && <em className="tag alt">auditor</em>}
                      {keyHash === member && <em className="tag you">you</em>}
                    </span>
                  </div>
                ))}
              </div>
            </section>
            <section className="ledger">
              <div className="ledger-head">
                <span className="eyebrow">Outflow ledger · {snapshot.receipts.length}</span>
                <span className="muted small">every payout mints a receipt</span>
              </div>
              <ReceiptList
                receipts={snapshot.receipts.slice(0, 6)}
                explorer={explorer}
                emptyCopy="No outflow yet. The first approved payout will appear here."
              />
            </section>
          </div>
        </>
      );
      break;

    case "payments":
    case "receipts":
      body = (
        <section className="ledger">
          <div className="ledger-head">
            <span className="eyebrow">Receipts · {snapshot.receipts.length}</span>
            <span className="muted small">minted by the disbursement policy</span>
          </div>
          <ReceiptList
            receipts={snapshot.receipts}
            explorer={explorer}
            emptyCopy="No receipts at the auditor address for this workspace."
          />
        </section>
      );
      break;

    case "payroll":
    case "streams": {
      const own = screen === "streams" && permission === "own";
      const streams = own ? myStreams : tenantStreams;
      const canClaim = own;
      body = (
        <section className="streams">
          <div className="streams-head">
            <span className="eyebrow">
              {own ? "Your streams" : "Streams"} · {streams.length}
            </span>
            <span className="muted small">
              {own ? "beneficiary view" : "funded by this treasury"}
            </span>
          </div>
          {connectBar}
          <StreamList streams={streams} canClaim={canClaim} busy={status.kind === "busy"} onClaim={claim} />
        </section>
      );
      break;
    }

    case "my-payments":
      body = (
        <section className="streams">
          <div className="streams-head">
            <span className="eyebrow">My payments · {myStreams.length}</span>
            <span className="muted small">claim as they vest</span>
          </div>
          {connectBar}
          <StreamList streams={myStreams} canClaim busy={status.kind === "busy"} onClaim={claim} />
        </section>
      );
      break;

    case "funding":
      body = (
        <>
          <section className="position">
            <span className="eyebrow">Fund the treasury</span>
            <div className="balance-big">{balance ? formatAda(balance.quantity) : "—"}</div>
            <div className="deposit">
              {wallet ? (
                <div className="row" style={{ display: "flex", gap: 8 }}>
                  <input
                    value={depositAmount}
                    onChange={(event) => setDepositAmount(event.target.value)}
                    inputMode="decimal"
                  />
                  <span className="muted">ADA</span>
                  <button onClick={() => void deposit()} disabled={status.kind === "busy"}>
                    Deposit
                  </button>
                </div>
              ) : (
                connectBar ?? <p className="hint">Connect a wallet to fund the treasury.</p>
              )}
            </div>
          </section>
          <PeriodBar usage={snapshot.usage} capLovelace={deployment.parameters.capLovelace} />
        </>
      );
      break;

    case "approvals":
      body = (
        <section className="position">
          <span className="eyebrow">Approvals</span>
          <p className="role-line">
            Payouts need {deployment.parameters.threshold} of{" "}
            {deployment.parameters.members.length} signatures. Approval collection and
            submission run through the CLI until the in-browser approval flow ships.
          </p>
          <div className="members">
            {deployment.parameters.members.map((member, index) => (
              <div className="member" key={member}>
                <span className="member-ix">{String(index + 1).padStart(2, "0")}</span>
                <span className="mono">{short(member, 10, 6)}</span>
                <span className="member-tags">
                  {member === deployment.parameters.admin && <em className="tag">admin</em>}
                  {keyHash === member && <em className="tag you">you</em>}
                </span>
              </div>
            ))}
          </div>
        </section>
      );
      break;

    default:
      body = (
        <section className="position">
          <p className="role-line">No widgets for this screen yet.</p>
        </section>
      );
  }

  return (
    <div className="app">
      <header className="page-head">
        <div className="crumb">
          <Link href="/app">Fiscus</Link>
          <span className="crumb-sep">/</span>
          <span>{SCREEN_META[screen].group}</span>
        </div>
        <h1 className="page-title">
          {SCREEN_META[screen].label} <span className="muted small">· {tenant.name}</span>
        </h1>
        <div className="chips">
          <span className="chip">{permission ? `${permission} access` : "no access"}</span>
          <span className={`net ${deployment.network}`}>{deployment.network}</span>
          {snapshot.loading && <span className="chip">reading chain…</span>}
        </div>
      </header>
      {snapshot.error && (
        <p className="error small" role="alert">
          ⚠ {snapshot.error}
        </p>
      )}
      {statusLine}
      {body}
    </div>
  );
}
