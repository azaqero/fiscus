"use client";

export type TxPhase = "building" | "signing" | "submitting" | "confirmed" | "error";

export interface TxState {
  label: string;
  phase: TxPhase;
  txHash?: string;
  error?: string;
}

const STEPS: { id: Exclude<TxPhase, "error">; label: string }[] = [
  { id: "building", label: "Build" },
  { id: "signing", label: "Sign" },
  { id: "submitting", label: "Submit" },
  { id: "confirmed", label: "Confirmed" },
];

/** True while a transaction is in flight and actions should be disabled. */
export function txBusy(tx: TxState | null): boolean {
  return Boolean(tx && tx.phase !== "confirmed" && tx.phase !== "error");
}

/**
 * Persistent transaction panel: the app's most important state must not hide in
 * a footer. Steps mirror what the wallet is doing; the confirmed state links out.
 */
export default function TxPanel({
  tx,
  explorer,
  onDismiss,
}: {
  tx: TxState | null;
  explorer: string;
  onDismiss: () => void;
}) {
  if (!tx) return null;
  const activeIndex = STEPS.findIndex((step) => step.id === tx.phase);

  return (
    <section className="tx-panel" role="status" aria-live="polite">
      <div className="tx-head">
        <span className="tx-title">
          {tx.label || "Transaction"}
          {tx.phase !== "error" && tx.phase !== "confirmed" && (
            <span className="tx-spinner" aria-hidden="true" />
          )}
        </span>
        {(tx.phase === "confirmed" || tx.phase === "error") && (
          <button className="tx-close" onClick={onDismiss} aria-label="Dismiss">
            ×
          </button>
        )}
      </div>

      {tx.phase === "error" ? (
        <p className="error small" style={{ margin: 0 }}>
          {tx.error}
        </p>
      ) : (
        <ol className="tx-steps">
          {STEPS.map((step, index) => (
            <li
              key={step.id}
              className={
                index < activeIndex || tx.phase === "confirmed"
                  ? "done"
                  : index === activeIndex
                    ? "active"
                    : ""
              }
            >
              <span className="tx-dot" aria-hidden="true" />
              {step.label}
            </li>
          ))}
        </ol>
      )}

      {tx.txHash && (
        <a
          className="tx-link"
          href={`${explorer}/transaction/${tx.txHash}`}
          target="_blank"
          rel="noreferrer"
        >
          View transaction ↗
        </a>
      )}
    </section>
  );
}
