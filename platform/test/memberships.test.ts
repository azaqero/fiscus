import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createSessionStore } from "../src/auth/session.js";
import { tenantMembershipsForKey } from "../src/repo.js";
import { createTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

let ctx: TestDb;

beforeAll(async () => {
  ctx = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("tenant memberships", () => {
  it("groups a key's roles per tenant", async () => {
    const a = await createTenant(ctx.db, {
      name: "org-a",
      network: "preprod",
      ownerKeyHash: "multi-key",
      actor: "op",
    });
    const b = await createTenant(ctx.db, {
      name: "org-b",
      network: "preprod",
      ownerKeyHash: "other-key",
      actor: "op",
    });
    await ctx.client.query(
      "INSERT INTO role_assignments (id, tenant_id, subject_key_hash, role, granted_by, granted_at) VALUES ($1,$2,$3,$4,$5,$6), ($7,$8,$9,$10,$11,$12)",
      [
        "ra-a-payroll",
        a.id,
        "multi-key",
        "payroll",
        "op",
        new Date().toISOString(),
        "ra-b-auditor",
        b.id,
        "multi-key",
        "auditor",
        "op",
        new Date().toISOString(),
      ],
    );

    const memberships = await tenantMembershipsForKey(ctx.db, "multi-key");
    expect(memberships).toHaveLength(2);
    const byName = Object.fromEntries(memberships.map((m) => [m.name, m.roles.sort()]));
    expect(byName["org-a"]).toEqual(["owner", "payroll"]);
    expect(byName["org-b"]).toEqual(["auditor"]);
  });
});

describe("session tenant switch", () => {
  it("updates active tenant and roles", () => {
    const store = createSessionStore();
    const session = store.create({
      keyHash: "k",
      kind: "user",
      roles: ["owner"],
      activeTenant: "t1",
    });
    const updated = store.update(session.token, { activeTenant: "t2", roles: ["auditor"] });
    expect(updated?.activeTenant).toBe("t2");
    expect(updated?.roles).toEqual(["auditor"]);
    expect(store.get(session.token)?.activeTenant).toBe("t2");
  });
});
