import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

import { applyMigrations } from "../src/db/client.js";
import * as schema from "../src/db/schema.js";

const url =
  process.env.PLATFORM_TEST_DB_URL ?? "postgres://fiscus:fiscus@localhost:5432/fiscus";
const migrationsDir = fileURLToPath(new URL("../src/db/migrations", import.meta.url));

export interface TestDb {
  client: pg.Client;
  db: NodePgDatabase<typeof schema>;
  schemaName: string;
}

export async function setupTestDb(): Promise<TestDb> {
  const schemaName = `test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(`CREATE SCHEMA ${schemaName}`);
  await client.query(`SET search_path TO ${schemaName}`);
  await applyMigrations(client, migrationsDir);
  const db = drizzle(client, { schema });
  return { client, db, schemaName };
}

export async function teardownTestDb(ctx: TestDb): Promise<void> {
  await ctx.client.query(`DROP SCHEMA IF EXISTS ${ctx.schemaName} CASCADE`);
  await ctx.client.end();
}
