import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { listEvents, upsertEvents } from "../src/cache.js";
import { toCsv } from "../src/export.js";
import { buildReport, canAccessReport } from "../src/reports.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;

beforeAll(async () => {
  ctx = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

const event = {
  txHash: "tx1",
  outputIndex: 0,
  kind: "receipt",
  address: "addr",
  category: "payroll",
  amount: "100",
  assetUnit: "lovelace",
  slot: 10,
};

describe("chain cache", () => {
  it("upserts idempotently by (tenant, tx, output)", async () => {
    await upsertEvents(ctx.db, "t1", [event]);
    await upsertEvents(ctx.db, "t1", [{ ...event, amount: "250" }]);
    const events = await listEvents(ctx.db, "t1");
    expect(events).toHaveLength(1);
    expect(events[0].amount).toBe("250");
  });
});

describe("reports", () => {
  const events = [
    { ...event, txHash: "a", amount: "100", category: "payroll" },
    { ...event, txHash: "b", amount: "250", category: "grant" },
  ];

  it("totals per asset unit", () => {
    const report = buildReport("audit", events, { slot: 1, syncedAt: "x" });
    expect(report.rows).toHaveLength(2);
    expect(report.totals.lovelace).toBe("350");
  });

  it("filters payroll streams by category", () => {
    const stream = { ...event, txHash: "s1", kind: "stream", amount: "100", category: "payroll" };
    const report = buildReport("payroll", [stream], { slot: 1, syncedAt: "x" });
    expect(report.rows).toHaveLength(1);
    expect(report.totals.lovelace).toBe("100");
  });

  it("scopes report access by role", () => {
    expect(canAccessReport(["treasurer"], "cashflow")).toBe(true);
    expect(canAccessReport(["auditor"], "cashflow")).toBe(false);
    expect(canAccessReport(["owner"], "cashflow")).toBe(true);
  });

  it("renders CSV with rows and totals", () => {
    const csv = toCsv(buildReport("audit", events, { slot: 1, syncedAt: "x" }));
    expect(csv).toContain("txHash,outputIndex,kind");
    expect(csv).toContain("# total lovelace: 350");
  });
});
