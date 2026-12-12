import { randomUUID } from "node:crypto";

import type { Role } from "@fiscus/core";

export interface Session {
  token: string;
  keyHash: string;
  kind: "operator" | "user";
  roles: Role[];
  activeTenant: string | null;
  /** When true the session may only reach billing/payment endpoints. */
  billingOnly?: boolean;
  expiresAt: number;
}

export type SessionInit = Omit<Session, "token" | "expiresAt">;

export interface SessionStore {
  create(data: SessionInit, ttlMs?: number): Session;
  get(token: string): Session | null;
  update(
    token: string,
    patch: Partial<Pick<Session, "activeTenant" | "roles" | "billingOnly">>,
  ): Session | null;
  destroy(token: string): void;
}

/** In-memory sessions. MVP: replace with a persistent store for scale. */
export function createSessionStore(now: () => number = Date.now): SessionStore {
  const map = new Map<string, Session>();
  return {
    create(data, ttlMs = 12 * 60 * 60_000) {
      const session: Session = { ...data, token: randomUUID(), expiresAt: now() + ttlMs };
      map.set(session.token, session);
      return session;
    },
    get(token) {
      const session = map.get(token);
      if (!session) return null;
      if (now() > session.expiresAt) {
        map.delete(token);
        return null;
      }
      return session;
    },
    update(token, patch) {
      const session = map.get(token);
      if (!session || now() > session.expiresAt) return null;
      Object.assign(session, patch);
      return session;
    },
    destroy(token) {
      map.delete(token);
    },
  };
}
