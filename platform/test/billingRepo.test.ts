import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assignSubscription,
  billingSummary,
  closePeriod,
  createPlan,
  currentSubscription,
  getPlanByCode,
  listInvoices,
  listPlans,
  recordPayment,
} from "../src/billingRepo.js";
import { upsertEvents } from "../src/cache.js";
import { createTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;
let tenantId: string;

const period = { start: "2026-12-01T00:00:00.000Z", end: "2027-01-01T00:00:00.000Z" };

const ownerKey = "a".repeat(56);

beforeAll(async () => {
  ctx = await setupTestDb();
  const tenant = await createTenant(ctx.db, {
    name: "billing-tenant",
    network: "preprod",
    ownerKeyHash: ownerKey,
    actor: "operator-1",
  });
  tenantId = tenant.id;
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("plans", () => {
  it("creates and lists a plan, rejecting duplicates", async () => {
    const plan = await createPlan(ctx.db, {
      code: "Starter",
      name: "Starter",
      monthlyUsdCents: 10_000,
      bps: 20,
      volumeThresholdUsdCents: 5_000_000,
      actor: "operator-1",
    });
    expect(plan.code).toBe("starter");
    expect(plan.custom).toBe(false);

    const all = await listPlans(ctx.db);
    expect(all.map((p) => p.code)).toContain("starter");
    expect((await getPlanByCode(ctx.db, "STARTER"))?.id).toBe(plan.id);

    await expect(
      createPlan(ctx.db, { code: "starter", name: "Again", actor: "operator-1" }),
    ).rejects.toThrow(/plan_exists/);
  });

  it("creates a custom (enterprise) plan", async () => {
    const plan = await createPlan(ctx.db, {
      code: "enterprise",
      name: "Enterprise",
      custom: true,
      actor: "operator-1",
    });
    expect(plan.custom).toBe(true);
  });
});

describe("subscriptions", () => {
  it("assigns the latest plan as the current subscription", async () => {
    const sub = await assignSubscription(ctx.db, {
      tenantId,
      planCode: "starter",
      actor: "operator-1",
    });
    expect(sub.planId).toBe((await getPlanByCode(ctx.db, "starter"))!.id);
    const current = await currentSubscription(ctx.db, tenantId);
    expect(current?.id).toBe(sub.id);
  });
});

describe("period close", () => {
  it("snapshots volume (deduping stream/receipt) and issues an invoice", async () => {
    await upsertEvents(ctx.db, tenantId, [
      { txHash: "tx1", outputIndex: 0, kind: "stream", amount: "120000000000", outflowAmount: "120000000000", assetUnit: "lovelace", blockTime: "2026-12-05T00:00:00.000Z", slot: 1 },
      { txHash: "tx1", outputIndex: 1, kind: "receipt", amount: "2000000", outflowAmount: "120000000000", assetUnit: "lovelace", blockTime: "2026-12-05T00:00:00.000Z", slot: 1 },
      { txHash: "tx2", outputIndex: 0, kind: "receipt", amount: "2000000", outflowAmount: "5000000000", assetUnit: "lovelace", blockTime: "2026-12-06T00:00:00.000Z", slot: 2 },
    ]);

    const first = await closePeriod(ctx.db, {
      tenantId,
      period,
      twapUsdPerAda: 0.5,
      rateSource: "pyth",
      actor: "operator-1",
    });
    expect(first.created).toBe(true);
    // 125,000 ADA at $0.5 = $62,500 -> 6,250,000 cents
    expect(first.usage?.volumeUsdCents).toBe(6_250_000);
    // $12,500 over the $50k threshold at 20 bps = $25 -> 2,500 cents
    expect(first.invoice.commissionUsdCents).toBe(2_500);
    // fixed $100 (10,000) + commission $25 (2,500)
    expect(first.invoice.subtotalUsdCents).toBe(12_500);
    expect(first.invoice.totalUsdCents).toBe(12_500);

    const second = await closePeriod(ctx.db, {
      tenantId,
      period,
      twapUsdPerAda: 0.5,
      rateSource: "pyth",
      actor: "operator-1",
    });
    expect(second.created).toBe(false);
    expect(second.invoice.id).toBe(first.invoice.id);
  });

  it("derives a per-invoice address and expected ADA when a mnemonic is set", async () => {
    const result = await closePeriod(ctx.db, {
      tenantId,
      period: { start: "2027-01-01T00:00:00.000Z", end: "2027-02-01T00:00:00.000Z" },
      twapUsdPerAda: 0.5,
      rateSource: "pyth",
      actor: "operator-1",
      billingMnemonic: "test walk nut penalty hip pave soap entry language right filter choice",
    });
    expect(result.invoice.paymentAddress).toMatch(/^addr_test1/);
    expect(result.invoice.expectedLovelace).toBe("200000000");
    expect(result.invoice.paymentIndex).not.toBeNull();
  });

  it("marks an invoice paid and records the payment", async () => {
    const [invoice] = await listInvoices(ctx.db, tenantId);
    const paid = await recordPayment(ctx.db, {
      invoiceId: invoice.id,
      txHash: "pay-tx",
      outputIndex: 0,
      amount: "125000000",
      assetUnit: "lovelace",
    });
    expect(paid.status).toBe("paid");
    expect(paid.txHash).toBe("pay-tx");

    const summary = await billingSummary(ctx.db, tenantId);
    expect(summary.plan?.code).toBe("starter");
    expect(summary.invoices[0].status).toBe("paid");
    expect(summary.usage.length).toBeGreaterThanOrEqual(1);
  });
});
