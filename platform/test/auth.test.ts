import { describe, expect, it, vi } from "vitest";

import { createNonceStore } from "../src/auth/nonce.js";
import { AuthError, AuthService } from "../src/auth/service.js";
import { createSessionStore } from "../src/auth/session.js";

function makeService(overrides: Partial<Parameters<typeof buildDeps>[0]> = {}) {
  const deps = buildDeps(overrides);
  const svc = new AuthService(deps, {
    nonces: createNonceStore(),
    sessions: createSessionStore(),
  });
  return { svc, deps };
}

function buildDeps(overrides: {
  verify?: (m: string, s: { key: string; signature: string }, a?: string) => Promise<boolean>;
  resolveKeyHash?: (address: string) => string;
  lookupOperator?: (k: string) => Promise<{ active: boolean; role: string } | null>;
  lookupRoles?: (k: string) => Promise<{ tenantId: string; role: string }[]>;
  audit?: (e: { actor: string; action: string }) => Promise<void>;
  operatorAllowlist?: string[];
} = {}) {
  return {
    verify: overrides.verify ?? vi.fn(async () => true),
    resolveKeyHash: overrides.resolveKeyHash ?? vi.fn(() => "kh1"),
    lookupOperator: overrides.lookupOperator ?? vi.fn(async () => null),
    lookupRoles: overrides.lookupRoles ?? vi.fn(async () => []),
    audit: overrides.audit ?? vi.fn(async () => {}),
    operatorAllowlist: overrides.operatorAllowlist ?? [],
  };
}

const sig = { key: "k", signature: "s" };

describe("nonce store", () => {
  it("is single-use and expiring", () => {
    let clock = 1000;
    const store = createNonceStore(() => clock);
    const { nonce } = store.issue(100);
    expect(store.consume(nonce)).toBe(true);
    expect(store.consume(nonce)).toBe(false);
    const second = store.issue(100).nonce;
    clock = 2000;
    expect(store.consume(second)).toBe(false);
  });
});

describe("AuthService", () => {
  it("logs in an allowlisted operator", async () => {
    const { svc, deps } = makeService({ operatorAllowlist: ["kh1"] });
    const { nonce } = svc.issueChallenge();
    const session = await svc.login({ nonce, signature: sig, address: "addr" });
    expect(session.kind).toBe("operator");
    expect(deps.audit).toHaveBeenCalled();
  });

  it("rejects a bad signature", async () => {
    const { svc } = makeService({ verify: async () => false, operatorAllowlist: ["kh1"] });
    const { nonce } = svc.issueChallenge();
    await expect(
      svc.login({ nonce, signature: sig, address: "addr" }),
    ).rejects.toBeInstanceOf(AuthError);
  });

  it("rejects wallets with no roles", async () => {
    const { svc } = makeService();
    const { nonce } = svc.issueChallenge();
    await expect(svc.login({ nonce, signature: sig, address: "addr" })).rejects.toMatchObject({
      message: "no_access",
    });
  });

  it("logs in a tenant user with their roles", async () => {
    const { svc } = makeService({
      lookupRoles: async () => [
        { tenantId: "t1", role: "owner" },
        { tenantId: "t1", role: "treasurer" },
      ],
    });
    const { nonce } = svc.issueChallenge();
    const session = await svc.login({ nonce, signature: sig, address: "addr" });
    expect(session.kind).toBe("user");
    expect(session.roles).toEqual(["owner", "treasurer"]);
    expect(session.activeTenant).toBe("t1");
  });

  it("scopes a multi-tenant user's roles to the active tenant", async () => {
    const { svc } = makeService({
      lookupRoles: async () => [
        { tenantId: "t1", role: "owner" },
        { tenantId: "t2", role: "signer" },
      ],
    });
    const { nonce } = svc.issueChallenge();
    const session = await svc.login({ nonce, signature: sig, address: "addr" });
    expect(session.activeTenant).toBe("t1");
    expect(session.roles).toEqual(["owner"]);
    expect(session.roles).not.toContain("signer");
  });

  it("consumes a nonce only once", async () => {
    const { svc } = makeService({ operatorAllowlist: ["kh1"] });
    const { nonce } = svc.issueChallenge();
    await svc.login({ nonce, signature: sig, address: "addr" });
    await expect(svc.login({ nonce, signature: sig, address: "addr" })).rejects.toMatchObject({
      message: "invalid_nonce",
    });
  });
});
