"use client";

import { useCallback, useEffect, useState } from "react";

import {
  api,
  downloadReport,
  type Report,
  type ReportType,
} from "@/lib/api";
import { formatAda } from "@/lib/chain";
import { short } from "@/components/widgets";

const ALL_TYPES: ReportType[] = ["audit", "payroll", "budget", "grants", "cashflow"];

const LABELS: Record<ReportType, string> = {
  audit: "Audit trail",
  payroll: "Payroll",
  budget: "Budget",
  grants: "Grants",
  cashflow: "Cashflow",
};

function amount(value: string, unit: string): string {
  return unit === "lovelace" ? formatAda(value) : `${value} ${unit}`;
}

export default function ReportsView({ tenantId, explorer }: { tenantId: string; explorer: string }) {
  const [types, setTypes] = useState<ReportType[]>([]);
  const [selected, setSelected] = useState<ReportType | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .reports(tenantId)
      .then(({ allowed }) => {
        if (!active) return;
        const next = allowed === "all" ? ALL_TYPES : allowed === "own" ? [] : allowed;
        setTypes(next);
        setSelected(next[0] ?? null);
      })
      .catch((cause) => active && setError((cause as Error).message));
    return () => {
      active = false;
    };
  }, [tenantId]);

  const load = useCallback(
    async (type: ReportType) => {
      setSelected(type);
      setLoading(true);
      setError(null);
      try {
        setReport(await api.report(tenantId, type));
      } catch (cause) {
        setReport(null);
        setError((cause as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [tenantId],
  );

  useEffect(() => {
    if (selected) void load(selected);
  }, [selected, load]);

  const exportAs = async (format: "csv" | "pdf") => {
    if (!selected) return;
    setError(null);
    try {
      await downloadReport(tenantId, selected, format);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const refresh = async () => {
    if (!selected) return;
    setRefreshing(true);
    setError(null);
    try {
      await api.refreshReport(tenantId, selected);
      setReport(await api.report(tenantId, selected));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  if (types.length === 0) {
    return (
      <div className="empty">
        No reports for your role. Beneficiary payment history lives in My payments.
      </div>
    );
  }

  return (
    <section>
      <div className="home-grid" role="tablist" aria-label="Reports">
        {types.map((type) => (
          <button
            key={type}
            role="tab"
            aria-selected={selected === type}
            className="report-card"
            onClick={() => setSelected(type)}
          >
            <span className="home-card-label">{LABELS[type]}</span>
            <span className="home-card-verb">View report →</span>
          </button>
        ))}
      </div>

      {error && (
        <p className="error small" role="alert" style={{ marginTop: 14 }}>
          {error}
        </p>
      )}

      {selected && (
        <section className="report-detail" aria-busy={loading}>
          <div className="report-head">
            <div>
              <span className="eyebrow">{LABELS[selected]}</span>
              <p className="muted small" style={{ margin: 0 }}>
                {report
                  ? `${report.rows.length} rows · as of slot ${report.asOf.slot ?? "—"} · ${report.asOf.syncedAt ?? "never synced"}`
                  : loading
                    ? "Reading the report…"
                    : ""}
              </p>
            </div>
            <div className="chain-actions">
              <button className="secondary" onClick={() => void refresh()} disabled={refreshing}>
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
              <button className="secondary" onClick={() => void exportAs("csv")} disabled={!report}>
                CSV
              </button>
              <button className="secondary" onClick={() => void exportAs("pdf")} disabled={!report}>
                PDF
              </button>
            </div>
          </div>

          {report && Object.keys(report.totals).length > 0 && (
            <div className="report-totals">
              {Object.entries(report.totals).map(([unit, sum]) => (
                <span className="chip" key={unit}>
                  total {amount(sum, unit)}
                </span>
              ))}
            </div>
          )}

          {report && report.rows.length === 0 && (
            <div className="empty">No rows for this report yet.</div>
          )}

          {report && report.rows.length > 0 && (
            <ol className="timeline report-rows">
              {report.rows.map((row) => (
                <li key={`${row.txHash}#${row.outputIndex}`}>
                  <span className={`cat cat-${row.category ?? row.kind}`}>
                    {row.category ?? row.kind}
                  </span>
                  <a
                    className="mono"
                    href={`${explorer}/transaction/${row.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(row.txHash, 12, 8)}
                  </a>
                  <span className="muted small">slot {row.slot ?? "—"}</span>
                  <span className="report-amount">{amount(row.amount, row.assetUnit)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </section>
  );
}
