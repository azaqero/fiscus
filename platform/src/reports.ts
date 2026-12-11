import { REPORT_TYPES, reportsFor, type ReportType, type Role } from "@fiscus/core";

import type { ChainEvent } from "./cache.js";

export type { ReportType };
export { REPORT_TYPES };

export interface ReportRow {
  txHash: string;
  outputIndex: number;
  kind: string;
  address: string | null;
  category: string | null;
  amount: string;
  assetUnit: string;
  slot: number | null;
  blockTime: string | null;
}

export interface Report {
  type: ReportType;
  rows: ReportRow[];
  totals: Record<string, string>;
  asOf: { slot: number | null; syncedAt: string | null };
}

export function allowedReports(roles: Role[]): ReportType[] | "all" | "own" {
  return reportsFor(roles);
}

export function canAccessReport(roles: Role[], type: ReportType): boolean {
  const allowed = reportsFor(roles);
  if (allowed === "all") return true;
  if (allowed === "own") return false; // own-history reports are handled separately
  return allowed.includes(type);
}

function categoryFilter(type: ReportType): string | null {
  if (type === "payroll") return "payroll";
  if (type === "grants") return "grant";
  return null;
}

/** Build a report from cached events. Totals are integer strings per asset. */
export function buildReport(
  type: ReportType,
  events: ChainEvent[],
  asOf: { slot: number | null; syncedAt: string | null },
): Report {
  const category = categoryFilter(type);
  const selected = category ? events.filter((e) => e.category === category) : events;

  const totals = new Map<string, bigint>();
  for (const e of selected) {
    totals.set(e.assetUnit, (totals.get(e.assetUnit) ?? 0n) + BigInt(e.amount));
  }

  return {
    type,
    rows: selected.map((e) => ({
      txHash: e.txHash,
      outputIndex: e.outputIndex,
      kind: e.kind,
      address: e.address ?? null,
      category: e.category ?? null,
      amount: e.amount,
      assetUnit: e.assetUnit,
      slot: e.slot ?? null,
      blockTime: e.blockTime ?? null,
    })),
    totals: Object.fromEntries([...totals].map(([unit, sum]) => [unit, sum.toString()])),
    asOf,
  };
}
