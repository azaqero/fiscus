import { describe, expect, it } from "vitest";

import { inferViewRole, NO_VIEW_ROLES, viewRolesFor } from "@/lib/viewRole";

const parameters = {
  members: ["member-hash", "admin-hash"],
  admin: "admin-hash",
  auditor: "auditor-hash",
  auditorAddress: "addr_test1auditor",
};

const base = { address: null, streamCount: 0, parameters };

describe("viewRolesFor", () => {
  it("returns no roles without a wallet or deployment", () => {
    expect(viewRolesFor({ ...base, keyHash: null })).toEqual(NO_VIEW_ROLES);
    expect(viewRolesFor({ ...base, keyHash: "x", parameters: null })).toEqual(NO_VIEW_ROLES);
  });

  it("matches members and the admin", () => {
    expect(viewRolesFor({ ...base, keyHash: "member-hash" }).member).toBe(true);
    expect(viewRolesFor({ ...base, keyHash: "admin-hash" }).admin).toBe(true);
  });

  it("recognises the auditor by key hash or by address", () => {
    expect(viewRolesFor({ ...base, keyHash: "auditor-hash" }).auditor).toBe(true);
    expect(
      viewRolesFor({ ...base, keyHash: "someone", address: "addr_test1auditor" }).auditor,
    ).toBe(true);
  });

  it("marks a beneficiary only when the wallet has streams", () => {
    expect(viewRolesFor({ ...base, keyHash: "stranger", streamCount: 0 }).beneficiary).toBe(false);
    expect(viewRolesFor({ ...base, keyHash: "stranger", streamCount: 2 }).beneficiary).toBe(true);
  });
});

describe("inferViewRole", () => {
  const roles = (patch: Partial<typeof NO_VIEW_ROLES>) => ({ ...NO_VIEW_ROLES, ...patch });

  it("is a visitor without a key hash", () => {
    expect(inferViewRole(null, roles({ admin: true }))).toBe("visitor");
  });

  it("prefers auditor over every other role", () => {
    expect(inferViewRole("k", roles({ auditor: true, member: true }))).toBe("auditor");
  });

  it("treats members and admins as treasury", () => {
    expect(inferViewRole("k", roles({ member: true }))).toBe("treasury");
    expect(inferViewRole("k", roles({ admin: true }))).toBe("treasury");
  });

  it("falls back to beneficiary, then visitor", () => {
    expect(inferViewRole("k", roles({ beneficiary: true }))).toBe("beneficiary");
    expect(inferViewRole("k", roles({}))).toBe("visitor");
  });
});
