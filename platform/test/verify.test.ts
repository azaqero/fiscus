import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyInvoice, type VerifyProvider } from "../src/billingRepo.js";
import { invoices, tenants } from "../src/db/schema.js";
import { createTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;
let tenantId: string;

function providerWith(lovelace: string): VerifyProvider {
  return {
    fetchAddressUTxOs: async () => [
      {
        input: { txHash: "pay-tx", outputIndex: 0 },
        output: { amount: [{ unit: "lovelace", quantity: lovelace }] },
      },
    ],
  };
}

async function newInvoice(
  expectedLovelace: string,
  periodStart = "2026-11-01T00:00:00.000Z",
): Promise<string> {
  const id = randomUUID();
  await ctx.db.insert(invoices).values({
    id,
    tenantId,
    periodStart,
    periodEnd: "2026-12-01T00:00:00.000Z",
    subtotalUsdCents: 10_000,
    commissionUsdCents: 0,
    totalUsdCents: 10_000,
    asset: "USDM",
    status: "overdue",
    dueAt: "2026-12-05T00:00:00.000Z",
    issuedAt: "2026-11-28T00:00:00.000Z",
    paymentAddress: "addr_test_billing",
    expectedLovelace,
  });
  return id;
}

beforeAll(async () => {
  ctx = await setupTestDb();
  const tenant = await createTenant(ctx.db, {
    name: "verify-tenant",
    network: "preprod",
    ownerKeyHash: "c".repeat(56),
    actor: "operator-1",
  });
  tenantId = tenant.id;
  await ctx.db
    .update(tenants)
    .set({ status: "dunning" })
    .where(eq(tenants.id, tenantId));
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("on-chain invoice verification", () => {
  it("marks the invoice paid and clears dunning when funds cover the amount", async () => {
    const invoiceId = await newInvoice("5000000"); // 5 ADA expected
    const result = await verifyInvoice(ctx.db, providerWith("6000000"), invoiceId);
    expect(result.paid).toBe(true);
    expect(result.received).toBe("6000000");

    const [invoice] = await ctx.db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(invoice.status).toBe("paid");

    const [tenant] = await ctx.db.select().from(tenants).where(eq(tenants.id, tenantId));
    expect(tenant.status).toBe("active");
  });

  it("does not mark an underpaid invoice as paid", async () => {
    const invoiceId = await newInvoice("5000000", "2026-10-01T00:00:00.000Z");
    const result = await verifyInvoice(ctx.db, providerWith("1000000"), invoiceId);
    expect(result.paid).toBe(false);
    const [invoice] = await ctx.db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(invoice.status).toBe("overdue");
  });
});
