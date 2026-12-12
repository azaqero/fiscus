"use client";

import { useEffect, useState } from "react";

import { api, type BillingSummary } from "@/lib/api";

function usd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function date(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toISOString().slice(0, 10);
}

function statusChip(status: string): string {
  if (status === "paid") return "on";
  if (status === "overdue" || status === "manual") return "warn";
  return "";
}

export default function BillingView({ tenantId }: { tenantId: string }) {
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .billing(tenantId)
      .then((data) => active && setSummary(data))
      .catch((cause) => active && setError((cause as Error).message));
    return () => {
      active = false;
    };
  }, [tenantId]);

  if (error) return <p className="error small" role="alert">{error}</p>;
  if (!summary) return <p className="hint">Loading billing…</p>;

  const { plan, subscription, usage, invoices } = summary;
  const latest = usage[0] ?? null;

  return (
    <section className="position">
      <span className="eyebrow">Plan &amp; usage</span>

      {plan ? (
        <dl className="kv-list">
          <dt className="muted">Plan</dt>
          <dd>
            {plan.name} {plan.custom ? <span className="chip warn">custom</span> : null}
          </dd>
          <dt className="muted">Fixed</dt>
          <dd>{plan.custom ? "Negotiated" : `${usd(plan.monthlyUsdCents)} / month`}</dd>
          <dt className="muted">Commission</dt>
          <dd>
            {plan.custom
              ? "Per contract"
              : `${(plan.bps / 100).toFixed(2)}% above ${usd(plan.volumeThresholdUsdCents)}`}
          </dd>
          <dt className="muted">Status</dt>
          <dd>{subscription?.status ?? "—"}</dd>
        </dl>
      ) : (
        <div className="empty">No plan assigned to this workspace yet.</div>
      )}

      {latest ? (
        <div className="position">
          <span className="eyebrow">Latest period</span>
          <dl className="kv-list">
            <dt className="muted">Period</dt>
            <dd>
              {date(latest.periodStart)} → {date(latest.periodEnd)}
            </dd>
            <dt className="muted">Billable volume</dt>
            <dd>{usd(latest.volumeUsdCents)}</dd>
            <dt className="muted">Commission</dt>
            <dd>{usd(latest.commissionUsdCents)}</dd>
            <dt className="muted">Fixed</dt>
            <dd>{usd(latest.monthlyUsdCents)}</dd>
            <dt className="muted">Total</dt>
            <dd>{usd(latest.totalUsdCents)}</dd>
            <dt className="muted">Rate</dt>
            <dd>
              {latest.twapUsdPerAda ?? "—"} USD/ADA
              {latest.rateSource ? ` · ${latest.rateSource}` : ""}
            </dd>
          </dl>
        </div>
      ) : null}

      <div className="position">
        <span className="eyebrow">Invoices</span>
        {invoices.length === 0 ? (
          <div className="empty">No invoices yet.</div>
        ) : (
          <ul className="directory-list">
            {invoices.map((invoice) => (
              <li className="directory-item" key={invoice.id}>
                <div className="directory-row">
                  <div className="directory-main">
                    <strong>
                      {date(invoice.periodStart)} → {date(invoice.periodEnd)}
                    </strong>
                    <span className="muted small">{usd(invoice.totalUsdCents)}</span>
                    <span className={`chip ${statusChip(invoice.status)}`}>{invoice.status}</span>
                  </div>
                  <div className="row directory-row-actions">
                    <span className="muted small">due {date(invoice.dueAt)}</span>
                    {invoice.paymentAddress && invoice.status !== "paid" ? (
                      <span className="tag" title={invoice.paymentAddress}>
                        pay to {invoice.paymentAddress.slice(0, 12)}…
                      </span>
                    ) : null}
                    {invoice.txHash ? (
                      <span className="tag" title={invoice.txHash}>
                        tx {invoice.txHash.slice(0, 10)}…
                      </span>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
