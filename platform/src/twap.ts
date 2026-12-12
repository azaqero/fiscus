// Period TWAP in USD per ADA for billing valuation.
//
// Primary: Pyth Pro (when PYTH_API_KEY + PYTH_ADA_USD_FEED_ID are configured).
// Fallback: CoinGecko public market-chart range (no key). Both reduce the price
// series to one close per UTC day and average them. The caller can still pass a
// manual rate to override.

import type { BillingPeriod } from "./billing.js";

export type TwapSource = "pyth" | "coingecko";

export interface TwapResult {
  usdPerAda: number;
  source: TwapSource;
  dailyCloses: number;
}

export interface TwapDeps {
  fetcher?: typeof fetch;
  env?: Record<string, string | undefined>;
}

/** Last price per UTC day from an ascending [ms, price] series. */
export function dailyCloses(points: Array<[number, number]>): number[] {
  const byDay = new Map<string, number>();
  for (const [ms, price] of points) {
    if (!Number.isFinite(ms) || !Number.isFinite(price) || price <= 0) continue;
    byDay.set(new Date(ms).toISOString().slice(0, 10), price);
  }
  return [...byDay.values()];
}

export function average(values: number[]): number {
  if (values.length === 0) throw new Error("no_prices");
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** TWAP from a CoinGecko `market_chart/range` payload. */
export function twapFromCoinGecko(payload: unknown): { usdPerAda: number; dailyCloses: number } {
  const prices = (payload as { prices?: unknown })?.prices;
  if (!Array.isArray(prices)) throw new Error("bad_payload");
  const points: Array<[number, number]> = [];
  for (const entry of prices) {
    if (Array.isArray(entry) && entry.length >= 2) {
      points.push([Number(entry[0]), Number(entry[1])]);
    }
  }
  const closes = dailyCloses(points);
  return { usdPerAda: average(closes), dailyCloses: closes.length };
}

function parsePythPrice(payload: unknown): number {
  const candidates = [
    payload as { price?: number; exponent?: number },
    (payload as { parsed?: Array<{ price?: number; exponent?: number }> })?.parsed?.[0],
    (payload as { price?: { price?: number; expo?: number } })?.price
      ? {
          price: (payload as { price: { price?: number } }).price.price,
          exponent: (payload as { price: { expo?: number } }).price.expo,
        }
      : undefined,
  ];
  for (const candidate of candidates) {
    if (candidate && typeof candidate.price === "number" && Number.isFinite(candidate.price)) {
      const exponent = typeof candidate.exponent === "number" ? candidate.exponent : 0;
      const value = candidate.price * 10 ** exponent;
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  throw new Error("pyth_bad_payload");
}

async function fetchPyth(
  period: BillingPeriod,
  env: Record<string, string | undefined>,
  fetcher: typeof fetch,
): Promise<TwapResult> {
  const base = (env.PYTH_BASE_URL ?? "https://pyth.dourolabs.app").replace(/\/$/, "");
  const feed = env.PYTH_ADA_USD_FEED_ID!;
  const key = env.PYTH_API_KEY!;
  const start = Date.parse(period.start);
  const end = Date.parse(period.end);
  const closes: number[] = [];
  for (let t = start; t < end; t += 24 * 60 * 60 * 1000) {
    const url = `${base}/v1/fixed_rate@200ms/price?ids=${encodeURIComponent(feed)}&timestamp=${t}`;
    const res = await fetcher(url, {
      headers: { Authorization: `Bearer ${key}`, accept: "application/json" },
    });
    if (!res.ok) throw new Error(`pyth_${res.status}`);
    closes.push(parsePythPrice(await res.json()));
  }
  return { usdPerAda: average(closes), source: "pyth", dailyCloses: closes.length };
}

async function fetchCoinGecko(period: BillingPeriod, fetcher: typeof fetch): Promise<TwapResult> {
  const from = Math.floor(Date.parse(period.start) / 1000);
  const to = Math.floor(Date.parse(period.end) / 1000);
  const url =
    "https://api.coingecko.com/api/v3/coins/cardano/market_chart/range" +
    `?vs_currency=usd&from=${from}&to=${to}`;
  const res = await fetcher(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`coingecko_${res.status}`);
  const parsed = twapFromCoinGecko(await res.json());
  return { usdPerAda: parsed.usdPerAda, source: "coingecko", dailyCloses: parsed.dailyCloses };
}

/**
 * Resolve the period TWAP: Pyth Pro when configured (best-effort), else
 * CoinGecko. Throws `twap_unavailable` when neither yields a price.
 */
export async function resolveTwap(period: BillingPeriod, deps: TwapDeps = {}): Promise<TwapResult> {
  const fetcher = deps.fetcher ?? fetch;
  const env = deps.env ?? process.env;
  if (env.PYTH_API_KEY && env.PYTH_ADA_USD_FEED_ID) {
    try {
      return await fetchPyth(period, env, fetcher);
    } catch {
      // fall through to CoinGecko
    }
  }
  try {
    return await fetchCoinGecko(period, fetcher);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown";
    throw new Error(`twap_unavailable: ${reason}`);
  }
}
