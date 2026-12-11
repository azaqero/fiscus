import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import { auditLog, operators, roleAssignments, tenants } from "./db/schema.js";

export interface OperatorRecord {
  id: string;
  walletKeyHash: string;
  role: string;
  active: boolean;
}

export interface RoleRow {
  tenantId: string;
  role: string;
}

export async function findOperator(
  db: PlatformDb,
  keyHash: string,
): Promise<OperatorRecord | null> {
  const rows = await db
    .select({
      id: operators.id,
      walletKeyHash: operators.walletKeyHash,
      role: operators.role,
      active: operators.active,
    })
    .from(operators)
    .where(eq(operators.walletKeyHash, keyHash))
    .limit(1);
  return rows[0] ?? null;
}

export async function rolesForKey(db: PlatformDb, keyHash: string): Promise<RoleRow[]> {
  return db
    .select({ tenantId: roleAssignments.tenantId, role: roleAssignments.role })
    .from(roleAssignments)
    .where(eq(roleAssignments.subjectKeyHash, keyHash));
}

export interface TenantMembership {
  id: string;
  name: string;
  roles: string[];
}

/** Every tenant a key belongs to, with that key's roles per tenant. */
export async function tenantMembershipsForKey(
  db: PlatformDb,
  keyHash: string,
): Promise<TenantMembership[]> {
  const rows = await db
    .select({
      id: tenants.id,
      name: tenants.name,
      role: roleAssignments.role,
    })
    .from(roleAssignments)
    .innerJoin(tenants, eq(roleAssignments.tenantId, tenants.id))
    .where(eq(roleAssignments.subjectKeyHash, keyHash));
  const byTenant = new Map<string, TenantMembership>();
  for (const row of rows) {
    const entry = byTenant.get(row.id) ?? { id: row.id, name: row.name, roles: [] };
    entry.roles.push(row.role);
    byTenant.set(row.id, entry);
  }
  return [...byTenant.values()];
}

export interface AuditEntry {
  tenantId?: string | null;
  actor: string;
  action: string;
  target?: string | null;
  meta?: unknown;
}

export async function writeAudit(db: PlatformDb, entry: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    id: randomUUID(),
    tenantId: entry.tenantId ?? null,
    actor: entry.actor,
    action: entry.action,
    target: entry.target ?? null,
    metaJson: entry.meta == null ? null : JSON.stringify(entry.meta),
    at: new Date().toISOString(),
  });
}
