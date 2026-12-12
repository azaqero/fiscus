import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { operators } from "../src/db/schema.js";
import { assignRole, listRoles, revokeRole, RoleError } from "../src/rolesAdmin.js";
import { createTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

const owner = "a".repeat(56);
const member = "b".repeat(56);
const auditor = "c".repeat(56);

let ctx: TestDb;
let tenantId: string;
let counter = 0;

async function newTenant(): Promise<string> {
  counter += 1;
  const tenant = await createTenant(ctx.db, {
    name: `acme-${counter}`,
    network: "preprod",
    ownerKeyHash: owner,
    actor: owner,
  });
  return tenant.id;
}

beforeAll(async () => {
  ctx = await setupTestDb();
  tenantId = await newTenant();
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("assignRole", () => {
  it("grants a role and is idempotent", async () => {
    const id = await newTenant();

    const first = await assignRole(ctx.db, {
      tenantId: id,
      actor: owner,
      keyHash: member,
      role: "payroll",
    });
    expect(first.created).toBe(true);

    const again = await assignRole(ctx.db, {
      tenantId: id,
      actor: owner,
      keyHash: member,
      role: "payroll",
    });
    expect(again.created).toBe(false);

    const listed = await listRoles(ctx.db, id);
    expect(listed.filter((row) => row.keyHash === member && row.role === "payroll")).toHaveLength(1);
  });

  it("normalises the key hash to lowercase", async () => {
    const id = await newTenant();
    await assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: member.toUpperCase(), role: "auditor" });
    const listed = await listRoles(ctx.db, id);
    expect(listed.some((row) => row.keyHash === member && row.role === "auditor")).toBe(true);
  });

  it("rejects an unknown role and a malformed key hash", async () => {
    await expect(
      assignRole(ctx.db, { tenantId, actor: owner, keyHash: member, role: "wizard" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      assignRole(ctx.db, { tenantId, actor: owner, keyHash: "not-a-hash", role: "signer" }),
    ).rejects.toBeInstanceOf(RoleError);
  });

  it("refuses to assign the platform operator role from a tenant", async () => {
    await expect(
      assignRole(ctx.db, { tenantId, actor: owner, keyHash: member, role: "operator" }),
    ).rejects.toMatchObject({ status: 403, message: "platform_role_not_assignable" });
  });

  it("refuses a tenant role for a key in the operator allowlist", async () => {
    await expect(
      assignRole(ctx.db, {
        tenantId,
        actor: owner,
        keyHash: member,
        role: "signer",
        operatorAllowlist: [member],
      }),
    ).rejects.toMatchObject({ status: 409, message: "operator_cannot_hold_tenant_role" });
  });

  it("refuses a tenant role for an active operator", async () => {
    const operator = "d".repeat(56);
    await ctx.db.insert(operators).values({
      id: randomUUID(),
      walletKeyHash: operator,
      role: "operator",
      active: true,
      createdAt: new Date().toISOString(),
    });
    await expect(
      assignRole(ctx.db, { tenantId, actor: owner, keyHash: operator, role: "signer" }),
    ).rejects.toMatchObject({ status: 409, message: "operator_cannot_hold_tenant_role" });
  });

  it("enforces segregation of duties: signer cannot also be treasurer", async () => {
    const id = await newTenant();
    const key = "e".repeat(56);
    await assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: key, role: "signer" });
    await expect(
      assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: key, role: "treasurer" }),
    ).rejects.toMatchObject({ status: 409, message: "segregation_of_duties" });
  });

  it("enforces segregation of duties in the other order (payroll then signer)", async () => {
    const id = await newTenant();
    const key = "e".repeat(56);
    await assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: key, role: "payroll" });
    await expect(
      assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: key, role: "signer" }),
    ).rejects.toMatchObject({ status: 409, message: "segregation_of_duties" });
  });

  it("allows a non-conflicting combination (payroll + treasurer)", async () => {
    const id = await newTenant();
    const key = "e".repeat(56);
    await assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: key, role: "payroll" });
    await expect(
      assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: key, role: "treasurer" }),
    ).resolves.toMatchObject({ role: "treasurer" });
  });

  it("rejects an unknown tenant", async () => {
    await expect(
      assignRole(ctx.db, {
        tenantId: "00000000-0000-0000-0000-000000000000",
        actor: owner,
        keyHash: member,
        role: "signer",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("revokeRole", () => {
  it("removes an assigned role", async () => {
    const id = await newTenant();
    await assignRole(ctx.db, { tenantId: id, actor: owner, keyHash: auditor, role: "auditor" });

    await expect(
      revokeRole(ctx.db, { tenantId: id, actor: owner, keyHash: auditor, role: "auditor" }),
    ).resolves.toMatchObject({ removed: true });

    const listed = await listRoles(ctx.db, id);
    expect(listed.some((row) => row.keyHash === auditor)).toBe(false);
  });

  it("refuses to remove the last owner", async () => {
    const id = await newTenant();
    await expect(
      revokeRole(ctx.db, { tenantId: id, actor: owner, keyHash: owner, role: "owner" }),
    ).rejects.toMatchObject({ status: 409, message: "last_owner" });
  });

  it("reports a role that was never assigned", async () => {
    const id = await newTenant();
    await expect(
      revokeRole(ctx.db, { tenantId: id, actor: owner, keyHash: auditor, role: "auditor" }),
    ).rejects.toMatchObject({ status: 404, message: "role_not_assigned" });
  });
});
