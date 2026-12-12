// Persistence for the billing model: plans, subscriptions, usage snapshots and
// invoices. Pure pricing lives in `billing.ts`; this module owns the DB.
// See docs/adr/0015.

import { randomUUID } from "node:crypto";

import { deriveBillingAddress } from "@fiscus/core";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";

import {
  buildUsageSnapshot,
  calendarMonthPeriod,
  type BillingPeriod,
  type BillingPlan,
} from "./billing.js";
import { listEvents } from "./cache.js";
import type { PlatformDb } from "./db/client.js";
import {
  invoicePayments,
  invoices,
  plans,
  subscriptions,
  tenants,
  usagePeriods,
  type InvoiceRow,
  type PlanRow,
  type SubscriptionRow,
  type UsagePeriodRow,
} from "./db/schema.js";
import { writeAudit } from "./repo.js";

export class BillingError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

function planForBilling(plan: PlanRow): BillingPlan {
  return {
    monthlyUsdCents: plan.monthlyUsdCents,
    bps: plan.bps,
    volumeThresholdUsdCents: plan.volumeThresholdUsdCents,
    custom: plan.custom,
  };
}

export interface CreatePlanInput {
  code: string;
  name: string;
  monthlyUsdCents?: number;
  bps?: number;
  volumeThresholdUsdCents?: number;
  custom?: boolean;
  actor: string;
}

export async function createPlan(db: PlatformDb, input: CreatePlanInput): Promise<PlanRow> {
  const code = input.code.trim().toLowerCase();
  if (!code) throw new BillingError("missing_plan_code");
  if (!input.name.trim()) throw new BillingError("missing_plan_name");
  const existing = await db.select().from(plans).where(eq(plans.code, code));
  if (existing[0]) throw new BillingError("plan_exists", 409);
  const [row] = await db
    .insert(plans)
    .values({
      id: randomUUID(),
      code,
      name: input.name.trim(),
      monthlyUsdCents: Math.max(0, input.monthlyUsdCents ?? 0),
      bps: Math.max(0, input.bps ?? 0),
      volumeThresholdUsdCents: Math.max(0, input.volumeThresholdUsdCents ?? 0),
      custom: input.custom ?? false,
      active: true,
      createdAt: new Date().toISOString(),
    })
    .returning();
  await writeAudit(db, { actor: input.actor, action: "plan.create", target: code });
  return row;
}

export function listPlans(db: PlatformDb): Promise<PlanRow[]> {
  return db.select().from(plans).orderBy(plans.code);
}

export async function getPlanByCode(db: PlatformDb, code: string): Promise<PlanRow | null> {
  const [row] = await db.select().from(plans).where(eq(plans.code, code.trim().toLowerCase()));
  return row ?? null;
}

export interface AssignSubscriptionInput {
  tenantId: string;
  planId?: string;
  planCode?: string;
  periodStart?: string;
  periodEnd?: string;
  actor: string;
}

export async function assignSubscription(
  db: PlatformDb,
  input: AssignSubscriptionInput,
): Promise<SubscriptionRow> {
  let plan: PlanRow | null = null;
  if (input.planId) {
    const [row] = await db.select().from(plans).where(eq(plans.id, input.planId));
    plan = row ?? null;
  } else if (input.planCode) {
    plan = await getPlanByCode(db, input.planCode);
  }
  if (!plan) throw new BillingError("plan_not_found", 404);
  if (!plan.active) throw new BillingError("plan_inactive", 409);

  const period: BillingPeriod =
    input.periodStart && input.periodEnd
      ? { start: input.periodStart, end: input.periodEnd }
      : calendarMonthPeriod();

  const [row] = await db
    .insert(subscriptions)
    .values({
      id: randomUUID(),
      tenantId: input.tenantId,
      planId: plan.id,
      status: "active",
      periodStart: period.start,
      periodEnd: period.end,
      createdAt: new Date().toISOString(),
    })
    .returning();
  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "subscription.assign",
    target: plan.code,
  });
  return row;
}

