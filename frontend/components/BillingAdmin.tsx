"use client";

import { useCallback, useEffect, useState } from "react";

import { api, type BillingSummary, type Plan } from "@/lib/api";

function usd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function monthRange(month: string): { start: string; end: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (mon < 1 || mon > 12) return null;
  return {
    start: new Date(Date.UTC(year, mon - 1, 1)).toISOString(),
    end: new Date(Date.UTC(year, mon, 1)).toISOString(),
  };
}

/** Platform operator: manage plans and assign them to tenants. */
export default function BillingAdmin({ onChanged }: { onChanged?: () => void }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [monthly, setMonthly] = useState("100");
  const [bps, setBps] = useState("20");
  const [threshold, setThreshold] = useState("50000");
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dunningNotice, setDunningNotice] = useState<string | null>(null);

  const runDunningNow = async () => {
    setError(null);
    setDunningNotice(null);
    try {
      const result = await api.runDunning();
      setDunningNotice(
        `Marked ${result.invoices} invoice(s) overdue; ${result.tenants} tenant(s) in dunning.`,
      );
      onChanged?.();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const load = useCallback(async () => {
    try {
      setPlans(await api.plans());
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!code.trim() || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.createPlan({
        code: code.trim(),
        name: name.trim(),
        monthlyUsdCents: Math.round(Number(monthly) * 100) || 0,
        bps: Number(bps) || 0,
        volumeThresholdUsdCents: Math.round(Number(threshold) * 100) || 0,
        custom,
      });
      setCode("");
      setName("");
      await load();
      onChanged?.();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="position billing-admin">
      <span className="eyebrow">Plans</span>
      <p className="hint">
        Fixed monthly + commission (bps) on the volume above the threshold. 100 bps = 1%.
        Custom = enterprise, negotiated price with a manual invoice (no auto-billing).
      </p>

      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <div className="field">
          <label className="field-label" htmlFor="plan-code">Code</label>
          <input id="plan-code" placeholder="starter" value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="plan-name">Name</label>
          <input id="plan-name" placeholder="Starter" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="plan-monthly">Monthly (USD)</label>
          <input
            id="plan-monthly"
            inputMode="decimal"
            value={monthly}
            disabled={custom}
            onChange={(e) => setMonthly(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="plan-bps">
            Commission (bps) · {((Number(bps) || 0) / 100).toFixed(2)}%
          </label>
          <input
            id="plan-bps"
            inputMode="numeric"
            value={bps}
            disabled={custom}
            onChange={(e) => setBps(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="plan-threshold">Threshold (USD)</label>
          <input
            id="plan-threshold"
            inputMode="decimal"
            value={threshold}
            disabled={custom}
            onChange={(e) => setThreshold(e.target.value)}
          />
        </div>
        <label className="field-inline" htmlFor="plan-custom">
          <input id="plan-custom" type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} />
          <span className="small">Custom (enterprise, manual invoice)</span>
        </label>
        <button type="submit" disabled={busy || !code.trim() || !name.trim()}>
          {busy ? "Creating…" : "Create plan"}
        </button>
      </form>

      {error && <p className="error small" role="alert">{error}</p>}

      {plans.length === 0 ? (
        <div className="empty">No plans yet.</div>
      ) : (
        <ul className="directory-list">
          {plans.map((plan) => (
            <li className="directory-item" key={plan.id}>
              <div className="directory-row">
                <div className="directory-main">
                  <strong>{plan.name}</strong>
                  <span className="muted small">{plan.code}</span>
                  {plan.custom ? (
                    <span className="chip warn">custom</span>
                  ) : (
                    <span className="muted small">
                      {usd(plan.monthlyUsdCents)}/mo + {(plan.bps / 100).toFixed(2)}% above{" "}
                      {usd(plan.volumeThresholdUsdCents)}
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="row" style={{ marginTop: 14 }}>
        <button className="secondary" onClick={() => void runDunningNow()}>
          Run dunning now
        </button>
        {dunningNotice && <span className="hint small">{dunningNotice}</span>}
      </div>
    </section>
  );
}

/** Per-tenant billing: current plan, assign plan, close a period. */
export function TenantBillingPanel({ tenantId }: { tenantId: string }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [planCode, setPlanCode] = useState("");
  const [twap, setTwap] = useState("");
  const [source, setSource] = useState("pyth");
  const [periodMonth, setPeriodMonth] = useState(currentMonth());
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([api.plans(), api.billing(tenantId)]);
      setPlans(p);
      setSummary(s);
      setPlanCode(s.plan?.code ?? p[0]?.code ?? "");
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const assign = async () => {
    if (!planCode) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.assignSubscription(tenantId, { planCode });
      await load();
      setNotice(`Plan "${planCode}" assigned to this tenant.`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    const raw = twap.trim();
    const rate = raw ? Number(raw) : undefined;
    if (rate !== undefined && (!Number.isFinite(rate) || rate <= 0)) {
      setError("Enter a positive TWAP, or leave it empty to auto-fetch.");
      return;
    }
    const period = monthRange(periodMonth);
    if (!period) {
      setError("Pick a billing month.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.closePeriod(tenantId, {
        rateSource: source,
        periodStart: period.start,
        periodEnd: period.end,
        ...(rate !== undefined ? { twapUsdPerAda: rate } : {}),
      });
      await load();
      setNotice(
        result.created
          ? `Period closed — invoice for $${(result.invoice.totalUsdCents / 100).toFixed(2)} created.`
          : "That period was already closed; no new invoice was created.",
      );
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    const invoice = summary?.invoices.find((item) => item.status !== "paid");
    if (!invoice) {
      setVerifyNotice("No open invoice.");
      return;
    }
    setBusy(true);
    setError(null);
    setVerifyNotice(null);
    try {
      const result = await api.verifyInvoice(tenantId, invoice.id);
      setVerifyNotice(
        result.paid
          ? `Paid — received ${result.received} lovelace.`
          : `Not yet — received ${result.received} / expected ${result.expected ?? "?"} lovelace.`,
      );
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tenant-billing">
      <span className="eyebrow">Billing for this tenant</span>
      {summary?.plan ? (
        <p className="hint small">
          Current: <strong>{summary.plan.name}</strong> · {summary.invoices.length} invoice(s)
        </p>
      ) : (
        <p className="hint small">No plan assigned yet.</p>
      )}

      <div className="form-grid">
        <div className="field">
          <label className="field-label" htmlFor={`assign-plan-${tenantId}`}>Plan</label>
          <select
            id={`assign-plan-${tenantId}`}
            value={planCode}
            onChange={(e) => setPlanCode(e.target.value)}
          >
            {plans.map((p) => (
              <option key={p.id} value={p.code}>{p.name}</option>
            ))}
          </select>
        </div>
        <button className="secondary" onClick={() => void assign()} disabled={busy || !planCode}>
          Assign plan
        </button>
      </div>

      <div className="form-grid">
        <div className="field">
          <label className="field-label" htmlFor={`period-${tenantId}`}>Billing month</label>
          <input
            id={`period-${tenantId}`}
            type="month"
            value={periodMonth}
            onChange={(e) => setPeriodMonth(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`twap-${tenantId}`}>
            TWAP (USD per ADA) — empty = auto
          </label>
          <input
            id={`twap-${tenantId}`}
            inputMode="decimal"
            placeholder="auto (Pyth / CoinGecko)"
            value={twap}
            onChange={(e) => setTwap(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`source-${tenantId}`}>Rate source</label>
          <select id={`source-${tenantId}`} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="pyth">pyth</option>
            <option value="coingecko">coingecko</option>
          </select>
        </div>
        <button className="secondary" onClick={() => void close()} disabled={busy}>
          Close period
        </button>
      </div>

      <div className="row" style={{ marginTop: 8 }}>
        <button className="secondary" onClick={() => void verify()} disabled={busy}>
          Verify payment
        </button>
        {verifyNotice && <span className="hint small">{verifyNotice}</span>}
      </div>

      {error && <p className="error small" role="alert">{error}</p>}
      {notice && <p className="hint" role="status">✓ {notice}</p>}
    </div>
  );
}
