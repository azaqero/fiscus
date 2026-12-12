import { describe, expect, it } from "vitest";

import { average, dailyCloses, resolveTwap, twapFromCoinGecko } from "../src/twap.js";

const period = {
  start: "2026-12-01T00:00:00.000Z",
  end: "2026-12-03T00:00:00.000Z",
};

const coingeckoPayload = {
  prices: [
    [1_700_000_000_000, 0.4],
    [1_700_003_600_000, 0.42],
    [1_700_086_400_000, 0.5],
  ],
};

function fakeFetch(handler: (url: string) => { ok: boolean; json: () => Promise<unknown> }) {
  return (async (url: string) => handler(String(url))) as unknown as typeof fetch;
}

describe("twap math", () => {
  it("keeps the last price per UTC day", () => {
    expect(dailyCloses([[1_700_000_000_000, 0.4], [1_700_003_600_000, 0.42]])).toEqual([0.42]);
  });

  it("averages daily closes", () => {
    expect(average([0.4, 0.6])).toBeCloseTo(0.5);
  });

  it("computes a TWAP from a CoinGecko payload", () => {
    const result = twapFromCoinGecko(coingeckoPayload);
    expect(result.dailyCloses).toBe(2);
    expect(result.usdPerAda).toBeCloseTo(0.46);
  });
});

describe("twap resolution", () => {
  it("falls back to CoinGecko when Pyth is not configured", async () => {
    const result = await resolveTwap(period, {
      env: {},
      fetcher: fakeFetch(() => ({ ok: true, json: async () => coingeckoPayload })),
    });
    expect(result.source).toBe("coingecko");
    expect(result.usdPerAda).toBeCloseTo(0.46);
  });

  it("falls back to CoinGecko when Pyth fails", async () => {
    const result = await resolveTwap(period, {
      env: { PYTH_API_KEY: "k", PYTH_ADA_USD_FEED_ID: "16" },
      fetcher: fakeFetch((url) =>
        url.includes("pyth")
          ? { ok: false, json: async () => ({}) }
          : { ok: true, json: async () => coingeckoPayload },
      ),
    });
    expect(result.source).toBe("coingecko");
  });

  it("throws twap_unavailable when no source yields a price", async () => {
    await expect(
      resolveTwap(period, {
        env: {},
        fetcher: fakeFetch(() => ({ ok: false, json: async () => ({}) })),
      }),
    ).rejects.toThrow(/twap_unavailable/);
  });
});
