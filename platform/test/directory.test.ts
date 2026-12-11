import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  addAddress,
  createPerson,
  DirectoryError,
  listPeople,
  resolveAddress,
  serializePerson,
  type DirectoryPerson,
} from "../src/directory.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;

beforeAll(async () => {
  ctx = await setupTestDb();
  const now = new Date().toISOString();
  await ctx.client.query(
    "INSERT INTO tenants (id, name, network, owner_key_hash, status, created_at) VALUES ($1,'t1','preprod','o','active',$2), ($3,'t2','preprod','o','active',$2)",
    ["t1", now, "t2"],
  );
});

afterAll(async () => {
  await teardownTestDb(ctx);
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
    const created = await createPerson(ctx.db, {
      tenantId: "t1",
      displayName: "Ana Torres",
      email: "ana@acme.io",
      addresses: [{ address: "addr_test1_ana", network: "preprod" }],
      actor: "owner-kh",
    });
    expect(created.addresses).toHaveLength(1);

    const resolved = await resolveAddress(ctx.db, "t1", "addr_test1_ana");
    expect(resolved?.displayName).toBe("Ana Torres");

    const list = await listPeople(ctx.db, "t1");
    expect(list.some((p) => p.id === created.id)).toBe(true);
  });

  it("rejects registering the same address twice", async () => {
    const created = await createPerson(ctx.db, {
      tenantId: "t1",
      displayName: "Bob",
      addresses: [{ address: "addr_test1_dup" }],
      actor: "owner-kh",
    });
    await expect(
      addAddress(ctx.db, {
        tenantId: "t1",
        personId: created.id,
        address: "addr_test1_dup",
        actor: "owner-kh",
      }),
    ).rejects.toBeInstanceOf(DirectoryError);
  });

  it("isolates tenants", async () => {
    await createPerson(ctx.db, {
      tenantId: "t1",
      displayName: "OnlyT1",
      addresses: [{ address: "addr_test1_t1only" }],
      actor: "owner-kh",
    });
    expect(await listPeople(ctx.db, "t2")).toHaveLength(0);
    expect(await resolveAddress(ctx.db, "t2", "addr_test1_t1only")).toBeNull();
  });
});