export async function currentSubscription(
  db: PlatformDb,
  tenantId: string,
): Promise<SubscriptionRow | null> {
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.tenantId, tenantId))
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);
  return row ?? null;
}

export interface ClosePeriodInput {
  tenantId: string;
  period?: BillingPeriod;
  twapUsdPerAda: number;
  rateSource: string;
  actor: string;
  /** BIP-39 words; when set, each invoice gets a derived receive address. */
  billingMnemonic?: string;
}

export interface ClosePeriodResult {
  usage: UsagePeriodRow | null;
  invoice: InvoiceRow;
  created: boolean;
}

/**
 * Close a billing period: snapshot the billable volume from the cache, compute
 * the hybrid total and issue one invoice. Idempotent per (tenant, periodStart).
 */
export async function closePeriod(
  db: PlatformDb,
  input: ClosePeriodInput,
): Promise<ClosePeriodResult> {
  const period = input.period ?? calendarMonthPeriod();
  if (!Number.isFinite(input.twapUsdPerAda) || input.twapUsdPerAda <= 0) {
    throw new BillingError("invalid_twap");
  }
  const subscription = await currentSubscription(db, input.tenantId);
  if (!subscription) throw new BillingError("no_subscription", 404);
  const [plan] = await db.select().from(plans).where(eq(plans.id, subscription.planId));
  if (!plan) throw new BillingError("plan_not_found", 404);

  const existingInvoice = (
    await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.tenantId, input.tenantId), eq(invoices.periodStart, period.start)))
  )[0];
  if (existingInvoice) {
    const existingUsage = (
      await db
        .select()
        .from(usagePeriods)
        .where(
          and(
            eq(usagePeriods.tenantId, input.tenantId),
            eq(usagePeriods.periodStart, period.start),
          ),
        )
    )[0];
    return { usage: existingUsage ?? null, invoice: existingInvoice, created: false };
  }

  const events = await listEvents(db, input.tenantId);
  const snapshot = buildUsageSnapshot({
    events,
    period,
    plan: planForBilling(plan),
    twapUsdPerAda: input.twapUsdPerAda,
    rateSource: input.rateSource,
  });

  const now = new Date();
  const nowIso = now.toISOString();
  await db
    .insert(usagePeriods)
    .values({
      id: randomUUID(),
      tenantId: input.tenantId,
      periodStart: period.start,
      periodEnd: period.end,
      volumeLovelace: snapshot.volumeLovelace,
      volumeUsdCents: snapshot.volumeUsdCents,
      commissionUsdCents: snapshot.commissionUsdCents,
      monthlyUsdCents: snapshot.monthlyUsdCents,
      totalUsdCents: snapshot.totalUsdCents,
      twapUsdPerAda: String(snapshot.twapUsdPerAda),
      rateSource: snapshot.rateSource,
      eventCount: snapshot.eventCount,
      otherAssetUnits:
        snapshot.otherAssetUnits.length > 0 ? JSON.stringify(snapshot.otherAssetUnits) : null,
      undatedEvents: snapshot.undatedEvents,
      snapshotAt: nowIso,
    })
    .onConflictDoNothing();

  const dueAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  // ADA equivalent at the period TWAP (used to verify on-chain payments).
  const expectedLovelace =
    snapshot.totalUsdCents > 0 && input.twapUsdPerAda > 0
      ? BigInt(
          Math.round((snapshot.totalUsdCents / 100 / input.twapUsdPerAda) * 1_000_000),
        ).toString()
      : null;

  let paymentAddress: string | null = null;
  let paymentIndex: number | null = null;
  if (input.billingMnemonic) {
    const words = input.billingMnemonic.trim().split(/\s+/);
    if (words.length >= 12) {
      const [tenant] = await db.select().from(tenants).where(eq(tenants.id, input.tenantId));
      const networkId = tenant?.network === "mainnet" ? 1 : 0;
      const seq = await db.execute(sql`select nextval('invoice_address_seq') as v`);
      const raw = (seq.rows[0] as { v: string | number } | undefined)?.v ?? 0;
      paymentIndex = Number(raw);
      try {
        paymentAddress = await deriveBillingAddress(words, networkId as 0 | 1, paymentIndex);
      } catch {
        paymentAddress = null;
      }
    }
  }

  const [invoice] = await db
    .insert(invoices)
    .values({
      id: randomUUID(),
      tenantId: input.tenantId,
      periodStart: period.start,
      periodEnd: period.end,
      subtotalUsdCents: snapshot.monthlyUsdCents + snapshot.commissionUsdCents,
      commissionUsdCents: snapshot.commissionUsdCents,
      totalUsdCents: snapshot.totalUsdCents,
      // Verification reads ADA at the derived address; stablecoin settlement is P6.
      asset: "ADA",
      status: plan.custom ? "manual" : "issued",
      dueAt,
      issuedAt: nowIso,
      paymentAddress,
      paymentIndex,
      expectedLovelace,
    })
    .returning();

  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "billing.close",
    target: period.start,
    meta: { invoiceId: invoice.id, totalUsdCents: invoice.totalUsdCents },
  });

  const usage = (
    await db
      .select()
      .from(usagePeriods)
      .where(
        and(
          eq(usagePeriods.tenantId, input.tenantId),
          eq(usagePeriods.periodStart, period.start),
        ),
      )
  )[0];

  return { usage: usage ?? null, invoice, created: true };
}

