// Role assignment for a tenant. The Owner holds `role:assign`; the endpoint and
// these helpers are the only supported way to grant or revoke a role — no more
// SQL seeding outside a demo.

import { randomUUID } from "node:crypto";

import { ROLES } from "@fiscus/core";
import { and, eq } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import { operators, roleAssignments } from "./db/schema.js";
import { writeAudit } from "./repo.js";
import { getTenant } from "./tenants.js";

export class RoleError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

const KEY_HASH = /^[0-9a-f]{56}$/i;

/**
 * Platform-level roles (the vendor operator) are never assigned through a
 * tenant's role endpoint — they live in the operators table. Granting them here
 * would let a tenant owner mint platform capabilities (tenant lifecycle).
 */
const PLATFORM_ROLES: readonly string[] = ["operator"];

/**
 * Segregation of duties: the approver must not also prepare or execute. A key
 * cannot hold `signer` together with `treasurer` (approve + execute) or
 * `payroll` (approve what it prepares). Additive roles are otherwise allowed.
 */
const SOD_CONFLICTS: Record<string, readonly string[]> = {
  signer: ["treasurer", "payroll"],
  treasurer: ["signer"],
  payroll: ["signer"],
};

function validate(keyHash: string, role: string): { keyHash: string; role: string } {
  const normalized = keyHash.trim().toLowerCase();
  if (!KEY_HASH.test(normalized)) throw new RoleError("invalid_key_hash");
  if (!(ROLES as readonly string[]).includes(role)) throw new RoleError("invalid_role");
  if (PLATFORM_ROLES.includes(role)) throw new RoleError("platform_role_not_assignable", 403);
  return { keyHash: normalized, role };
}

export interface AssignRoleInput {
  tenantId: string;
  actor: string;
  keyHash: string;
  role: string;
  /** Platform operator allowlist; an operator must not be a tenant member. */
  operatorAllowlist?: string[];
}

export interface RoleAssignmentView {
  keyHash: string;
  role: string;
  grantedBy: string;
  grantedAt: string;
}

export async function assignRole(
  db: PlatformDb,
  input: AssignRoleInput,
): Promise<RoleAssignmentView & { created: boolean }> {
  const { keyHash, role } = validate(input.keyHash, input.role);
  const tenant = await getTenant(db, input.tenantId);
  if (!tenant) throw new RoleError("tenant_not_found", 404);

  // A platform operator must never be a tenant member: the operator layer runs
  // the vendor platform and must not touch customer treasuries. Refuse to grant
  // a tenant role to a key that acts as an operator.
  const operator = await db
    .select({ id: operators.id })
    .from(operators)
    .where(and(eq(operators.walletKeyHash, keyHash), eq(operators.active, true)))
    .limit(1);
  if (operator[0] || input.operatorAllowlist?.includes(keyHash)) {
    throw new RoleError("operator_cannot_hold_tenant_role", 409);
  }

  // Segregation of duties: refuse a role that conflicts with one the key
  // already holds in this tenant (e.g. signer vs. treasurer/payroll).
  const conflicts = SOD_CONFLICTS[role] ?? [];
  if (conflicts.length > 0) {
    const existing = await db
      .select({ role: roleAssignments.role })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.tenantId, input.tenantId),
          eq(roleAssignments.subjectKeyHash, keyHash),
        ),
      );
    if (existing.some((row) => conflicts.includes(row.role))) {
      throw new RoleError("segregation_of_duties", 409);
    }
  }

  const grantedAt = new Date().toISOString();
  const [row] = await db
    .insert(roleAssignments)
    .values({
      id: randomUUID(),
      tenantId: input.tenantId,
      subjectKeyHash: keyHash,
      role,
      grantedBy: input.actor,
      grantedAt,
    })
    .onConflictDoNothing()
    .returning();

  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "role.assign",
    target: keyHash,
    meta: { role },
  });

  return {
    keyHash,
    role,
    grantedBy: row?.grantedBy ?? input.actor,
    grantedAt: row?.grantedAt ?? grantedAt,
    created: Boolean(row),
  };
}

export async function revokeRole(
  db: PlatformDb,
  input: AssignRoleInput,
): Promise<{ keyHash: string; role: string; removed: true }> {
  const { keyHash, role } = validate(input.keyHash, input.role);
  const tenant = await getTenant(db, input.tenantId);
  if (!tenant) throw new RoleError("tenant_not_found", 404);

  if (role === "owner") {
    const owners = await db
      .select({ id: roleAssignments.id })
      .from(roleAssignments)
      .where(
        and(eq(roleAssignments.tenantId, input.tenantId), eq(roleAssignments.role, "owner")),
      );
    if (owners.length <= 1) throw new RoleError("last_owner", 409);
  }

  const removed = await db
    .delete(roleAssignments)
    .where(
      and(
        eq(roleAssignments.tenantId, input.tenantId),
        eq(roleAssignments.subjectKeyHash, keyHash),
        eq(roleAssignments.role, role),
      ),
    )
    .returning({ id: roleAssignments.id });

  if (removed.length === 0) throw new RoleError("role_not_assigned", 404);

  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "role.revoke",
    target: keyHash,
    meta: { role },
  });

  return { keyHash, role, removed: true };
}

export async function listRoles(
  db: PlatformDb,
  tenantId: string,
): Promise<RoleAssignmentView[]> {
  const rows = await db
    .select()
    .from(roleAssignments)
    .where(eq(roleAssignments.tenantId, tenantId));

  return rows.map((row) => ({
    keyHash: row.subjectKeyHash,
    role: row.role,
    grantedBy: row.grantedBy,
    grantedAt: row.grantedAt,
  }));
}
