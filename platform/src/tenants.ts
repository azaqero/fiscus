import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import { roleAssignments, tenants, type TenantRow } from "./db/schema.js";
import { writeAudit } from "./repo.js";

export class TenantError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export interface CreateTenantInput {
  name: string;
  network: string;
  ownerKeyHash: string;
  deploymentPath?: string | null;
  actor: string;
}

export async function createTenant(
  db: PlatformDb,
  input: CreateTenantInput,
): Promise<TenantRow> {
  const existing = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.name, input.name))
    .limit(1);
  if (existing[0]) throw new TenantError("tenant_exists", 409);

  const id = randomUUID();
  const now = new Date().toISOString();
  let tenant: TenantRow;
  try {
    const [row] = await db
      .insert(tenants)
      .values({
        id,
        name: input.name,
        network: input.network,
        ownerKeyHash: input.ownerKeyHash,
        status: "active",
        deploymentPath: input.deploymentPath ?? null,
        createdAt: now,
      })
      .returning();
    tenant = row;
  } catch (error) {
    if (isUniqueViolation(error)) throw new TenantError("tenant_exists", 409);
    throw error;
  }

  await db.insert(roleAssignments).values({
    id: randomUUID(),
    tenantId: id,
    subjectKeyHash: input.ownerKeyHash,
    role: "owner",
    grantedBy: input.actor,
    grantedAt: now,
  });
  await writeAudit(db, { tenantId: id, actor: input.actor, action: "tenant.create", target: input.name });

  return tenant;
}

export async function getTenant(db: PlatformDb, id: string): Promise<TenantRow | null> {
  const [row] = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  return row ?? null;
}

export async function listTenants(db: PlatformDb): Promise<TenantRow[]> {
  return db.select().from(tenants).orderBy(tenants.createdAt);
}

export async function updateTenantName(
  db: PlatformDb,
  input: { id: string; name: string; actor: string },
): Promise<TenantRow> {
  try {
    const [row] = await db
      .update(tenants)
      .set({ name: input.name })
      .where(eq(tenants.id, input.id))
      .returning();
    if (!row) throw new TenantError("not_found", 404);
    await writeAudit(db, { tenantId: input.id, actor: input.actor, action: "tenant.update", target: input.name });
    return row;
  } catch (error) {
    if (error instanceof TenantError) throw error;
    if (isUniqueViolation(error)) throw new TenantError("tenant_exists", 409);
    throw error;
  }
}

async function setStatus(
  db: PlatformDb,
  input: { id: string; status: string; actor: string; action: string },
): Promise<TenantRow> {
  const now = new Date().toISOString();
  const [row] = await db
    .update(tenants)
    .set({ status: input.status, statusActor: input.actor, statusAt: now })
    .where(eq(tenants.id, input.id))
    .returning();
  if (!row) throw new TenantError("not_found", 404);
  await writeAudit(db, { tenantId: input.id, actor: input.actor, action: input.action });
  return row;
}

/** Off-chain suspension only; on-chain state is untouched. */
export async function suspendTenant(
  db: PlatformDb,
  input: { id: string; actor: string },
): Promise<TenantRow> {
  return setStatus(db, { ...input, status: "suspended", action: "tenant.suspend" });
}

/**
 * Reactivate a suspended tenant. Only `suspended` may be unsuspended: `dunning`
 * is billing-driven and clears on payment (or an explicit, audited waiver), so
 * an operator must not silently release it here.
 */
export async function unsuspendTenant(
  db: PlatformDb,
  input: { id: string; actor: string },
): Promise<TenantRow> {
  const tenant = await getTenant(db, input.id);
  if (!tenant) throw new TenantError("not_found", 404);
  if (tenant.status === "archived") throw new TenantError("tenant_archived", 409);
  if (tenant.status !== "suspended") throw new TenantError("tenant_not_suspended", 409);
  return setStatus(db, { ...input, status: "active", action: "tenant.unsuspend" });
}

/** Archive is allowed only after the treasury is closed on-chain. */
export async function archiveTenant(
  db: PlatformDb,
  input: { id: string; actor: string },
): Promise<TenantRow> {
  const tenant = await getTenant(db, input.id);
  if (!tenant) throw new TenantError("not_found", 404);
  if (!tenant.closedOnChainAt) throw new TenantError("not_closed_on_chain", 409);
  return setStatus(db, { ...input, status: "archived", action: "tenant.archive" });
}

/** Record that the treasury was closed on-chain (enables archive). */
export async function markClosedOnChain(
  db: PlatformDb,
  input: { id: string; actor: string },
): Promise<void> {
  const [row] = await db
    .update(tenants)
    .set({ closedOnChainAt: new Date().toISOString() })
    .where(eq(tenants.id, input.id))
    .returning({ id: tenants.id });
  if (!row) throw new TenantError("not_found", 404);
  await writeAudit(db, { tenantId: input.id, actor: input.actor, action: "tenant.close" });
}