/**
 * Mark unpaid invoices past due as `overdue` and put their (active) tenants in
 * `dunning`. Idempotent; safe to run on a schedule or on demand.
 */
export async function runDunning(
  db: PlatformDb,
  nowIso: string = new Date().toISOString(),
): Promise<{ invoices: number; tenants: number }> {
  const due = await db
    .select()
    .from(invoices)
    .where(
      and(
        inArray(invoices.status, ["issued", "overdue"]),
        lt(invoices.dueAt, nowIso),
      ),
    );

  const tenantIds = new Set<string>();
  for (const invoice of due) {
    tenantIds.add(invoice.tenantId);
    if (invoice.status !== "overdue") {
      await db.update(invoices).set({ status: "overdue" }).where(eq(invoices.id, invoice.id));
    }
  }

  let tenantsFlagged = 0;
  for (const tenantId of tenantIds) {
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
    if (tenant && tenant.status === "active") {
      await db
        .update(tenants)
        .set({ status: "dunning", statusActor: "system", statusAt: nowIso })
        .where(eq(tenants.id, tenantId));
      await writeAudit(db, {
        tenantId,
        actor: "system",
        action: "tenant.dunning",
        target: null,
      });
      tenantsFlagged += 1;
    }
  }

  return { invoices: due.length, tenants: tenantsFlagged };
}

export function listInvoices(db: PlatformDb, tenantId: string): Promise<InvoiceRow[]> {
  return db
    .select()
    .from(invoices)
    .where(eq(invoices.tenantId, tenantId))
    .orderBy(desc(invoices.periodStart));
}

export interface RecordPaymentInput {
  invoiceId: string;
  txHash: string;
  outputIndex: number;
  amount: string;
  assetUnit: string;
}

/** Record an on-chain payment against an invoice and mark it paid. Idempotent. */
export async function recordPayment(
  db: PlatformDb,
  input: RecordPaymentInput,
): Promise<InvoiceRow> {
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, input.invoiceId));
  if (!invoice) throw new BillingError("invoice_not_found", 404);
  const nowIso = new Date().toISOString();
  await db
    .insert(invoicePayments)
    .values({
      id: randomUUID(),
      invoiceId: input.invoiceId,
      txHash: input.txHash,
      outputIndex: input.outputIndex,
      amount: input.amount,
      assetUnit: input.assetUnit,
      verifiedAt: nowIso,
    })
    .onConflictDoNothing();
  const [updated] = await db
    .update(invoices)
    .set({ status: "paid", paidAt: nowIso, txHash: input.txHash })
    .where(eq(invoices.id, input.invoiceId))
    .returning();

  await clearDunningIfSettled(db, invoice.tenantId, nowIso);
  return updated;
}

