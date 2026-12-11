import pg from "pg";

import { SCHEMA_SQL } from "./schema.js";

export const DEFAULT_DB_URL = "postgres://fiscus:fiscus@localhost:5432/fiscus";

/** Minimal query surface shared by Pool and Client (both are async). */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export function createPool(connectionString?: string): pg.Pool {
  return new pg.Pool({
    connectionString: connectionString ?? process.env.PLATFORM_DB_URL ?? DEFAULT_DB_URL,
  });
}

/** Apply the idempotent schema. */
export async function applySchema(db: Queryable): Promise<void> {
  await db.query(SCHEMA_SQL);
}
