import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  archiveTenant,
  createTenant,
  markClosedOnChain,
  suspendTenant,
  TenantError,
  updateTenantName,
} from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;

beforeAll(async () => {
  ctx = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

const base = { network: "preprod", ownerKeyHash: "owner-kh", actor: "op-kh" };

describe("tenant lifecycle", () => {
  it("creates a tenant and seeds the Owner + audit", async () => {
    const tenant = await createTenant(ctx.db, { ...base, name: "acme" });
    expect(tenant.status).toBe("active");

    const roles = await ctx.client.query(
      "SELECT subject_key_hash, role FROM role_assignments WHERE tenant_id = $1",
      [tenant.id],
    );
    expect(roles.rows).toEqual([{ subject_key_hash: "owner-kh", role: "owner" }]);

    const audit = await ctx.client.query("SELECT action FROM audit_log WHERE tenant_id = $1", [
      tenant.id,
    ]);
    expect(audit.rows.map((r) => r.action)).toContain("tenant.create");
  });

  it("rejects a duplicate tenant name", async () => {
    await createTenant(ctx.db, { ...base, name: "dup" });
    await expect(createTenant(ctx.db, { ...base, name: "dup" })).rejects.toMatchObject({
      message: "tenant_exists",
      status: 409,
    });
  });

  it("suspends off-chain", async () => {
    const tenant = await createTenant(ctx.db, { ...base, name: "suspend-me" });
    const suspended = await suspendTenant(ctx.db, { id: tenant.id, actor: "op-kh" });
    expect(suspended.status).toBe("suspended");
  });

  it("gates archive on on-chain close", async () => {
    const tenant = await createTenant(ctx.db, { ...base, name: "archive-me" });
    await expect(archiveTenant(ctx.db, { id: tenant.id, actor: "op-kh" })).rejects.toBeInstanceOf(
      TenantError,
    );
    await markClosedOnChain(ctx.db, { id: tenant.id, actor: "op-kh" });
    const archived = await archiveTenant(ctx.db, { id: tenant.id, actor: "op-kh" });
    expect(archived.status).toBe("archived");
  });

  it("renames a tenant and rejects a conflicting name", async () => {
    const a = await createTenant(ctx.db, { ...base, name: "ren-a" });
    await createTenant(ctx.db, { ...base, name: "ren-b" });
    const renamed = await updateTenantName(ctx.db, { id: a.id, name: "ren-a2", actor: "op-kh" });
    expect(renamed.name).toBe("ren-a2");
    await expect(
      updateTenantName(ctx.db, { id: a.id, name: "ren-b", actor: "op-kh" }),
    ).rejects.toMatchObject({ message: "tenant_exists" });
  });
});
