"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { resolvePaymentKeyHash } from "@meshsdk/core";

import { api } from "@/lib/api";
import type { Deployment } from "@/lib/deployment";
import { fetchTreasuryUtxo, makeProvider } from "@/lib/chain";
import { fetchSettingsUtxo } from "@/lib/payment";
import { buildStreamTx } from "@/lib/stream";
import { useWallet } from "@/lib/wallet";
import { memberLabel, memberNames } from "@/lib/memberNames";

const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_HASH = /^[0-9a-f]{56}$/i;

/** POSIX ms → value accepted by <input type="datetime-local"> (local time). */
function toLocalInput(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function parseLocal(value: string, fallback: number): number {
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : fallback;
}

export default function StreamForm({
  tenantId,
  deployment,
  providerUrl,
}: {
  tenantId: string;
  deployment: Deployment;
  providerUrl: string;
}) {
  const { wallet } = useWallet();
  const now = Date.now();
  const endDefault = now + 365 * DAY_MS;
  const [beneficiary, setBeneficiary] = useState("");
  const [amount, setAmount] = useState("10");
  const [category, setCategory] = useState(
    deployment.parameters.categories.includes("payroll")
      ? "payroll"
      : (deployment.parameters.categories[0] ?? "payroll"),
  );
  const [description, setDescription] = useState("");
  const [start, setStart] = useState(toLocalInput(now));
  const [end, setEnd] = useState(toLocalInput(endDefault));
  const [recovery, setRecovery] = useState(toLocalInput(endDefault + 30 * DAY_MS));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [signers, setSigners] = useState<string[]>(
    deployment.parameters.members.slice(0, deployment.parameters.threshold),
  );
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    memberNames(tenantId, deployment.parameters.members).then((result) => {
      if (active) setNames(result);
    });
    return () => {
      active = false;
    };
  }, [tenantId, deployment.parameters.members]);

  const submit = async () => {
    if (!wallet) return;
    const lovelace = BigInt(Math.round(Number(amount) * 1_000_000));
    if (!beneficiary.trim()) {
      setError("Enter a beneficiary address or payment key hash");
      return;
    }
    if (!Number.isFinite(Number(amount)) || lovelace <= 0n) {
      setError("Enter a positive ADA amount");
      return;
    }
    const startTime = parseLocal(start, NaN);
    const endTime = parseLocal(end, NaN);
    const recoveryTime = parseLocal(recovery, NaN);
    if (![startTime, endTime, recoveryTime].every(Number.isFinite)) {
      setError("Enter valid start, end and recovery times");
      return;
    }
    if (!(startTime < endTime && endTime < recoveryTime)) {
      setError("Times must satisfy start < end < recovery");
      return;
    }
    if (signers.length !== deployment.parameters.threshold) {
      setError(`Select exactly ${deployment.parameters.threshold} signers`);
      return;
    }

    let hash = beneficiary.trim();
    if (!KEY_HASH.test(hash)) {
      try {
        hash = resolvePaymentKeyHash(hash);
      } catch {
        setError("Beneficiary must be a Cardano address or a 56-hex payment key hash");
        return;
      }
    }

    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const provider = makeProvider(providerUrl);
      const walletUtxo = await fetchTreasuryUtxo(provider, deployment);
      if (!walletUtxo) throw new Error("treasury UTxO not found");
      const settingsUtxo = await fetchSettingsUtxo(provider, deployment as never);
      const built = await buildStreamTx({
        deployment: deployment as never,
        provider,
        payer: wallet.instance,
        walletUtxo,
        settingsUtxo,
        terms: {
          beneficiary: { kind: "key", hash },
          locker: { kind: "key", hash: deployment.parameters.admin },
          totalLovelace: lovelace,
          startTime,
          endTime,
          recoveryTime,
        },
        category,
        signers,
      });
      const proposal = await api.createProposal(tenantId, {
        kind: "stream",
        description:
          description.trim() ||
          `Stream ${amount} ADA to ${hash.slice(0, 10)}… until ${new Date(endTime).toLocaleDateString()}`,
        unsignedTx: built.tx,
        txHash: built.txHash,
        required: deployment.parameters.threshold,
        expiresAt: new Date(built.validUntil).toISOString(),
        signers,
      });
      setCreated(proposal.id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="payment-form">
      <div className="row">
        <input
          className="grow"
          aria-label="Beneficiary address or key hash"
          placeholder="addr_test1… or payment key hash"
          value={beneficiary}
          onChange={(event) => setBeneficiary(event.target.value)}
        />
        <input
          aria-label="Amount in ADA"
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <span className="muted">ADA</span>
      </div>
      <div className="row">
        <label className="muted small">
          Start
          <input
            aria-label="Start time"
            type="datetime-local"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </label>
        <label className="muted small">
          End
          <input
            aria-label="End time"
            type="datetime-local"
            value={end}
            onChange={(event) => setEnd(event.target.value)}
          />
        </label>
        <label className="muted small">
          Recovery
          <input
            aria-label="Recovery time"
            type="datetime-local"
            value={recovery}
            onChange={(event) => setRecovery(event.target.value)}
          />
        </label>
      </div>
      <div className="row">
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          aria-label="Category"
        >
          {deployment.parameters.categories.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <input
          className="grow"
          aria-label="Description"
          placeholder="Description (optional)"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
        <button onClick={() => void submit()} disabled={busy || !wallet}>
          {busy ? "Building…" : "Create stream proposal"}
        </button>
      </div>
      <div className="signer-picker">
        <span className="eyebrow">
          Required signers · {signers.length}/{deployment.parameters.threshold}
        </span>
        <div className="row">
          {deployment.parameters.members.map((member) => {
            const selected = signers.includes(member);
            return (
              <button
                key={member}
                type="button"
                className="signer-chip"
                aria-pressed={selected}
                disabled={!selected && signers.length >= deployment.parameters.threshold}
                onClick={() =>
                  setSigners((current) => {
                    if (current.includes(member)) {
                      return current.filter((entry) => entry !== member);
                    }
                    if (current.length >= deployment.parameters.threshold) return current;
                    return [...current, member];
                  })
                }
              >
                {memberLabel(member, names)}
              </button>
            );
          })}
        </div>
      </div>
      {!wallet && <p className="hint">Connect your wallet to build the stream.</p>}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {created && (
        <p className="hint" role="status">
          Stream proposal {created.slice(0, 8)} created.{" "}
          <Link href="/app/approvals">Go to approvals →</Link>
        </p>
      )}
    </div>
  );
}