/** Leave dunning once the tenant has no overdue invoices left. */
async function clearDunningIfSettled(
  db: PlatformDb,
  tenantId: string,
  nowIso: string,
): Promise<void> {
  const overdue = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.tenantId, tenantId), eq(invoices.status, "overdue")));
  if (overdue.length > 0) return;
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant || tenant.status !== "dunning") return;
  await db
    .update(tenants)
    .set({ status: "active", statusActor: "system", statusAt: nowIso })
    .where(eq(tenants.id, tenantId));
  await writeAudit(db, { tenantId, actor: "system", action: "tenant.dunning_cleared", target: null });
}

export interface VerifyProvider {
  fetchAddressUTxOs(address: string): Promise<
    Array<{
      input: { txHash: string; outputIndex: number };
      output: { amount: Array<{ unit: string; quantity: string }> };
    }>
  >;
}

export interface VerifyResult {
  received: string;
  expected: string | null;
  paid: boolean;
}

/**
 * Read the invoice's derived address and record incoming UTxOs. Marks the
 * invoice paid once the received ADA covers the expected amount, and clears
 * dunning. Idempotent on (invoice, tx, output).
 */
export async function verifyInvoice(
  db: PlatformDb,
  provider: VerifyProvider,
  invoiceId: string,
): Promise<VerifyResult> {
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!invoice) throw new BillingError("invoice_not_found", 404);
  if (!invoice.paymentAddress) throw new BillingError("no_payment_address", 409);

  const utxos = await provider.fetchAddressUTxOs(invoice.paymentAddress);
  const nowIso = new Date().toISOString();
  let received = 0n;
  for (const utxo of utxos) {
    const lovelace = utxo.output.amount.find((asset) => asset.unit === "lovelace");
    const value = lovelace ? BigInt(lovelace.quantity) : 0n;
    received += value;
    await db
      .insert(invoicePayments)
      .values({
        id: randomUUID(),
        invoiceId,
        txHash: utxo.input.txHash,
        outputIndex: utxo.input.outputIndex,
        amount: value.toString(),
        assetUnit: "lovelace",
        verifiedAt: nowIso,
      })
      .onConflictDoNothing();
  }

  const expected = invoice.expectedLovelace ? BigInt(invoice.expectedLovelace) : null;
  const alreadyPaid = invoice.status === "paid";
  const paid = alreadyPaid || (expected !== null && received >= expected);
  if (paid && !alreadyPaid) {
    await db
      .update(invoices)
      .set({
        status: "paid",
        paidAt: nowIso,
        txHash: utxos[0]?.input.txHash ?? invoice.txHash,
      })
      .where(eq(invoices.id, invoiceId));
    await clearDunningIfSettled(db, invoice.tenantId, nowIso);
  }
  return { received: received.toString(), expected: expected?.toString() ?? null, paid };
}

export interface BillingSummary {
  subscription: SubscriptionRow | null;
  plan: PlanRow | null;
  usage: UsagePeriodRow[];
  invoices: InvoiceRow[];
}

export async function billingSummary(
  db: PlatformDb,
  tenantId: string,
): Promise<BillingSummary> {
  const subscription = await currentSubscription(db, tenantId);
  let plan: PlanRow | null = null;
  if (subscription) {
    const [row] = await db.select().from(plans).where(eq(plans.id, subscription.planId));
    plan = row ?? null;
  }
  const usage = await db
    .select()
    .from(usagePeriods)
    .where(eq(usagePeriods.tenantId, tenantId))
    .orderBy(desc(usagePeriods.periodStart));
  const invoiceRows = await listInvoices(db, tenantId);
  return { subscription, plan, usage, invoices: invoiceRows };
}
