import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPerson, getPerson, updatePerson } from "../src/directory.js";
import { createTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

const owner = "a".repeat(56);
let ctx: TestDb;
let tenantId: string;

beforeAll(async () => {
  ctx = await setupTestDb();
  tenantId = (
    await createTenant(ctx.db, {
      name: "directory",
      network: "preprod",
      ownerKeyHash: owner,
      actor: owner,
    })
  ).id;
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("updatePerson", () => {
  it("renames a person and keeps the addresses", async () => {
    const person = await createPerson(ctx.db, {
      tenantId,
      actor: owner,
      displayName: "Firmante 2",
      addresses: [{ address: "addr_test1abc" }],
    });

    const updated = await updatePerson(ctx.db, {
      tenantId,
      id: person.id,
      actor: owner,
      displayName: "Gustavo",
    });

    expect(updated.displayName).toBe("Gustavo");
    expect(updated.addresses).toHaveLength(1);
  });

  it("rejects an empty name and an unknown person", async () => {
    const person = await createPerson(ctx.db, {
      tenantId,
      actor: owner,
      displayName: "Temp",
    });

    await expect(
      updatePerson(ctx.db, { tenantId, id: person.id, actor: owner, displayName: "  " }),
    ).rejects.toBeTruthy();

    await expect(
      updatePerson(ctx.db, { tenantId, id: "missing", actor: owner, displayName: "x" }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(getPerson(ctx.db, tenantId, person.id)).resolves.toMatchObject({
      displayName: "Temp",
    });
  });
});
