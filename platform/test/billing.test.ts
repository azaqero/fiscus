import { describe, expect, it } from "vitest";

import type { ChainEvent } from "../src/cache.js";
import {
  buildUsageSnapshot,
  calendarMonthPeriod,
  commissionUsdCents,
  computeBillableVolume,
  prorateFixedUsdCents,
  usdCentsFromLovelace,
  type BillingPlan,
} from "../src/billing.js";

const period = {
  start: "2026-12-01T00:00:00.000Z",
  end: "2027-01-01T00:00:00.000Z",
};

function event(partial: Partial<ChainEvent> & Pick<ChainEvent, "txHash">): ChainEvent {
  return {
    outputIndex: 0,
    kind: "stream",
    address: "addr",
    category: "payroll",
    amount: "0",
    outflowAmount: "0",
    assetUnit: "lovelace",
    slot: 1,
    blockTime: "2026-12-05T00:00:00.000Z",
    ...partial,
  };
}

const standard: BillingPlan = {
  monthlyUsdCents: 10_000, // $100
  bps: 20, // 0.20%
  volumeThresholdUsdCents: 5_000_000, // $50k
  custom: false,
};

describe("billable volume", () => {
  it("counts a stream funding and drops its matching receipt (no double count)", () => {
    const events = [
      event({ txHash: "tx1", kind: "stream", outflowAmount: "100000000" }),
      event({ txHash: "tx1", kind: "receipt", outflowAmount: "100000000" }),
    ];
    const volume = computeBillableVolume(events, period);
    expect(volume.lovelace).toBe(100_000_000n);
    expect(volume.eventCount).toBe(1);
  });

  it("counts a direct payout receipt that has no stream", () => {
    const events = [event({ txHash: "pay", kind: "receipt", outflowAmount: "5000000" })];
    const volume = computeBillableVolume(events, period);
    expect(volume.lovelace).toBe(5_000_000n);
    expect(volume.eventCount).toBe(1);
  });

  it("ignores claims/cancels (outflow 0) and null outflow", () => {
    const events = [
      event({ txHash: "claim", kind: "receipt", outflowAmount: "0" }),
      event({ txHash: "unknown", kind: "receipt", outflowAmount: null }),
    ];
    const volume = computeBillableVolume(events, period);
    expect(volume.lovelace).toBe(0n);
    expect(volume.eventCount).toBe(0);
  });

  it("excludes events outside the period and reports undated ones", () => {
    const events = [
      event({ txHash: "in", outflowAmount: "1000000" }),
      event({ txHash: "before", outflowAmount: "9000000", blockTime: "2026-11-30T23:59:00.000Z" }),
      event({ txHash: "undated", outflowAmount: "7000000", blockTime: null }),
    ];
    const volume = computeBillableVolume(events, period);
    expect(volume.lovelace).toBe(1_000_000n);
    expect(volume.eventCount).toBe(1);
    expect(volume.undatedEvents).toBe(1);
  });

  it("flags native assets instead of summing them as ADA", () => {
    const events = [
      event({ txHash: "grant", outflowAmount: "100", assetUnit: "abcToken" }),
    ];
    const volume = computeBillableVolume(events, period);
    expect(volume.lovelace).toBe(0n);
    expect(volume.otherAssetUnits).toEqual(["abcToken"]);
  });
});

describe("pricing", () => {
  it("converts lovelace to USD cents at a rate", () => {
    // 1,000 ADA at $0.45 = $450.00 = 45000 cents
    expect(usdCentsFromLovelace(1_000_000_000n, 0.45)).toBe(45_000);
  });

  it("charges bps only above the threshold", () => {
    expect(commissionUsdCents(4_000_000, standard)).toBe(0); // below $50k
    // $60k volume -> $10k excess -> 0.2% = $20 = 2000 cents
    expect(commissionUsdCents(6_000_000, standard)).toBe(2_000);
  });

  it("custom (enterprise) plans have no formula commission", () => {
    expect(commissionUsdCents(6_000_000, { ...standard, custom: true })).toBe(0);
  });

  it("builds a snapshot with fixed + commission totals", () => {
    const events = [event({ txHash: "tx1", outflowAmount: "120000000000" })]; // 120k ADA
    const snapshot = buildUsageSnapshot({
      events,
      period,
      plan: standard,
      twapUsdPerAda: 0.5, // 120k ADA = $60k
      rateSource: "pyth",
    });
    expect(snapshot.volumeUsdCents).toBe(6_000_000);
    expect(snapshot.commissionUsdCents).toBe(2_000);
    expect(snapshot.monthlyUsdCents).toBe(10_000);
    expect(snapshot.totalUsdCents).toBe(12_000);
    expect(snapshot.rateSource).toBe("pyth");
  });
});

describe("periods", () => {
  it("computes the UTC calendar month", () => {
    const p = calendarMonthPeriod("2026-12-14T10:00:00.000Z");
    expect(p.start).toBe("2026-12-01T00:00:00.000Z");
    expect(p.end).toBe("2027-01-01T00:00:00.000Z");
  });

  it("prorates a partial first month", () => {
    expect(prorateFixedUsdCents(10_000, 0.5)).toBe(5_000);
    expect(prorateFixedUsdCents(10_000, 2)).toBe(10_000);
    expect(prorateFixedUsdCents(10_000, -1)).toBe(0);
  });
});
