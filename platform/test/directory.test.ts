import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Queryable } from "../src/db/client.js";
import { SCHEMA_SQL } from "../src/db/schema.js";
import {
  addAddress,
  createPerson,
  DirectoryError,
  listPeople,
  resolveAddress,
  serializePerson,
  type DirectoryPerson,
} from "../src/directory.js";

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
  const now = new Date().toISOString();
  await client.query(
    "INSERT INTO tenants (id, name, network, owner_key_hash, status, created_at) VALUES ($1,'t1','preprod','o','active',$2), ($3,'t2','preprod','o','active',$2)",
    ["t1", now, "t2"],
  );
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
  await client.end();
});

function person(over: Partial<DirectoryPerson>): DirectoryPerson {
  return {
    id: "p",
    tenantId: "t1",
    displayName: "Ana",
    email: "ana@x.com",
    entity: "Acme",
    department: "Eng",
    roleHint: "employee",
    addresses: [],
    ...over,
  };
}

describe("PII serializer", () => {
  it("shows full contact to owner and payroll", () => {
    expect(serializePerson(person({}), ["owner"]).email).toBe("ana@x.com");
    expect(serializePerson(person({}), ["payroll"]).email).toBe("ana@x.com");
  });

  it("hides contact from other roles", () => {
    const view = serializePerson(person({}), ["treasurer"]);
    expect(view.email).toBeUndefined();
    expect(view.entity).toBeUndefined();
    expect(view.displayName).toBe("Ana");
  });
});

describe("directory CRUD", () => {
  it("creates people and resolves addresses to names", async () => {
    const created = await createPerson(db, {
      tenantId: "t1",
      displayName: "Ana Torres",
      email: "ana@acme.io",
      addresses: [{ address: "addr_test1_ana", network: "preprod" }],
      actor: "owner-kh",
    });
    expect(created.addresses).toHaveLength(1);

    const resolved = await resolveAddress(db, "t1", "addr_test1_ana");
    expect(resolved?.displayName).toBe("Ana Torres");

    const list = await listPeople(db, "t1");
    expect(list.some((p) => p.id === created.id)).toBe(true);
  });

  it("rejects registering the same address twice", async () => {
    const created = await createPerson(db, {
      tenantId: "t1",
      displayName: "Bob",
      addresses: [{ address: "addr_test1_dup" }],
      actor: "owner-kh",
    });
    await expect(
      addAddress(db, {
        tenantId: "t1",
        personId: created.id,
        address: "addr_test1_dup",
        actor: "owner-kh",
      }),
    ).rejects.toBeInstanceOf(DirectoryError);
  });

  it("isolates tenants", async () => {
    await createPerson(db, {
      tenantId: "t1",
      displayName: "OnlyT1",
      addresses: [{ address: "addr_test1_t1only" }],
      actor: "owner-kh",
    });
    expect(await listPeople(db, "t2")).toHaveLength(0);
    expect(await resolveAddress(db, "t2", "addr_test1_t1only")).toBeNull();
  });
});
