import { describe, expect, it } from "vitest";
import { deserializeDatum, serializeData } from "@meshsdk/core";
import { spendingPeriodStateToData, walletDatumToData } from "@contracts-library/meshjs";
import { decodeWalletDatum, nextSpendDatum, periodEnd } from "./spendState.js";

const PERIOD_SPENDER = "11".repeat(28);
const ALLOWLIST_SPENDER = "22".repeat(28);

function datumWith(period: number, accSpend: number) {
  return walletDatumToData({
    spenders: [
      {
        scriptHash: PERIOD_SPENDER,
        data: spendingPeriodStateToData({ period, accSpend }),
      },
      { scriptHash: ALLOWLIST_SPENDER, data: { alternative: 0, fields: [] } },
    ],
    depositors: [],
  });
}

function roundTrip(period: number, accSpend: number) {
  return deserializeDatum(serializeData(datumWith(period, accSpend)));
}

describe("spendState", () => {
  it("computes fixed period buckets", () => {
    expect(periodEnd(1_500, 1_000)).toBe(2_000);
    expect(periodEnd(2_000, 1_000)).toBe(3_000);
    expect(periodEnd(0, 1_000)).toBe(1_000);
  });

  it("decodes the wallet datum and keeps every entry", () => {
    const decoded = decodeWalletDatum(roundTrip(2_000, 10));
    expect(decoded.spenders.map((s) => s.scriptHash)).toEqual([
      PERIOD_SPENDER,
      ALLOWLIST_SPENDER,
    ]);
  });

  it("accumulates within the same period", () => {
    const next = nextSpendDatum({
      currentDatum: roundTrip(2_000, 10),
      periodLimitScriptHash: PERIOD_SPENDER,
      spendLovelace: 5n,
      validFrom: 1_500,
      intervalMs: 1_000,
    });
    const entry = next.spenders.find((s) => s.scriptHash === PERIOD_SPENDER);
    expect(entry?.data).toEqual(spendingPeriodStateToData({ period: 2_000, accSpend: 15 }));
    // The allowlist entry is preserved untouched.
    expect(next.spenders.map((s) => s.scriptHash)).toContain(ALLOWLIST_SPENDER);
  });

  it("rolls over in a later period", () => {
    const next = nextSpendDatum({
      currentDatum: roundTrip(2_000, 10),
      periodLimitScriptHash: PERIOD_SPENDER,
      spendLovelace: 5n,
      validFrom: 2_500,
      intervalMs: 1_000,
    });
    const entry = next.spenders.find((s) => s.scriptHash === PERIOD_SPENDER);
    expect(entry?.data).toEqual(spendingPeriodStateToData({ period: 3_000, accSpend: 5 }));
  });

  it("refuses a datum without the period-cap entry", () => {
    expect(() =>
      nextSpendDatum({
        currentDatum: roundTrip(2_000, 10),
        periodLimitScriptHash: "33".repeat(28),
        spendLovelace: 5n,
        validFrom: 1_500,
        intervalMs: 1_000,
      }),
    ).toThrow(/period-cap/);
  });
});
