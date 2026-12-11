import { randomUUID } from "node:crypto";

export interface NonceStore {
  issue(ttlMs?: number): { nonce: string; expiresAt: number };
  consume(nonce: string): boolean;
}

/** In-memory, single-use, expiring nonces. MVP: replace with Redis/DB for scale. */
export function createNonceStore(
  now: () => number = Date.now,
  gen: () => string = randomUUID,
): NonceStore {
  const map = new Map<string, number>();
  return {
    issue(ttlMs = 5 * 60_000) {
      const nonce = gen();
      const expiresAt = now() + ttlMs;
      map.set(nonce, expiresAt);
      return { nonce, expiresAt };
    },
    consume(nonce) {
      const expiresAt = map.get(nonce);
      if (expiresAt === undefined) return false;
      map.delete(nonce);
      return now() <= expiresAt;
    },
  };
}
