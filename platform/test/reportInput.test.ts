import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { upsertEvents, type ChainSource } from "../src/cache.js";
import { reportInput } from "../src/reportInput.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;

const event = {
  txHash: "a".repeat(64),
  outputIndex: 0,
  kind: "stream",
  address: null,
  category: "payroll",
  amount: "1000000",
  assetUnit: "lovelace",
  slot: 7,
  blockTime: null,
};

beforeAll(async () => {
  ctx = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("reportInput", () => {
  it("fills an empty cache from the chain", async () => {
    const fetchEvents = vi.fn().mockResolvedValue([event]);
    const source: ChainSource = { fetchEvents };

    const result = await reportInput(ctx.db, "t-fill", source);

    expect(fetchEvents).toHaveBeenCalledWith("t-fill");
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ txHash: event.txHash, amount: "1000000" });
    expect(result.asOf.slot).toBe(7);
  });

  it("does not hit the chain when the cache is warm", async () => {
    await upsertEvents(ctx.db, "t-warm", [event]);
    const fetchEvents = vi.fn();
    const source: ChainSource = { fetchEvents };

    const result = await reportInput(ctx.db, "t-warm", source);

    expect(fetchEvents).not.toHaveBeenCalled();
    expect(result.events).toHaveLength(1);
  });

  it("keeps the cached view when the chain fails", async () => {
    const source: ChainSource = {
      fetchEvents: vi.fn().mockRejectedValue(new Error("chain down")),
    };

    await expect(reportInput(ctx.db, "t-fail", source)).resolves.toMatchObject({ events: [] });
  });

  it("reads the cache without a chain source", async () => {
    await expect(reportInput(ctx.db, "t-none", null)).resolves.toMatchObject({ events: [] });
  });

  it("is scoped to the tenant", async () => {
    await upsertEvents(ctx.db, "t-a", [event]);
    await upsertEvents(ctx.db, "t-b", [{ ...event, txHash: "b".repeat(64) }]);

    const a = await reportInput(ctx.db, "t-a", null);
    const b = await reportInput(ctx.db, "t-b", null);

    expect(a.events.map((row) => row.txHash)).toEqual([event.txHash]);
    expect(b.events.map((row) => row.txHash)).toEqual(["b".repeat(64)]);
  });
});
