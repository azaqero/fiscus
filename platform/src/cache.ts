import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import { chainEvents } from "./db/schema.js";

export interface ChainEvent {
  txHash: string;
  outputIndex: number;
  kind: string;
  address?: string | null;
  category?: string | null;
  amount: string;
  /** Real treasury outflow for this event; null when not derivable. */
  outflowAmount?: string | null;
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
  db: PlatformDb,
  tenantId: string,
  events: ChainEvent[],
): Promise<void> {
  const now = new Date().toISOString();
  for (const e of events) {
    await db
      .insert(chainEvents)
      .values({
        id: randomUUID(),
        tenantId,
        txHash: e.txHash,
        outputIndex: e.outputIndex,
        kind: e.kind,
        address: e.address ?? null,
        category: e.category ?? null,
        amount: e.amount,
        outflowAmount: e.outflowAmount ?? null,
        assetUnit: e.assetUnit,
        slot: e.slot ?? null,
        blockTime: e.blockTime ?? null,
        source: "chain",
        lastSyncedAt: now,
      })
      .onConflictDoUpdate({
        target: [chainEvents.tenantId, chainEvents.txHash, chainEvents.outputIndex],
        set: {
          kind: e.kind,
          address: e.address ?? null,
          category: e.category ?? null,
          amount: e.amount,
          outflowAmount: e.outflowAmount ?? null,
          assetUnit: e.assetUnit,
          slot: e.slot ?? null,
          blockTime: e.blockTime ?? null,
          lastSyncedAt: now,
        },
      });
  }
}

export async function listEvents(db: PlatformDb, tenantId: string): Promise<ChainEvent[]> {
  const rows = await db
    .select()
    .from(chainEvents)
    .where(eq(chainEvents.tenantId, tenantId))
    .orderBy(chainEvents.slot);
  return rows.map((r) => ({
    txHash: r.txHash,
    outputIndex: r.outputIndex,
    kind: r.kind,
    address: r.address,
    category: r.category,
    amount: r.amount,
    outflowAmount: r.outflowAmount,
    assetUnit: r.assetUnit,
    slot: r.slot,
    blockTime: r.blockTime,
  }));
}

export async function asOf(
  db: PlatformDb,
  tenantId: string,
): Promise<{ slot: number | null; syncedAt: string | null }> {
  const result = await db.execute(
    sql`select max(slot) as slot, max(last_synced_at) as synced_at from chain_events where tenant_id = ${tenantId}`,
  );
  const row = (result.rows[0] ?? {}) as { slot: number | null; synced_at: string | null };
  return { slot: row.slot ?? null, syncedAt: row.synced_at ?? null };
}

/** Refresh the cache for a tenant from a chain source. */
export async function refreshFromSource(
  db: PlatformDb,
  tenantId: string,
  source: ChainSource,
): Promise<number> {
  const events = await source.fetchEvents(tenantId);
  await upsertEvents(db, tenantId, events);
  return events.length;
}
