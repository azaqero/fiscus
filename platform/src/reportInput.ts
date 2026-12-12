import {
  asOf,
  listEvents,
  refreshFromSource,
  type ChainEvent,
  type ChainSource,
} from "./cache.js";
import type { PlatformDb } from "./db/client.js";

export interface ReportInput {
  events: ChainEvent[];
  asOf: { slot: number | null; syncedAt: string | null };
}

/**
 * Cache-first report input. On a miss, fill from the chain once; a chain failure
 * keeps the cached view (possibly empty) so a read never fails because the
 * provider is briefly unreachable. The explicit refresh endpoint is what
 * surfaces the error.
 */
export async function reportInput(
  db: PlatformDb,
  tenantId: string,
  source: ChainSource | null,
): Promise<ReportInput> {
  let events = await listEvents(db, tenantId);
  if (events.length === 0 && source) {
    try {
      await refreshFromSource(db, tenantId, source);
      events = await listEvents(db, tenantId);
    } catch {
      // Keep the cached (empty) view; see the refresh endpoint for the error.
    }
  }
  return { events, asOf: await asOf(db, tenantId) };
}
