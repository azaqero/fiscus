import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { assignSubscription, createPlan, recordPayment, runDunning } from "../src/billingRepo.js";
import { invoices, tenants } from "../src/db/schema.js";
import { createTenant, unsuspendTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;
let tenantId: string;
let invoiceId: string;

beforeAll(async () => {
  ctx = await setupTestDb();
  const tenant = await createTenant(ctx.db, {
    name: "dunning-tenant",
    network: "preprod",
    ownerKeyHash: "b".repeat(56),
    actor: "operator-1",
  });
  tenantId = tenant.id;
  await createPlan(ctx.db, {
    code: "starter",
    name: "Starter",
    monthlyUsdCents: 10_000,
    bps: 20,
    volumeThresholdUsdCents: 5_000_000,
    actor: "operator-1",
  });
  await assignSubscription(ctx.db, { tenantId, planCode: "starter", actor: "operator-1" });

  invoiceId = randomUUID();
  await ctx.db.insert(invoices).values({
    id: invoiceId,
    tenantId,
    periodStart: "2026-11-01T00:00:00.000Z",
    periodEnd: "2026-12-01T00:00:00.000Z",
    subtotalUsdCents: 10_000,
    commissionUsdCents: 0,
    totalUsdCents: 10_000,
    asset: "USDM",
    status: "issued",
    dueAt: "2026-12-05T00:00:00.000Z",
    issuedAt: "2026-11-28T00:00:00.000Z",
  });
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("dunning", () => {
  it("marks past-due invoices overdue and flags the tenant", async () => {
    const result = await runDunning(ctx.db, "2027-01-01T00:00:00.000Z");
    expect(result.invoices).toBeGreaterThanOrEqual(1);
    expect(result.tenants).toBe(1);

    const [invoice] = await ctx.db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(invoice.status).toBe("overdue");

    const [tenant] = await ctx.db.select().from(tenants).where(eq(tenants.id, tenantId));
    expect(tenant.status).toBe("dunning");

    // Dunning is not released by "unsuspend"; only payment (or an explicit
    // waiver) clears it.
    await expect(
      unsuspendTenant(ctx.db, { id: tenantId, actor: "operator-1" }),
    ).rejects.toThrow(/tenant_not_suspended/);
  });

  it("clears dunning when the overdue invoice is paid", async () => {
    await recordPayment(ctx.db, {
      invoiceId,
      txHash: "pay-tx",
      outputIndex: 0,
      amount: "10000000",
      assetUnit: "USDM",
    });
    const [tenant] = await ctx.db.select().from(tenants).where(eq(tenants.id, tenantId));
    expect(tenant.status).toBe("active");
  });
});
