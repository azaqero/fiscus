import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;

beforeAll(async () => {
  ctx = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("platform db schema", () => {
  it("round-trips an operator", async () => {
    const id = randomUUID();
    await ctx.client.query(
      "INSERT INTO operators (id, wallet_key_hash, role, created_at) VALUES ($1, $2, $3, $4)",
      [id, "abc123", "super-admin", new Date().toISOString()],
    );
    const { rows } = await ctx.client.query("SELECT role, active FROM operators WHERE id = $1", [id]);
    expect(rows[0].role).toBe("super-admin");
    expect(rows[0].active).toBe(true);
  });

  it("enforces unique tenant names", async () => {
    const insert = (id: string) =>
      ctx.client.query(
        "INSERT INTO tenants (id, name, network, owner_key_hash, status, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, "acme", "preprod", "owner", "active", new Date().toISOString()],
      );
    await insert("t1");
    await expect(insert("t2")).rejects.toThrow();
  });

  it("cascades role assignments when a tenant is deleted", async () => {
    await ctx.client.query(
      "INSERT INTO tenants (id, name, network, owner_key_hash, status, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
      ["t3", "acme-cascade", "preprod", "owner", "active", new Date().toISOString()],
    );
    await ctx.client.query(
      "INSERT INTO role_assignments (id, tenant_id, subject_key_hash, role, granted_by, granted_at) VALUES ($1, $2, $3, $4, $5, $6)",
      ["r1", "t3", "sub", "owner", "owner", new Date().toISOString()],
    );
    await ctx.client.query("DELETE FROM tenants WHERE id = $1", ["t3"]);
    const { rows } = await ctx.client.query("SELECT COUNT(*)::int AS n FROM role_assignments");
    expect(rows[0].n).toBe(0);
  });
});
