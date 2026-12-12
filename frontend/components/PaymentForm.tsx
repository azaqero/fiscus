"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { api } from "@/lib/api";
import type { Deployment } from "@/lib/deployment";
import { fetchTreasuryUtxo, makeProvider } from "@/lib/chain";
import { buildPaymentTx, fetchSettingsUtxo } from "@/lib/payment";
import { useWallet } from "@/lib/wallet";
import { memberLabel, memberNames } from "@/lib/memberNames";

export default function PaymentForm({
  tenantId,
  deployment,
  providerUrl,
}: {
  tenantId: string;
  deployment: Deployment;
  providerUrl: string;
}) {
  const { wallet } = useWallet();
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("10");
  const [category, setCategory] = useState(deployment.parameters.categories[0] ?? "payroll");
  const [description, setDescription] = useState("");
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
    if (!payee.trim()) {
      setError("Enter a recipient address");
      return;
    }
    if (!Number.isFinite(Number(amount)) || lovelace <= 0n) {
      setError("Enter a positive ADA amount");
      return;
    }
    if (signers.length !== deployment.parameters.threshold) {
      setError(`Select exactly ${deployment.parameters.threshold} signers`);
      return;
    }
    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const provider = makeProvider(providerUrl);
      const walletUtxo = await fetchTreasuryUtxo(provider, deployment);
      if (!walletUtxo) throw new Error("treasury UTxO not found");
      const settingsUtxo = await fetchSettingsUtxo(provider, deployment as never);
      const built = await buildPaymentTx({
        deployment: deployment as never,
        provider,
        payer: wallet.instance,
        walletUtxo,
        settingsUtxo,
        payee: payee.trim(),
        lovelace,
        category,
        signers,
      });
      const proposal = await api.createProposal(tenantId, {
        kind: "payment",
        description: description.trim() || `Pay ${amount} ADA to ${payee.slice(0, 12)}…`,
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
          aria-label="Recipient address"
          placeholder="addr_test1…"
          value={payee}
          onChange={(event) => setPayee(event.target.value)}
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
          {busy ? "Building…" : "Create proposal"}
        </button>
      </div>
      <div className="signer-picker">
        <span className="eyebrow">Required signers · {signers.length}/{deployment.parameters.threshold}</span>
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
      {!wallet && <p className="hint">Connect your wallet to build the payout.</p>}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {created && (
        <p className="hint" role="status">
          Proposal {created.slice(0, 8)} created. <Link href="/app/approvals">Go to approvals →</Link>
        </p>
      )}
    </div>
  );
}
