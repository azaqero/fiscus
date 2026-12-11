import { randomUUID } from "node:crypto";

import type { Queryable } from "./db/client.js";
import type { TenantRow } from "./db/schema.js";
import { writeAudit } from "./repo.js";

export class TenantError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export interface CreateTenantInput {
  name: string;
  network: string;
  ownerKeyHash: string;
  deploymentPath?: string | null;
  actor: string;
}

export async function createTenant(
  db: Queryable,
  input: CreateTenantInput,
): Promise<TenantRow> {
  const existing = await db.query("SELECT id FROM tenants WHERE name = $1", [input.name]);
  if (existing.rows[0]) throw new TenantError("tenant_exists", 409);

  const id = randomUUID();
  const now = new Date().toISOString();
  let tenant: TenantRow;
  try {
    const { rows } = await db.query(
      `INSERT INTO tenants (id, name, network, owner_key_hash, status, deployment_path, created_at)
       VALUES ($1, $2, $3, $4, 'active', $5, $6) RETURNING *`,
      [id, input.name, input.network, input.ownerKeyHash, input.deploymentPath ?? null, now],
    );
    tenant = rows[0] as unknown as TenantRow;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new TenantError("tenant_exists", 409);
    throw error;
  }

  // Seed the Owner only at creation.
  await db.query(
    `INSERT INTO role_assignments (id, tenant_id, subject_key_hash, role, granted_by, granted_at)
     VALUES ($1, $2, $3, 'owner', $4, $5)`,
    [randomUUID(), id, input.ownerKeyHash, input.actor, now],
  );
  await writeAudit(db, { tenantId: id, actor: input.actor, action: "tenant.create", target: input.name });

  return tenant;
}

export async function getTenant(db: Queryable, id: string): Promise<TenantRow | null> {
  const { rows } = await db.query("SELECT * FROM tenants WHERE id = $1", [id]);
  return (rows[0] as unknown as TenantRow) ?? null;
}

export async function listTenants(db: Queryable): Promise<TenantRow[]> {
  const { rows } = await db.query("SELECT * FROM tenants ORDER BY created_at");
  return rows as unknown as TenantRow[];
}

export async function updateTenantName(
  db: Queryable,
  input: { id: string; name: string; actor: string },
): Promise<TenantRow> {
  try {
    const { rows } = await db.query(
      "UPDATE tenants SET name = $2 WHERE id = $1 RETURNING *",
      [input.id, input.name],
    );
    if (!rows[0]) throw new TenantError("not_found", 404);
    await writeAudit(db, { tenantId: input.id, actor: input.actor, action: "tenant.update", target: input.name });
    return rows[0] as unknown as TenantRow;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new TenantError("tenant_exists", 409);
    throw error;
  }
}

async function setStatus(
  db: Queryable,
  input: { id: string; status: TenantRow["status"]; actor: string; action: string },
): Promise<TenantRow> {
  const now = new Date().toISOString();
  const { rows } = await db.query(
    "UPDATE tenants SET status = $2, status_actor = $3, status_at = $4 WHERE id = $1 RETURNING *",
    [input.id, input.status, input.actor, now],
  );
  if (!rows[0]) throw new TenantError("not_found", 404);
  await writeAudit(db, { tenantId: input.id, actor: input.actor, action: input.action });
  return rows[0] as unknown as TenantRow;
}

/** Off-chain suspension only; on-chain state is untouched. */
export async function suspendTenant(
  db: Queryable,
  input: { id: string; actor: string },
): Promise<TenantRow> {
  return setStatus(db, { ...input, status: "suspended", action: "tenant.suspend" });
}

/** Archive is allowed only after the treasury is closed on-chain. */
export async function archiveTenant(
  db: Queryable,
  input: { id: string; actor: string },
): Promise<TenantRow> {
  const tenant = await getTenant(db, input.id);
  if (!tenant) throw new TenantError("not_found", 404);
  if (!tenant.closed_on_chain_at) throw new TenantError("not_closed_on_chain", 409);
  return setStatus(db, { ...input, status: "archived", action: "tenant.archive" });
}

/** Record that the treasury was closed on-chain (enables archive). */
export async function markClosedOnChain(
  db: Queryable,
  input: { id: string; actor: string },
): Promise<void> {
  const now = new Date().toISOString();
  const { rows } = await db.query(
    "UPDATE tenants SET closed_on_chain_at = $2 WHERE id = $1 RETURNING id",
    [input.id, now],
  );
  if (!rows[0]) throw new TenantError("not_found", 404);
  await writeAudit(db, { tenantId: input.id, actor: input.actor, action: "tenant.close" });
}
