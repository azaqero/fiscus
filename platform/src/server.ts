import { paymentKeyHashOf, verifyWalletSignature } from "@fiscus/core";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import { createNonceStore } from "./auth/nonce.js";
import { AuthError, AuthService } from "./auth/service.js";
import { createSessionStore } from "./auth/session.js";
import { loadConfig } from "./config.js";
import { applySchema, createPool } from "./db/client.js";
import { findOperator, rolesForKey, writeAudit } from "./repo.js";

const config = loadConfig();
const pool = createPool(config.dbUrl);

const auth = new AuthService(
  {
    verify: verifyWalletSignature,
    resolveKeyHash: paymentKeyHashOf,
    lookupOperator: (k) => findOperator(pool, k),
    lookupRoles: (k) => rolesForKey(pool, k),
    audit: (e) => writeAudit(pool, e),
    operatorAllowlist: config.operatorAllowlist,
  },
  { nonces: createNonceStore(), sessions: createSessionStore() },
);

const app = new Hono();
const SESSION_COOKIE = "fiscus_session";

app.get("/health", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 503);
  }
});

app.post("/auth/nonce", (c) => c.json(auth.issueChallenge()));

app.post("/auth/login", async (c) => {
  const body = await c.req.json<{
    nonce: string;
    signature: { key: string; signature: string };
    address?: string;
  }>();
  try {
    const session = await auth.login(body);
    setCookie(c, SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
    });
    return c.json({
      kind: session.kind,
      roles: session.roles,
      activeTenant: session.activeTenant,
    });
  } catch (error) {
    if (error instanceof AuthError) return c.json({ error: error.message }, error.status);
    throw error;
  }
});

app.post("/auth/logout", (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) auth.logout(token);
  deleteCookie(c, SESSION_COOKIE);
  return c.json({ ok: true });
});

app.get("/me", (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? auth.session(token) : null;
  if (!session) return c.json({ error: "unauthenticated" }, 401);
  return c.json({
    keyHash: session.keyHash,
    kind: session.kind,
    roles: session.roles,
    activeTenant: session.activeTenant,
  });
});

// Tenant lifecycle, directory and reports routes land in later PRs.

async function main(): Promise<void> {
  await applySchema(pool);
  if (config.enabled) {
    serve({ fetch: app.fetch, port: config.port }, (info) => {
      console.log(`fiscus platform on :${info.port}`);
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

export { app, auth, config, pool };
