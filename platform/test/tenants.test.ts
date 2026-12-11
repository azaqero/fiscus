import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Queryable } from "../src/db/client.js";
import { SCHEMA_SQL } from "../src/db/schema.js";
import {
  archiveTenant,
  createTenant,
  markClosedOnChain,
  suspendTenant,
  TenantError,
  updateTenantName,
} from "../src/tenants.js";

const url =
  process.env.PLATFORM_TEST_DB_URL ?? "postgres://fiscus:fiscus@localhost:5432/fiscus";
const schemaName = `test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
const client = new pg.Client({ connectionString: url });
const db = client as unknown as Queryable;

beforeAll(async () => {
  await client.connect();
  await client.query(`CREATE SCHEMA ${schemaName}`);
  await client.query(`SET search_path TO ${schemaName}`);
  await client.query(SCHEMA_SQL);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
  await client.end();
});

const base = { network: "preprod", ownerKeyHash: "owner-kh", actor: "op-kh" };

describe("tenant lifecycle", () => {
  it("creates a tenant and seeds the Owner + audit", async () => {
    const tenant = await createTenant(db, { ...base, name: "acme" });
    expect(tenant.status).toBe("active");

    const roles = await client.query(
      "SELECT subject_key_hash, role FROM role_assignments WHERE tenant_id = $1",
      [tenant.id],
    );
    expect(roles.rows).toEqual([{ subject_key_hash: "owner-kh", role: "owner" }]);

    const audit = await client.query(
      "SELECT action FROM audit_log WHERE tenant_id = $1",
      [tenant.id],
    );
    expect(audit.rows.map((r) => r.action)).toContain("tenant.create");
  });

  it("rejects a duplicate tenant name", async () => {
    await createTenant(db, { ...base, name: "dup" });
    await expect(createTenant(db, { ...base, name: "dup" })).rejects.toMatchObject({
      message: "tenant_exists",
      status: 409,
    });
  });

  it("suspends off-chain", async () => {
    const tenant = await createTenant(db, { ...base, name: "suspend-me" });
    const suspended = await suspendTenant(db, { id: tenant.id, actor: "op-kh" });
    expect(suspended.status).toBe("suspended");
  });

  it("gates archive on on-chain close", async () => {
    const tenant = await createTenant(db, { ...base, name: "archive-me" });
    await expect(archiveTenant(db, { id: tenant.id, actor: "op-kh" })).rejects.toBeInstanceOf(
      TenantError,
    );
    await markClosedOnChain(db, { id: tenant.id, actor: "op-kh" });
    const archived = await archiveTenant(db, { id: tenant.id, actor: "op-kh" });
    expect(archived.status).toBe("archived");
  });

  it("renames a tenant and rejects a conflicting name", async () => {
    const a = await createTenant(db, { ...base, name: "ren-a" });
    await createTenant(db, { ...base, name: "ren-b" });
    const renamed = await updateTenantName(db, { id: a.id, name: "ren-a2", actor: "op-kh" });
    expect(renamed.name).toBe("ren-a2");
    await expect(
      updateTenantName(db, { id: a.id, name: "ren-b", actor: "op-kh" }),
    ).rejects.toMatchObject({ message: "tenant_exists" });
  });
});
