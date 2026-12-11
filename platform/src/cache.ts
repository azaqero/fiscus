import { randomUUID } from "node:crypto";

import type { Queryable } from "./db/client.js";

export interface ChainEvent {
  txHash: string;
  outputIndex: number;
  kind: string;
  address?: string | null;
  category?: string | null;
  amount: string;
  assetUnit: string;
  slot?: number | null;
  blockTime?: string | null;
}

/** Populates the cache from chain. Wired later to @fiscus/core reads. */
export interface ChainSource {
  fetchEvents(tenantId: string): Promise<ChainEvent[]>;
}

/**
 * Idempotent upsert by (tenant, tx_hash, output_index). Safe to re-run; a
 * detected reorg is handled by re-reading and updating in place.
 */
export async function upsertEvents(
  db: Queryable,
  tenantId: string,
  events: ChainEvent[],
): Promise<void> {
  const now = new Date().toISOString();
  for (const e of events) {
    await db.query(
      `INSERT INTO chain_events
         (id, tenant_id, tx_hash, output_index, kind, address, category, amount, asset_unit, slot, block_time, source, last_synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'chain', $12)
       ON CONFLICT (tenant_id, tx_hash, output_index) DO UPDATE SET
         kind = EXCLUDED.kind,
         address = EXCLUDED.address,
         category = EXCLUDED.category,
         amount = EXCLUDED.amount,
         asset_unit = EXCLUDED.asset_unit,
         slot = EXCLUDED.slot,
         block_time = EXCLUDED.block_time,
         last_synced_at = EXCLUDED.last_synced_at`,
      [
        randomUUID(),
        tenantId,
        e.txHash,
        e.outputIndex,
        e.kind,
        e.address ?? null,
        e.category ?? null,
        e.amount,
        e.assetUnit,
        e.slot ?? null,
        e.blockTime ?? null,
        now,
      ],
    );
  }
}

export async function listEvents(db: Queryable, tenantId: string): Promise<ChainEvent[]> {
  const { rows } = await db.query(
    "SELECT tx_hash, output_index, kind, address, category, amount, asset_unit, slot, block_time FROM chain_events WHERE tenant_id = $1 ORDER BY slot NULLS LAST, tx_hash",
    [tenantId],
  );
  return rows.map((r) => ({
    txHash: r.tx_hash as string,
    outputIndex: r.output_index as number,
    kind: r.kind as string,
    address: (r.address as string | null) ?? null,
    category: (r.category as string | null) ?? null,
    amount: r.amount as string,
    assetUnit: r.asset_unit as string,
    slot: (r.slot as number | null) ?? null,
    blockTime: r.block_time ? String(r.block_time) : null,
  }));
}

export async function asOf(
  db: Queryable,
  tenantId: string,
): Promise<{ slot: number | null; syncedAt: string | null }> {
  const { rows } = await db.query(
    "SELECT MAX(slot) AS slot, MAX(last_synced_at) AS synced_at FROM chain_events WHERE tenant_id = $1",
    [tenantId],
  );
  const row = rows[0] as { slot: number | null; synced_at: string | null } | undefined;
  return { slot: row?.slot ?? null, syncedAt: row?.synced_at ? String(row.synced_at) : null };
}

/** Refresh the cache for a tenant from a chain source. */
export async function refreshFromSource(
  db: Queryable,
  tenantId: string,
  source: ChainSource,
): Promise<number> {
  const events = await source.fetchEvents(tenantId);
  await upsertEvents(db, tenantId, events);
  return events.length;
}
