import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import { auditLog, operators, roleAssignments } from "./db/schema.js";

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
