import type { DataSignature, Role } from "@fiscus/core";

import { createNonceStore, type NonceStore } from "./nonce.js";
import { createSessionStore, type Session, type SessionStore } from "./session.js";

export interface OperatorRecord {
  active: boolean;
  role: string;
}

export interface RoleRow {
  tenantId: string;
  role: string;
}

export interface AuthDeps {
  verify(message: string, signature: DataSignature, address?: string): Promise<boolean>;
  resolveKeyHash(address: string): string;
  lookupOperator(keyHash: string): Promise<OperatorRecord | null>;
  lookupRoles(keyHash: string): Promise<RoleRow[]>;
  audit(entry: { actor: string; action: string; target?: string | null }): Promise<void>;
  operatorAllowlist: string[];
}

export interface AuthServiceConfig {
  nonces: NonceStore;
  sessions: SessionStore;
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 = 401,
  ) {
    super(message);
  }
}

export class AuthService {
  constructor(
    private readonly deps: AuthDeps,
    private readonly cfg: AuthServiceConfig = {
      nonces: createNonceStore(),
      sessions: createSessionStore(),
    },
  ) {}

  issueChallenge(): { nonce: string; expiresAt: number } {
    return this.cfg.nonces.issue();
  }

  async login(input: {
    nonce: string;
    signature: DataSignature;
    address?: string;
  }): Promise<Session> {
    if (!input.address) throw new AuthError("missing_address", 400);
    if (!this.cfg.nonces.consume(input.nonce)) throw new AuthError("invalid_nonce", 401);

    const ok = await this.deps.verify(input.nonce, input.signature, input.address);
    if (!ok) throw new AuthError("invalid_signature", 401);

    const keyHash = this.deps.resolveKeyHash(input.address);

    const operator = await this.deps.lookupOperator(keyHash);
    if ((operator && operator.active) || this.deps.operatorAllowlist.includes(keyHash)) {
      const session = this.cfg.sessions.create({
        keyHash,
        kind: "operator",
        roles: ["operator"],
        activeTenant: null,
      });
      await this.deps.audit({ actor: keyHash, action: "auth.login.operator" });
      return session;
    }

    const rows = await this.deps.lookupRoles(keyHash);
    if (rows.length === 0) throw new AuthError("no_access", 403);

    // Roles are tenant-scoped: a multi-tenant user must not carry roles from one
    // tenant into another. The active tenant is the first membership; switching
    // recomputes the roles for the chosen tenant.
    const activeTenant = rows[0]!.tenantId;
    const roles = rows
      .filter((row) => row.tenantId === activeTenant)
      .map((row) => row.role) as Role[];

    const session = this.cfg.sessions.create({
      keyHash,
      kind: "user",
      roles,
      activeTenant,
    });
    await this.deps.audit({
      actor: keyHash,
      action: "auth.login.user",
      target: session.activeTenant,
    });
    return session;
  }

  logout(token: string): void {
    this.cfg.sessions.destroy(token);
  }

  session(token: string): Session | null {
    return this.cfg.sessions.get(token);
  }

  /** Switch the active tenant and the roles that apply within it. */
  setTenant(token: string, tenantId: string, roles: Role[]): Session | null {
    return this.cfg.sessions.update(token, { activeTenant: tenantId, roles });
  }

  /** Toggle the billing-only (payment portal) restriction for a session. */
  setBillingOnly(token: string, billingOnly: boolean): Session | null {
    return this.cfg.sessions.update(token, { billingOnly });
  }
}
