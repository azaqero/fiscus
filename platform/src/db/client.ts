import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

import * as schema from "./schema.js";

export const DEFAULT_DB_URL = "postgres://fiscus:fiscus@localhost:5432/fiscus";

export type PlatformDb = NodePgDatabase<typeof schema>;

export function createPool(connectionString?: string): pg.Pool {
  return new pg.Pool({
    connectionString: connectionString ?? process.env.PLATFORM_DB_URL ?? DEFAULT_DB_URL,
  });
}

export function createDb(client: pg.Pool | pg.Client): PlatformDb {
  return drizzle(client, { schema });
}

async function execStatements(client: pg.Client, sql: string): Promise<void> {
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) await client.query(statement);
  }
}

/**
 * Apply drizzle-kit migrations from `folder`, tracking applied files in
 * `_migrations`. Works on a Pool (server) or a Client (tests). Idempotent.
 */
export async function applyMigrations(
  target: pg.Pool | pg.Client,
  folder: string,
): Promise<void> {
  const client = target instanceof pg.Pool ? await target.connect() : target;
  try {
    await client.query(
      "CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const files = readdirSync(folder)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files) {
      const { rows } = await client.query("SELECT 1 FROM _migrations WHERE name = $1", [file]);
      if (rows[0]) continue;
      await execStatements(client, readFileSync(join(folder, file), "utf-8"));
      await client.query("INSERT INTO _migrations (name) VALUES ($1)", [file]);
    }
  } finally {
    if (target instanceof pg.Pool) (client as pg.PoolClient).release();
  }
}
