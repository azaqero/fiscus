import { serve } from "@hono/node-server";
import { Hono } from "hono";

import { loadConfig } from "./config.js";
import { applySchema, createPool } from "./db/client.js";

const config = loadConfig();
const pool = createPool(config.dbUrl);
const app = new Hono();

app.get("/health", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 503);
  }
});

// Auth, tenant lifecycle, RBAC and directory routes land in later PRs.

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

export { app, config, pool };
