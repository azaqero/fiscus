"use client";

import { useEffect, useState } from "react";

import {
  formatAda,
  type PeriodUsage,
  type ReceiptView,
  type VestingStream,
} from "@/lib/chain";

// Shared product widgets. Both the public page (`ProductApp`) and the
// role-scoped shell (`ScreenView`) render these — one implementation, one look.

export function short(value: string, head = 8, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function hexToText(hex: string): string {
  try {
    const bytes = new Uint8Array(hex.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
    return new TextDecoder().decode(bytes);
  } catch {
    return hex;
  }
}

/** Coarse, human time-until. `now` when the deadline already passed. */
export function until(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "now";
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

export function explorerBase(network: string): string {
  if (network === "mainnet") return "https://cardanoscan.io";
  if (network === "preview") return "https://preview.cardanoscan.io";
  return "https://preprod.cardanoscan.io";
}

export function Copy({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      onClick={() => {
        navigator.clipboard?.writeText(value);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      aria-label="Copy address"
    >
      {done ? "copied" : "copy"}
    </button>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-mark" aria-hidden="true">
        ∅
      </span>
      {children}
    </div>
  );
}

export function PeriodBar({
  usage,
  capLovelace,
}: {
  usage: PeriodUsage | null;
  capLovelace: number;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const spent = usage?.spent ?? 0n;
  const cap = usage?.cap ?? BigInt(capLovelace);
  const pct = cap > 0n ? Math.min(100, Number((spent * 100n) / cap)) : 0;
  return (
    <section className="period-bar" aria-label="Period cap usage">
      <div className="period-fill" style={{ width: `${pct}%` }} />
      <div className="period-labels">
        <span>
          <strong>{formatAda(spent)}</strong> of {formatAda(cap)} this period
        </span>
        <span className="muted">
          {usage ? `resets in ${until(usage.resetAt - now)}` : "cap state unavailable"}
        </span>
      </div>
    </section>
  );
}

export function ReceiptList({
  receipts,
  explorer,
  emptyCopy,
}: {
  receipts: ReceiptView[];
  explorer: string;
  emptyCopy: string;
}) {
  if (receipts.length === 0) return <EmptyState>{emptyCopy}</EmptyState>;
  return (
    <ol className="timeline">
      {receipts.map((receipt) => (
        <li key={`${receipt.txHash}#${receipt.outputIndex}`}>
          <span className={`cat cat-${receipt.category ?? "other"}`}>
            {receipt.category ?? "receipt"}
          </span>
          <a
            className="mono"
            href={`${explorer}/transaction/${receipt.txHash}`}
            target="_blank"
            rel="noreferrer"
          >
            {short(receipt.txHash, 12, 8)}
          </a>
          <span className="muted small">#{receipt.outputIndex}</span>
          <a
            className="verify-link"
            href={`${explorer}/transaction/${receipt.txHash}`}
            target="_blank"
            rel="noreferrer"
          >
            verify ↗
          </a>
        </li>
      ))}
    </ol>
  );
}

export function StreamList({
  streams,
  canClaim,
  busy,
  onClaim,
  emptyCopy = "No vesting streams here yet.",
}: {
  streams: VestingStream[];
  canClaim: boolean;
  busy: boolean;
  onClaim: (stream: VestingStream) => void;
  emptyCopy?: string;
}) {
  if (streams.length === 0) return <EmptyState>{emptyCopy}</EmptyState>;
  return (
    <div className="stream-row">
      {streams.map((stream) => {
        const total = stream.remaining + stream.claimable;
        const pct = total > 0n ? Number((stream.claimable * 100n) / total) : 0;
        return (
          <article
            className="stream"
            key={`${stream.utxo.input.txHash}#${stream.utxo.input.outputIndex}`}
          >
            <div className="stream-top">
              <span className="stream-amount">{formatAda(stream.claimable)}</span>
              <span className="muted small">claimable</span>
            </div>
            <div className="progress">
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <div className="stream-meta">
              <span>{pct}% vested</span>
              <span>{formatAda(stream.remaining)} locked</span>
            </div>
            {canClaim && (
              <button onClick={() => onClaim(stream)} disabled={busy || stream.claimable <= 0n}>
                Claim
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
}
