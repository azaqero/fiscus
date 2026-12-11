import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SCHEMA_SQL } from "../src/db/schema.js";

const url =
  process.env.PLATFORM_TEST_DB_URL ?? "postgres://fiscus:fiscus@localhost:5432/fiscus";
const schemaName = `test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
const client = new pg.Client({ connectionString: url });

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

describe("platform db schema", () => {
  it("round-trips an operator", async () => {
    const id = randomUUID();
    await client.query(
      "INSERT INTO operators (id, wallet_key_hash, role, created_at) VALUES ($1, $2, $3, $4)",
      [id, "abc123", "super-admin", new Date().toISOString()],
    );
    const { rows } = await client.query("SELECT role, active FROM operators WHERE id = $1", [id]);
    expect(rows[0].role).toBe("super-admin");
    expect(rows[0].active).toBe(true);
  });

  it("enforces unique tenant names", async () => {
    const insert = (id: string) =>
      client.query(
        "INSERT INTO tenants (id, name, network, owner_key_hash, status, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, "acme", "preprod", "owner", "active", new Date().toISOString()],
      );
    await insert("t1");
    await expect(insert("t2")).rejects.toThrow();
  });

  it("cascades role assignments when a tenant is deleted", async () => {
    await client.query(
      "INSERT INTO tenants (id, name, network, owner_key_hash, status, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
      ["t3", "acme-cascade", "preprod", "owner", "active", new Date().toISOString()],
    );
    await client.query(
      "INSERT INTO role_assignments (id, tenant_id, subject_key_hash, role, granted_by, granted_at) VALUES ($1, $2, $3, $4, $5, $6)",
      ["r1", "t3", "sub", "owner", "owner", new Date().toISOString()],
    );
    await client.query("DELETE FROM tenants WHERE id = $1", ["t3"]);
    const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM role_assignments");
    expect(rows[0].n).toBe(0);
  });
});
