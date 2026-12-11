import { describe, expect, it } from "vitest";

import { requireCapability } from "../src/rbac.js";

describe("rbac guards", () => {
  it("operator can create a tenant", () => {
    expect(requireCapability(["operator"], "tenant:create")).toBe(true);
  });

  it("auditor cannot create a tenant", () => {
    expect(requireCapability(["auditor"], "tenant:create")).toBe(false);
  });

  it("union across roles: payroll + treasurer can prepare payments", () => {
    expect(requireCapability(["payroll", "treasurer"], "payment:prepare")).toBe(true);
    expect(requireCapability(["payroll"], "payment:prepare")).toBe(false);
  });

  it("auditor cannot approve payments", () => {
    expect(requireCapability(["auditor"], "payment:approve")).toBe(false);
  });
});
