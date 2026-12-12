"use client";

import { TxBuilder } from "@meshsdk/core";
import type { Asset } from "@meshsdk/core";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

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
  hasCapability,
  permissionFor,
  SCREEN_META,
  type Permission,
  type ScreenKey,
} from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";
import { useChainSnapshot } from "@/lib/useChainSnapshot";
import { useWallet } from "@/lib/wallet";
import {
  explorerBase,
  hexToText,
  PeriodBar,
  ReceiptList,
  short,
  StreamList,
} from "@/components/widgets";
import ConnectionDrawer from "@/components/ConnectionDrawer";
import MemberList from "@/components/MemberList";
import TxPanel, { txBusy, type TxState } from "@/components/TxPanel";
import ChainNotice from "@/components/ChainNotice";
import ReportsView from "@/components/ReportsView";
import BillingView from "@/components/BillingView";
import ApprovalsView from "@/components/ApprovalsView";
import PaymentForm from "@/components/PaymentForm";
import DirectoryView from "@/components/DirectoryView";
import RolesView from "@/components/RolesView";
import StreamForm from "@/components/StreamForm";
import OperatorConsole from "@/components/OperatorConsole";
import CloseTreasury from "@/components/CloseTreasury";

type Status = { kind: "idle" | "busy" | "ok" | "error"; message?: string };

function beneficiaryHash(stream: VestingStream): string | null {
  const beneficiary = stream.datum.beneficiary as unknown as { kind?: string; hash?: string };
  return beneficiary.kind === "key" && beneficiary.hash ? beneficiary.hash : null;
}

function lovelaceOf(balance: Asset[]): Asset | undefined {
  return balance.find((asset) => asset.unit === "lovelace");
}

/**
 * What this screen can actually do today. The role permission is broader than
 * the implemented flows, so label the capability, not the permission token.
 */
function capabilityLabel(screen: ScreenKey, permission: Permission | null): string {
  if (!permission) return "no access";
  if (screen === "funding") return permission === "read" ? "read-only" : "deposit enabled";
  if (screen === "my-payments" || (screen === "streams" && permission === "own")) {
    return "claim enabled";
  }
  if (screen === "settings" || screen === "approvals" || screen === "payroll") {
    return "CLI only";
  }
  if (screen === "reports") return "export enabled";
  if (screen === "directory") {
    return permission === "edit" ? "manage directory" : "read-only";
  }
  if (screen === "payments") {
    return permission === "edit" ? "prepare payments" : "read-only";
  }
  return "read-only";
}

// ------------------------------ screen ---------------------------------------

