"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BrowserWallet,
  TxBuilder,
  resolvePaymentKeyHash,
  type Asset,
} from "@meshsdk/core";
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
  saveProviderUrl,
  type ConnectedWallet,
  type ReceiptView,
  type VestingStream,
} from "@/lib/chain";
import { loadDeployment, type Deployment } from "@/lib/deployment";
import DemoPanel from "@/components/DemoPanel";

type Status = { kind: "idle" | "busy" | "ok" | "error"; message?: string };

function shorten(value: string, head = 10, tail = 8): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export default function Dashboard() {
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [providerUrl, setProviderUrl] = useState("");
  const [providerSaved, setProviderSaved] = useState(false);
  const [installed, setInstalled] = useState<{ name: string }[]>([]);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const walletRef = useRef<BrowserWallet | null>(null);
  const [treasuryBalance, setTreasuryBalance] = useState<Asset[]>([]);
  const [treasuryUtxoReady, setTreasuryUtxoReady] = useState(false);
  const [streams, setStreams] = useState<VestingStream[]>([]);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [depositAmount, setDepositAmount] = useState("10");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [lastTx, setLastTx] = useState<string | null>(null);

  const treasuryAddress = useMemo(
    () => (deployment ? deployment.scripts.wallet?.address ?? "" : ""),
    [deployment],
  );

  useEffect(() => {
    setProviderUrl(loadProviderUrl());
    loadDeployment()
      .then((d) => setDeployment(d))
      .catch((e) =>
        setStatus({ kind: "error", message: (e as Error).message }),
      );
    try {
      const list = BrowserWallet.getInstalledWallets();
      setInstalled(list.map((w) => ({ name: w.name })));
    } catch {
      setInstalled([]);
    }
  }, []);

  const refresh = useCallback(
    async (connected: ConnectedWallet | null = wallet) => {
      if (!deployment || !providerUrl) return;
      setStatus({ kind: "busy", message: "Reading chain…" });
      try {
        const provider = makeProvider(providerUrl);
        await assertProviderReachable(provider, providerUrl);
        const [balance, utxo] = await Promise.all([
          treasuryAddress
            ? fetchTreasuryBalance(provider, treasuryAddress)
            : Promise.resolve<Asset[]>([]),
          fetchTreasuryUtxo(provider, deployment),
        ]);
        setTreasuryBalance(balance);
        setTreasuryUtxoReady(Boolean(utxo));
        if (connected) {
          const [nextStreams, nextReceipts] = await Promise.all([
            fetchVestingStreams(provider, deployment, connected.keyHash),
            fetchAuditorReceipts(provider, deployment),
          ]);
          setStreams(nextStreams);
          setReceipts(nextReceipts);
        } else {
          const nextReceipts = await fetchAuditorReceipts(provider, deployment);
          setReceipts(nextReceipts);
        }
        setStatus({ kind: "ok", message: "Up to date." });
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
        const balance = await instance.getBalance();
        const connected: ConnectedWallet = {
          name,
          address,
          keyHash: resolvePaymentKeyHash(address),
          balance,
        };
        setWallet(connected);
        setStatus({ kind: "ok", message: `Connected ${name}.` });
        await refresh(connected);
      } catch (e) {
        setStatus({ kind: "error", message: (e as Error).message });
      }
    },
    [refresh],
  );

  const saveProvider = useCallback(() => {
    saveProviderUrl(providerUrl);
    setProviderSaved(true);
    refresh();
  }, [providerUrl, refresh]);

  const runAction = useCallback(
    async (label: string, parts: ReturnType<typeof buildDepositParts>) => {
      if (!deployment) return;
      const instance = walletRef.current;
      if (!instance) {
        setStatus({ kind: "error", message: "Connect a wallet first." });
        return;
      }
      setStatus({ kind: "busy", message: `${label}: building…` });
      try {
        const provider = makeProvider(providerUrl);
        const builder = new TxBuilder({ network: deployment.network, provider });
        const built = await builder.build(parts, { payer: instance });
        setStatus({ kind: "busy", message: `${label}: sign in your wallet…` });
        await built.sign();
        setStatus({ kind: "busy", message: `${label}: submitting…` });
        await built.submit();
        setLastTx(built.txHash);
        setStatus({ kind: "ok", message: `${label}: submitted ${built.txHash}` });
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
    if (!Number.isFinite(amount) || amount <= 0) {
      setStatus({ kind: "error", message: "Enter a positive ADA amount." });
      return;
    }
    setStatus({ kind: "busy", message: "Fetching the treasury UTxO…" });
    try {
      const provider = makeProvider(providerUrl);
      const utxo = await fetchTreasuryUtxo(provider, deployment);
      if (!utxo) throw new Error("Treasury UTxO not found on this provider.");
      const lovelace = BigInt(Math.round(amount * 1_000_000));
      await runAction("Deposit", buildDepositParts(deployment, utxo, lovelace));
    } catch (e) {
      setStatus({ kind: "error", message: `Deposit: ${(e as Error).message}` });
    }
  }, [deployment, providerUrl, depositAmount, runAction]);

  const claim = useCallback(
    async (stream: VestingStream) => {
      if (!deployment) return;
      await runAction("Claim", buildClaimParts(deployment, stream));
    },
    [deployment, runAction],
  );

  return (
    <main className="shell">
      <div className="topbar">
        <div className="brand">
          <h1>Fiscus</h1>
          <span>treasury · vesting · on-chain receipts</span>
        </div>
        <div className="row">
          {wallet ? (
            <span className="pill ok">● {wallet.name} connected</span>
          ) : (
            <span className="pill">wallet not connected</span>
          )}
          <span className="pill">
            {deployment ? `tenant: ${deployment.tenant}` : "loading tenant…"}
          </span>
        </div>
      </div>

      {status.message && (
        <p className={status.kind === "error" ? "error small" : "muted small"}>
          {status.kind === "busy" ? "⏳ " : status.kind === "ok" ? "✓ " : "⚠ "}
          {status.message}
        </p>
      )}

      <div className="grid">
        {/* Provider */}
        <section className="card col-8">
          <h2>Chain provider</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Paste a Blockfrost-compatible endpoint (Demeter embeds the key in the
            hostname). The key stays in your browser — nothing is bundled.
          </p>
          <div className="row">
            <input
              className="grow"
              placeholder="https://<key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0"
              value={providerUrl}
              onChange={(e) => {
                setProviderUrl(e.target.value);
                setProviderSaved(false);
              }}
            />
            <button onClick={saveProvider} disabled={!providerUrl.trim()}>
              Save & read chain
            </button>
          </div>
          {providerSaved && (
            <p className="muted small">Saved to this browser (localStorage).</p>
          )}
        </section>

        {/* Wallet */}
        <section className="card col-4">
          <h2>Wallet</h2>
          {wallet ? (
            <div className="kv">
              <dt>Address</dt>
              <dd className="mono">{shorten(wallet.address)}</dd>
              <dt>Key hash</dt>
              <dd className="mono">{shorten(wallet.keyHash)}</dd>
            </div>
          ) : installed.length === 0 ? (
            <p className="muted small">
              No CIP-30 wallet detected. Install Eternl (or another Cardano
              extension) and reload.
            </p>
          ) : (
            <div className="stack">
              {installed.map((w) => (
                <button key={w.name} onClick={() => connect(w.name)}>
                  Connect {w.name}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Treasury */}
        <section className="card col-6">
          <h2>Treasury</h2>
          {deployment && (
            <div className="kv">
              <dt>Address</dt>
              <dd className="mono">{shorten(treasuryAddress, 14, 10)}</dd>
              <dt>NFT</dt>
              <dd className="mono">{deployment.scripts.wallet?.tokenName}</dd>
              <dt>Members</dt>
              <dd>
                {deployment.parameters.threshold}-of-{deployment.parameters.members.length}
              </dd>
              <dt>Cap / period</dt>
              <dd>
                {formatAda(deployment.parameters.capLovelace)} every{" "}
                {Math.round(deployment.parameters.intervalMs / 60000)} min
              </dd>
              <dt>Balance</dt>
              <dd>
                {treasuryBalance.length === 0
                  ? "—"
                  : treasuryBalance
                      .filter((a) => a.unit === "lovelace")
                      .map((a) => formatAda(a.quantity))
                      .join(", ")}
              </dd>
            </div>
          )}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="secondary" onClick={() => refresh()} disabled={!providerUrl}>
              Refresh
            </button>
          </div>
        </section>

        {/* Deposit */}
        <section className="card col-6">
          <h2>Deposit into the treasury</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Single-signer: the connected wallet funds the treasury (spenders
            preserved).
          </p>
          <div className="row">
            <input
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              inputMode="decimal"
              style={{ width: 120 }}
            />
            <span className="muted small">ADA</span>
            <button
              onClick={deposit}
              disabled={
                !wallet || !providerUrl || !treasuryUtxoReady || status.kind === "busy"
              }
            >
              Deposit
            </button>
          </div>
          {!treasuryUtxoReady && providerUrl && (
            <p className="muted small">
              Treasury UTxO not found yet — is the provider URL correct and the
              tenant deployed?
            </p>
          )}
        </section>

        {/* Vesting */}
        <section className="card">
          <h2>Your vesting streams</h2>
          {!wallet ? (
            <p className="muted small">Connect a wallet to see your streams.</p>
          ) : streams.length === 0 ? (
            <p className="muted small">
              No streams with you as beneficiary at the shared vesting address.
            </p>
          ) : (
            <div className="stack">
              {streams.map((s) => (
                <div className="item" key={`${s.utxo.input.txHash}#${s.utxo.input.outputIndex}`}>
                  <div className="item-head">
                    <span className="mono small">
                      {shorten(s.utxo.input.txHash)}#{s.utxo.input.outputIndex}
                    </span>
                    <span className="amount">{formatAda(s.claimable)} claimable</span>
                  </div>
                  <div className="row small muted" style={{ marginBottom: 10 }}>
                    <span>vested {formatAda(s.vested)}</span>
                    <span>·</span>
                    <span>remaining {formatAda(s.remaining)}</span>
                  </div>
                  <button
                    onClick={() => claim(s)}
                    disabled={status.kind === "busy" || s.claimable <= 0n}
                  >
                    Claim vested
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Receipts */}
        <section className="card">
          <h2>Auditor receipts</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Outputs forced to the auditor address by the receipt policy — the
            on-chain audit trail.
          </p>
          {receipts.length === 0 ? (
            <p className="muted small">No receipts found at the auditor address yet.</p>
          ) : (
            <div className="stack">
              {receipts.map((r) => (
                <div className="item" key={`${r.txHash}#${r.outputIndex}`}>
                  <div className="item-head">
                    <span className="mono small">
                      {shorten(r.txHash)}#{r.outputIndex}
                    </span>
                    <span className="pill">{r.category ?? "receipt"}</span>
                  </div>
                  <span className="muted small">{formatAda(r.lovelace)} at the auditor</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 2-of-3 + demo runner */}
        <section className="card">
          <h2>2-of-3 treasury payment — run it live</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            A treasury payment needs two of the three member keys to sign the same
            transaction. The panel below runs the real <code>just demo</code> on
            your machine (ephemeral devnet, three throwaway keys): build → sign A →
            sign B → submit → receipt, plus the over-cap rejection. No simulated
            data.
          </p>
          <div className="steps" style={{ margin: "10px 0 14px" }}>
            <span className="step active">1 · settings</span>
            <span className="step active">2 · wallet 2-of-3</span>
            <span className="step active">3 · pay + receipt</span>
            <span className="step active">4 · over-cap reject</span>
            <span className="step active">5 · vesting claim</span>
          </div>
          <DemoPanel />
        </section>

        {lastTx && (
          <section className="card">
            <h2>Last transaction</h2>
            <p className="mono small">{lastTx}</p>
          </section>
        )}
      </div>
    </main>
  );
}
