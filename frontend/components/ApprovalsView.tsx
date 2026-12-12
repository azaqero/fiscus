"use client";

import { useCallback, useEffect, useState } from "react";

import { api, type Proposal } from "@/lib/api";
import { hasCapability } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";
import { useWallet } from "@/lib/wallet";
import { short } from "@/components/widgets";
import { memberLabel, memberNames } from "@/lib/memberNames";

function remaining(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now;
  if (!Number.isFinite(ms) || ms <= 0) return "expired";
  const minutes = Math.floor(ms / 60_000);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
  return `${minutes}m left`;
}

export default function ApprovalsView({ tenantId }: { tenantId: string }) {
  const { session } = useSession();
  const { wallet } = useWallet();
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [names, setNames] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      setProposals(await api.proposals(tenantId));
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
    const poll = setInterval(() => void load(), 15_000);
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  useEffect(() => {
    const keyHashes = [...new Set(proposals.flatMap((row) => [...row.signers, ...row.signedBy]))];
    if (keyHashes.length === 0) return;
    let active = true;
    memberNames(tenantId, keyHashes).then((result) => {
      if (active) setNames(result);
    });
    return () => {
      active = false;
    };
  }, [proposals, tenantId]);

  const sign = async (proposal: Proposal) => {
    if (!wallet) return;
    setBusyId(proposal.id);
    setError(null);
    try {
      const detail = await api.proposal(tenantId, proposal.id);
      if (!detail.unsignedTx) throw new Error("proposal has no unsigned transaction");
      const signedTx = await wallet.instance.signTx(detail.unsignedTx, true);
      const result = await api.signProposal(tenantId, proposal.id, signedTx);
      if (result.submitError) {
        setError(`Signed, but submit failed: ${result.submitError}`);
      }
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const submit = async (proposal: Proposal) => {
    setBusyId(proposal.id);
    setError(null);
    try {
      await api.submitProposal(tenantId, proposal.id);
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const cancel = async (proposal: Proposal) => {
    setBusyId(proposal.id);
    setError(null);
    try {
      await api.cancelProposal(tenantId, proposal.id);
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  if (error && proposals.length === 0) {
    return (
      <div className="empty" role="alert">
        {error}
      </div>
    );
  }

  if (proposals.length === 0) {
    return <div className="empty">No proposals yet. Nothing is waiting for a signature.</div>;
  }

  const canExecute = session ? hasCapability(session.roles, "payment:execute") : false;

  return (
    <section>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="proposal-grid">
        {proposals.map((proposal) => {
          const expired = Date.parse(proposal.expiresAt) <= now;
          const canSign =
            !expired &&
            (proposal.status === "pending" || proposal.status === "ready") &&
            !proposal.signedByMe &&
            Boolean(wallet);
          const canSubmit = proposal.status === "ready" && !expired && canExecute;
          const canCancel = proposal.status === "pending" && !expired;
          return (
            <article className="proposal" key={proposal.id}>
              <div className="proposal-top">
                <span className="cat cat-payroll">{proposal.kind}</span>
                <span className="muted small">
                  {proposal.signatures}/{proposal.required} signed
                </span>
              </div>
              <h3 className="proposal-title">{proposal.description}</h3>
              <p className="muted small proposal-meta">
                {short(proposal.txHash, 12, 8)} ·{" "}
                {proposal.status === "submitted"
                  ? "submitted"
                  : proposal.status === "cancelled"
                    ? "cancelled"
                    : expired
                      ? "expired"
                      : remaining(proposal.expiresAt, now)}
              </p>
              <div className="member-tags proposal-signers">
                {proposal.signedBy.map((keyHash) => (
                  <em className="tag you" key={keyHash} title={keyHash}>
                    {memberLabel(keyHash, names)}
                  </em>
                ))}
                {proposal.signedBy.length === 0 && (
                  <span className="muted small">no signatures yet</span>
                )}
              </div>
              <div className="proposal-actions">
                {canSign && (
                  <button onClick={() => void sign(proposal)} disabled={busyId === proposal.id}>
                    {busyId === proposal.id ? "Signing…" : proposal.signedByMe ? "Signed" : "Sign"}
                  </button>
                )}
                {proposal.signedByMe && proposal.status !== "submitted" && (
                  <span className="chip">you signed</span>
                )}
                {canSubmit && session && (
                  <button
                    className="secondary"
                    onClick={() => void submit(proposal)}
                    disabled={busyId === proposal.id}
                  >
                    Submit
                  </button>
                )}
                {canCancel && session?.keyHash === proposal.createdBy && (
                  <button
                    className="secondary"
                    onClick={() => void cancel(proposal)}
                    disabled={busyId === proposal.id}
                  >
                    Cancel
                  </button>
                )}
                {proposal.status === "submitted" && <span className="chip on">submitted</span>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
