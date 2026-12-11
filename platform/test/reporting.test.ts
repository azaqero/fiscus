import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { upsertEvents, listEvents } from "../src/cache.js";
import type { Queryable } from "../src/db/client.js";
import { SCHEMA_SQL } from "../src/db/schema.js";
import { toCsv } from "../src/export.js";
import { buildReport, canAccessReport } from "../src/reports.js";

const url =
  process.env.PLATFORM_TEST_DB_URL ?? "postgres://fiscus:fiscus@localhost:5432/fiscus";
const schemaName = `test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
const client = new pg.Client({ connectionString: url });
const db = client as unknown as Queryable;

beforeAll(async () => {
  await client.connect();
  await client.query(`CREATE SCHEMA ${schemaName}`);
  await client.query(`SET search_path TO ${schemaName}`);
  await client.query(SCHEMA_SQL);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
  await client.end();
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
    await upsertEvents(db, "t1", [event]);
    await upsertEvents(db, "t1", [{ ...event, amount: "250" }]);
    const { rows } = await client.query(
      "SELECT amount FROM chain_events WHERE tenant_id = 't1'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe("250");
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

  it("filters payroll category", () => {
    const report = buildReport("payroll", events, { slot: 1, syncedAt: "x" });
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
