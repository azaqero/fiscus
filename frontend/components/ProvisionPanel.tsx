"use client";

import { useState } from "react";

import {
  api,
  type PreparedOnboarding,
  type ProvisionParameters,
  type Tenant,
} from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import { short } from "@/components/widgets";

function optionalNumber(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export default function ProvisionPanel({ tenant }: { tenant: Tenant }) {
  const { wallet } = useWallet();
  const [ownerAddress, setOwnerAddress] = useState("");
  const [cap, setCap] = useState("50");
  const [interval, setIntervalMin] = useState("5");
  const [members, setMembers] = useState("");
  const [threshold, setThreshold] = useState("2");
  const [applyDelay, setApplyDelay] = useState("0");
  const [prepared, setPrepared] = useState<PreparedOnboarding | null>(null);
  const [signedTx, setSignedTx] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parameters = (): ProvisionParameters => {
    const params: ProvisionParameters = {};
    const capAda = optionalNumber(cap);
    if (capAda !== undefined) params.capLovelace = Math.round(capAda * 1_000_000);
    const intervalMin = optionalNumber(interval);
    if (intervalMin !== undefined) params.intervalMs = Math.round(intervalMin * 60_000);
    const list = members
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (list.length > 0) params.members = list;
    const thresholdValue = optionalNumber(threshold);
    if (thresholdValue !== undefined) params.threshold = thresholdValue;
    const delay = optionalNumber(applyDelay);
    if (delay !== undefined) params.applyDelayMs = delay;
    return params;
  };

  const refresh = async () => {
    const next = await api.provision(tenant.id, {
      ownerAddress: ownerAddress.trim(),
      parameters: parameters(),
    });
    setPrepared(next);
  };

  const prepare = async () => {
    if (!ownerAddress.trim()) {
      setError("Enter the Owner address that owns this tenant");
      return;
    }
    setBusy(true);
    setError(null);
    setSignedTx("");
    try {
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sign = async () => {
    if (!wallet || !prepared?.unsignedTx) return;
    setBusy(true);
    setError(null);
    try {
      setSignedTx(await wallet.instance.signTx(prepared.unsignedTx, true));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!prepared?.step || !signedTx) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.submitProvision(tenant.id, {
        step: prepared.step,
        tx: signedTx,
      });
      setSignedTx("");
      if (result.next === "settings" || result.next === "wallet") {
        await refresh();
      } else {
        setPrepared(result);
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const complete = prepared !== null && prepared.step === null;

  return (
    <div className="position">
      <span className="eyebrow">Provision · {tenant.name}</span>
      <p className="hint">
        The service prepares each unsigned transaction; the Owner signs it with a CIP-30
        wallet and the service submits the bytes. No tenant key reaches the server. Connect
        the <strong>Owner&apos;s</strong> wallet (for the address below) to sign.
      </p>
      <div className="row">
        <input
          className="grow"
          aria-label="Owner address"
          placeholder="addr_test1… (Owner address)"
          value={ownerAddress}
          onChange={(event) => setOwnerAddress(event.target.value)}
        />
      </div>
      <div className="row">
        <label className="muted small">
          Cap (ADA)
          <input
            aria-label="Cap in ADA"
            inputMode="decimal"
            value={cap}
            onChange={(event) => setCap(event.target.value)}
          />
        </label>
        <label className="muted small">
          Interval (min)
          <input
            aria-label="Interval in minutes"
            inputMode="decimal"
            value={interval}
            onChange={(event) => setIntervalMin(event.target.value)}
          />
        </label>
        <label className="muted small">
          Threshold
          <input
            aria-label="Threshold"
            inputMode="numeric"
            value={threshold}
            onChange={(event) => setThreshold(event.target.value)}
          />
        </label>
        <label className="muted small">
          Apply delay (ms)
          <input
            aria-label="Apply delay in milliseconds"
            inputMode="numeric"
            value={applyDelay}
            onChange={(event) => setApplyDelay(event.target.value)}
          />
        </label>
      </div>
      <div className="row">
        <input
          className="grow"
          aria-label="Members"
          placeholder="members (payment key hashes, comma separated; default Owner)"
          value={members}
          onChange={(event) => setMembers(event.target.value)}
        />
        <button onClick={() => void prepare()} disabled={busy}>
          {busy ? "Working…" : complete ? "Re-check" : "Prepare step"}
        </button>
      </div>
      <p className="hint">
        The treasury needs at least two members and a threshold of two or more
        (segregation of duties). List the member key hashes above.
      </p>

      {prepared && (
        <div className="chips" aria-live="polite">
          {prepared.completed.map((step) => (
            <span className="chip on" key={step}>
              {step}
            </span>
          ))}
        </div>
      )}

      {prepared && prepared.step && prepared.unsignedTx && (
        <div className="payment-form">
          <p className="hint">
            Step <strong>{prepared.step}</strong>
            {prepared.txHash ? ` · tx ${short(prepared.txHash, 10, 8)}` : ""}
          </p>
          <textarea
            aria-label="Unsigned transaction"
            className="unsigned-tx"
            readOnly
            rows={3}
            value={prepared.unsignedTx}
          />
          {!signedTx ? (
            <div className="row">
              <button onClick={() => void sign()} disabled={busy || !wallet}>
                {wallet ? "Sign with Owner wallet" : "Connect the Owner wallet to sign"}
              </button>
            </div>
          ) : (
            <div className="row">
              <button onClick={() => void submit()} disabled={busy}>
                {busy ? "Submitting…" : "Submit signed transaction"}
              </button>
            </div>
          )}
        </div>
      )}

      {complete && (
        <p className="hint" role="status">
          Provisioning complete: {prepared.completed.join(" → ")}.
        </p>
      )}

      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