export default function ScreenView({ screen }: { screen: ScreenKey }) {
  const { session } = useSession();
  const { wallet, installed, connect: connectWallet, reconnecting, reconnectFailed } = useWallet();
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
  const [depositAmount, setDepositAmount] = useState("10");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [tx, setTx] = useState<TxState | null>(null);
  const [connOpen, setConnOpen] = useState(false);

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
      await connectWallet(name);
      setStatus({ kind: "ok", message: "" });
      await snapshot.refresh();
    } catch (cause) {
      setStatus({ kind: "error", message: (cause as Error).message });
    }
  };

  const runTx = async (label: string, parts: ReturnType<typeof buildDepositParts>) => {
    if (!deployment) return;
    const instance = wallet?.instance;
    if (!instance) {
      setStatus({ kind: "error", message: `${label}: connect a wallet first.` });
      return;
    }
    setTx({ label, phase: "building" });
    try {
      const builder = new TxBuilder({
        network: deployment.network,
        provider: makeProvider(snapshot.providerUrl),
      });
      const built = await builder.build(parts, { payer: instance });
      setTx({ label, phase: "signing" });
      await built.sign();
      setTx({ label, phase: "submitting" });
      await built.submit();
      setTx({ label, phase: "confirmed", txHash: built.txHash });
      await snapshot.refresh();
    } catch (cause) {
      setTx({ label, phase: "error", error: (cause as Error).message });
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
      setTx({ label: "Deposit", phase: "error", error: (cause as Error).message });
    }
  };

  const claim = (stream: VestingStream) => {
    if (!deployment) return;
    void runTx("Claim", buildClaimParts(deployment, stream));
  };

  if (!session) return null;

  // Dunning tenants can only reach the billing/payment portal.
  if (session.billingOnly && screen !== "billing") {
    return (
      <div className="app">
        <header className="page-head">
          <h1 className="page-title">Payment required</h1>
          <p className="page-sub">
            Your account has an unpaid invoice, so the workspace is restricted. Use{" "}
            <Link href="/app/billing">Billing</Link> to review and pay.
          </p>
        </header>
      </div>
    );
  }

  // The operator console manages tenant records, not a tenant's treasury, so it
  // does not need a deployment record or a provider.
  if (screen === "platform-console") {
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
            Provision and manage customer workspaces. Customer treasuries stay out of this
            view by design.
          </p>
        </header>
        <OperatorConsole />
      </div>
    );
  }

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
        <div className="empty">
          <p>
            Connect a Blockfrost-compatible provider to read the chain. The URL stays in
            your browser.
          </p>
          <button onClick={() => setConnOpen(true)}>Set up connection</button>
        </div>
        <ConnectionDrawer
          open={connOpen}
          initial={snapshot.providerUrl}
          onClose={() => setConnOpen(false)}
          onSave={snapshot.saveProvider}
        />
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

  const signingScreen =
    screen === "funding" || screen === "my-payments" || (screen === "streams" && permission === "own");
  const connectBar =
    signingScreen && !wallet ? (
      reconnecting ? (
        <p className="hint">Reconnecting your wallet…</p>
      ) : installed.length > 0 ? (
        <div className="connect-bar">
          <p className="row">
            {installed.map((candidate) => (
              <button
                key={candidate.name}
                className="secondary"
                onClick={() => void connect(candidate.name)}
              >
                Connect {candidate.name}
              </button>
            ))}
          </p>
          {reconnectFailed && (
            <p className="hint">Couldn&apos;t reconnect {reconnectFailed}. Connect again.</p>
          )}
        </div>
      ) : reconnectFailed ? (
        <p className="hint">Couldn&apos;t reconnect {reconnectFailed}. Unlock or install the wallet.</p>
      ) : null
    ) : null;

  const statusLine = status.message ? (
    <p className={status.kind === "error" ? "error small" : "hint"} role="status">
      {status.message}
    </p>
  ) : null;

  let body: React.ReactNode;

  switch (screen) {
    case "reports":
      body = <ReportsView tenantId={tenant.id} explorer={explorer} />;
      break;

    case "billing":
      body = <BillingView tenantId={tenant.id} />;
      break;

    case "directory":
      body = (
        <section className="position">
          <span className="eyebrow">Directory</span>
          <p className="hint">
            Names shown across Payments and Approvals.
            {permission === "edit" ? "" : " Read-only for your role."}
          </p>
          <DirectoryView tenantId={tenant.id} canWrite={permission === "edit"} />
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
          <dl className="kv-list">
            <dt className="muted">M-of-N</dt>
            <dd>
              {deployment.parameters.threshold} of {deployment.parameters.members.length}
            </dd>
            <dt className="muted">Period cap</dt>
            <dd>
              {formatAda(deployment.parameters.capLovelace)} /{" "}
              {Math.round(deployment.parameters.intervalMs / 60_000)} min
            </dd>
            <dt className="muted">Categories</dt>
            <dd>{deployment.parameters.categories.join(", ")}</dd>
            <dt className="muted">Allowlist</dt>
            <dd>{deployment.parameters.allowlist.length} recipients</dd>
            <dt className="muted">Apply delay</dt>
            <dd>{deployment.parameters.applyDelayMs} ms</dd>
          </dl>
          <p className="hint">Policy changes are admin-only and run through the CLI.</p>
          {session && hasCapability(session.roles ?? [], "role:assign") && (
            <RolesView tenantId={tenant.id} />
          )}
          {session && hasCapability(session.roles ?? [], "tenant:close") && (
            <CloseTreasury
              tenantName={tenant.name}
              deployment={deployment}
              providerUrl={snapshot.providerUrl}
              onClosed={() => void snapshot.refresh()}
            />
          )}
        </section>
      );
      break;

    case "treasury":
      body = (
        <>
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
              <PeriodBar usage={snapshot.usage} capLovelace={deployment.parameters.capLovelace} />
              <MemberList
                members={deployment.parameters.members}
                admin={deployment.parameters.admin}
                auditor={deployment.parameters.auditor}
                me={keyHash}
                label={`Signers · ${deployment.parameters.threshold} of ${deployment.parameters.members.length}`}
              />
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
        <>
          {screen === "payments" && permission === "edit" && (
            <section className="position">
              <span className="eyebrow">Prepare a payment</span>
              <p className="hint">
                Builds the payout and opens a proposal. It needs{" "}
                {deployment.parameters.threshold} signatures before it can be submitted.
              </p>
              <PaymentForm
                tenantId={tenant.id}
                deployment={deployment}
                providerUrl={snapshot.providerUrl}
              />
            </section>
          )}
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
        </>
      );
      break;

    case "payroll":
    case "streams": {
      const own = screen === "streams" && permission === "own";
      const streams = own ? myStreams : tenantStreams;
      const canClaim = own;
      body = (
        <section className="streams">
          {screen === "payroll" && permission === "edit" && (
            <section className="position">
              <span className="eyebrow">Create a stream</span>
              <p className="hint">
                Funds a vesting stream from the treasury. It counts toward the period cap
                and mints a receipt; it needs {deployment.parameters.threshold} signatures
                before it can be submitted.
              </p>
              <StreamForm
                tenantId={tenant.id}
                deployment={deployment}
                providerUrl={snapshot.providerUrl}
              />
            </section>
          )}
          <div className="hero">
            <span className="eyebrow">
              {own ? "Your streams" : "Streams"} · claimable now
            </span>
            <div className="hero-value">
              {formatAda(streams.reduce((sum, item) => sum + item.claimable, 0n))}
            </div>
            <p className="hero-sub">
              {streams.length} stream{streams.length === 1 ? "" : "s"} ·{" "}
              {formatAda(streams.reduce((sum, item) => sum + item.remaining, 0n))} still
              locked
            </p>
          </div>
          {connectBar}
          <StreamList
            streams={streams}
            canClaim={canClaim}
            busy={status.kind === "busy" || txBusy(tx)}
            onClaim={claim}
          />
        </section>
      );
      break;
    }

    case "my-payments":
      body = (
        <section className="streams">
          <div className="hero">
            <span className="eyebrow">My payments · claimable now</span>
            <div className="hero-value">
              {formatAda(myStreams.reduce((sum, item) => sum + item.claimable, 0n))}
            </div>
            <p className="hero-sub">
              {myStreams.length} stream{myStreams.length === 1 ? "" : "s"} ·{" "}
              {formatAda(myStreams.reduce((sum, item) => sum + item.remaining, 0n))} still
              locked
            </p>
          </div>
          {connectBar}
          <StreamList
            streams={myStreams}
            canClaim
            busy={status.kind === "busy" || txBusy(tx)}
            onClaim={claim}
          />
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
              {permission !== "edit" ? (
                <p className="hint">
                  Deposits are funded by the funder role. Your role can only view the
                  treasury balance.
                </p>
              ) : wallet ? (
                <div className="row">
                  <input
                    value={depositAmount}
                    onChange={(event) => setDepositAmount(event.target.value)}
                    inputMode="decimal"
                  />
                  <span className="muted">ADA</span>
                  <button
                    onClick={() => void deposit()}
                    disabled={status.kind === "busy" || txBusy(tx)}
                  >
                    Deposit
                  </button>
                </div>
              ) : (
                connectBar ?? <p className="hint">Connect a wallet to fund the treasury.</p>
              )}
            </div>
            <PeriodBar usage={snapshot.usage} capLovelace={deployment.parameters.capLovelace} />
          </section>
        </>
      );
      break;

    case "approvals":
      body = (
        <>
          <p className="role-line">
            Payouts need {deployment.parameters.threshold} of{" "}
            {deployment.parameters.members.length} signatures. Sign here with your wallet;
            the proposal becomes ready at the threshold.
          </p>
          <ApprovalsView tenantId={tenant.id} />
        </>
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
          <span className="chip">{capabilityLabel(screen, permission)}</span>
          <span className={`net ${deployment.network}`}>{deployment.network}</span>
        </div>
      </header>

      <ChainNotice
        error={snapshot.error}
        loading={snapshot.loading}
        onRetry={() => void snapshot.refresh()}
        onConfigure={() => setConnOpen(true)}
      />
      {statusLine}
      {body}

      <ConnectionDrawer
        open={connOpen}
        initial={snapshot.providerUrl}
        onClose={() => setConnOpen(false)}
        onSave={snapshot.saveProvider}
      />
      <TxPanel
        tx={tx}
        explorer={deployment ? explorerBase(deployment.network) : explorerBase("preprod")}
        onDismiss={() => setTx(null)}
      />
    </div>
  );
}
