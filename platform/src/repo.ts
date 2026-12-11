import { randomUUID } from "node:crypto";

import type { Queryable } from "./db/client.js";

export interface OperatorRecord {
  id: string;
  wallet_key_hash: string;
  role: string;
  active: boolean;
}

export interface RoleRow {
  tenant_id: string;
  role: string;
}

export async function findOperator(
  db: Queryable,
  keyHash: string,
): Promise<OperatorRecord | null> {
  const { rows } = await db.query(
    "SELECT id, wallet_key_hash, role, active FROM operators WHERE wallet_key_hash = $1",
    [keyHash],
  );
  return (rows[0] as unknown as OperatorRecord) ?? null;
}

export async function rolesForKey(db: Queryable, keyHash: string): Promise<RoleRow[]> {
  const { rows } = await db.query(
    "SELECT tenant_id, role FROM role_assignments WHERE subject_key_hash = $1",
    [keyHash],
  );
  return rows as unknown as RoleRow[];
}

export interface AuditEntry {
  tenantId?: string | null;
  actor: string;
  action: string;
  target?: string | null;
  meta?: unknown;
}

export async function writeAudit(db: Queryable, entry: AuditEntry): Promise<void> {
  await db.query(
    "INSERT INTO audit_log (id, tenant_id, actor, action, target, meta_json, at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [
      randomUUID(),
      entry.tenantId ?? null,
      entry.actor,
      entry.action,
      entry.target ?? null,
      entry.meta == null ? null : JSON.stringify(entry.meta),
      new Date().toISOString(),
    ],
  );
}
