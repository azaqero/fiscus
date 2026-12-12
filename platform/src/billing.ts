// Billing computation: billable volume from cached chain events, USD valuation
// and the hybrid (fixed + bps) commission. Pure and DB-free so it is easy to
// test; persistence lives in the invoice/usage repositories added later.
//
// Semantics (ADR-0007, ADR-0015):
// - Billable volume = treasury outflows at commitment (direct payouts + stream
//   funding), counted once. Deposits, vesting claims, internal transfers,
//   receipt outputs and network fees never count.
// - `chain_events.outflow_amount` holds the real treasury outflow per event.
//   A stream funding tx produces both a `stream` event (funded amount) and a
//   `receipt` event; the receipt is dropped when its `txHash` already has a
//   stream event, so the same outflow is never counted twice.

import type { ChainEvent } from "./cache.js";

/** ISO-8601 bounds; `start` inclusive, `end` exclusive. */
export interface BillingPeriod {
  start: string;
  end: string;
}

/** The pricing fields of a plan needed to compute an invoice. */
export interface BillingPlan {
  monthlyUsdCents: number;
  bps: number;
  volumeThresholdUsdCents: number;
  custom: boolean;
}

export interface VolumeResult {
  /** Billable ADA volume in lovelace (integer string). */
  lovelace: bigint;
  /** Number of billable events counted. */
  eventCount: number;
  /** Asset units seen but not valued in USD (native grants); reported, not billed. */
  otherAssetUnits: string[];
  /** Events with no block time that could not be periodized. */
  undatedEvents: number;
}

function inPeriod(blockTime: string | null | undefined, startMs: number, endMs: number): boolean | null {
  if (!blockTime) return null;
  const at = Date.parse(blockTime);
  if (Number.isNaN(at)) return null;
  return at >= startMs && at < endMs;
}

/**
 * Sum the billable treasury outflows inside `period`. Only ADA (lovelace) is
 * valued; other assets are returned for visibility but not summed.
 */
export function computeBillableVolume(
  events: ChainEvent[],
  period: BillingPeriod,
): VolumeResult {
  const startMs = Date.parse(period.start);
  const endMs = Date.parse(period.end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    throw new Error("invalid_period");
  }

  // A funding tx that produced streams is counted through its stream events;
  // drop the matching receipt to avoid double counting the same outflow.
  const streamTxs = new Set(
    events.filter((e) => e.kind === "stream").map((e) => e.txHash),
  );

  let lovelace = 0n;
  let eventCount = 0;
  let undatedEvents = 0;
  const otherAssetUnits = new Set<string>();

  for (const event of events) {
    if (event.kind !== "stream" && event.kind !== "receipt") continue;
    if (event.kind === "receipt" && streamTxs.has(event.txHash)) continue;

    const raw = event.outflowAmount;
    if (raw === null || raw === undefined) continue;

    const periodized = inPeriod(event.blockTime, startMs, endMs);
    if (periodized === null) {
      undatedEvents += 1;
      continue;
    }
    if (!periodized) continue;

    if (event.assetUnit !== "lovelace") {
      otherAssetUnits.add(event.assetUnit);
      continue;
    }

    const value = BigInt(raw);
    if (value <= 0n) continue;
    lovelace += value;
    eventCount += 1;
  }

  return { lovelace, eventCount, otherAssetUnits: [...otherAssetUnits], undatedEvents };
}

/** Convert lovelace to USD cents at the given USD-per-ADA rate (snapshot). */
export function usdCentsFromLovelace(lovelace: bigint, usdPerAda: number): number {
  if (!Number.isFinite(usdPerAda) || usdPerAda <= 0) return 0;
  const ada = Number(lovelace) / 1_000_000;
  return Math.round(ada * usdPerAda * 100);
}

/** Commission in cents: `bps` over the volume above the threshold. */
export function commissionUsdCents(volumeUsdCents: number, plan: BillingPlan): number {
  if (plan.custom) return 0; // enterprise bills manually
  const excess = Math.max(0, volumeUsdCents - plan.volumeThresholdUsdCents);
  return Math.round((excess * plan.bps) / 10_000);
}

export interface UsageSnapshot {
  period: BillingPeriod;
  volumeLovelace: string;
  volumeUsdCents: number;
  commissionUsdCents: number;
  monthlyUsdCents: number;
  totalUsdCents: number;
  eventCount: number;
  twapUsdPerAda: number;
  rateSource: string;
  otherAssetUnits: string[];
  undatedEvents: number;
}

export interface BuildUsageArgs {
  events: ChainEvent[];
  period: BillingPeriod;
  plan: BillingPlan;
  /** USD per ADA from the period TWAP. */
  twapUsdPerAda: number;
  /** Provenance of the rate (e.g. "pyth", "coingecko"). */
  rateSource: string;
}

/**
 * Compute one immutable usage snapshot for a period. Custom (enterprise) plans
 * carry no formula price: their totals are zero here and billed manually.
 */
export function buildUsageSnapshot(args: BuildUsageArgs): UsageSnapshot {
  const volume = computeBillableVolume(args.events, args.period);
  const volumeUsdCents = usdCentsFromLovelace(volume.lovelace, args.twapUsdPerAda);
  const commission = commissionUsdCents(volumeUsdCents, args.plan);
  const monthly = args.plan.custom ? 0 : args.plan.monthlyUsdCents;
  return {
    period: args.period,
    volumeLovelace: volume.lovelace.toString(),
    volumeUsdCents,
    commissionUsdCents: commission,
    monthlyUsdCents: monthly,
    totalUsdCents: monthly + commission,
    eventCount: volume.eventCount,
    twapUsdPerAda: args.twapUsdPerAda,
    rateSource: args.rateSource,
    otherAssetUnits: volume.otherAssetUnits,
    undatedEvents: volume.undatedEvents,
  };
}

/** The UTC calendar-month period (co-terminus) that contains `at`. */
export function calendarMonthPeriod(at: Date | string = new Date()): BillingPeriod {
  const date = typeof at === "string" ? new Date(at) : at;
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * Prorated fixed fee for a partial first month, in cents. `fraction` is the
 * share of the period the tenant was active (0..1).
 */
export function prorateFixedUsdCents(monthlyUsdCents: number, fraction: number): number {
  const clamped = Math.min(1, Math.max(0, fraction));
  return Math.round(monthlyUsdCents * clamped);
}
