# Design: Reporting

## Technical Approach

Add a derived **chain cache** to the platform DB (Change A) and read-only report
endpoints that compose cached events with directory metadata. Reads are
cache-first with lazy fill and forced refresh; the chain stays the source of
truth. Exports render server-side from the same `ReportModel` used on screen.
Role filtering reuses Change A RBAC and the `spec/roles.md` matrix.

## Architecture Decisions

| Decision | Alternatives | Choice / Rationale |
|----------|--------------|--------------------|
| Cache placement | separate service; read chain per request | **In platform DB, reusable** by reports and future flows |
| Refresh | lazy only; background only | **Lazy fill + explicit refresh + optional background sync** |
| Event identity | autoincrement only | **`unique(tenant, tx_hash, output_index)`**, idempotent upsert |
| Mutable state | cache like events | **`cache_state` with TTL** (period usage, balances) |
| Report generation | persisted report tables | **On-the-fly from cache + DB** (no stale report store) |
| Export | client-side only | **Server-side CSV/PDF from the same model** (parity) |
| PDF engine | headless browser | **Lightweight server PDF lib** (small footprint) |

## Data Model

```
chain_events(
  id, tenant_id FK, kind, tx_hash, output_index,
  address, category, amount, asset_unit,
  slot, block_time, source, raw_json, last_synced_at,
  UNIQUE(tenant_id, tx_hash, output_index)
)
cache_state(
  tenant_id FK, key, value_json, slot, last_synced_at, ttl_ms,
  PRIMARY KEY(tenant_id, key)
)
-- No report table: reports are computed from cache + directory.
```

## Data Flow

```
GET /reports/:type ──▶ rbac guard ──▶ cache lookup
                                     │ hit ─▶ compose with directory names
                                     └ miss ─▶ read chain (off-chain lib) ─▶ upsert
        ┌───────────────────────────────────────────┤
        ▼                                           ▼
   ReportModel { rows, totals, asOf } ──▶ screen | CSV | PDF (same model)

POST /reports/:type/refresh ──▶ re-read chain ──▶ upsert cache_state + events
```

Mutable keys (`periodUsage`, balances) use `ttl_ms`; immutable events
(receipts, outflows) cache indefinitely until a refresh.

## Interfaces / Contracts

```ts
type ReportType = "audit" | "payroll" | "budget" | "grants" | "cashflow";

type ReportModel = {
  type: ReportType;
  rows: ReportRow[];
  totals: Record<string, string>;   // decimal strings
  asOf: { slot: number; syncedAt: string };
};

GET  /tenants/:id/reports/:type?from&to&payee&category → ReportModel
POST /tenants/:id/reports/:type/refresh → { updated: number }
GET  /tenants/:id/reports/:type/export?format=csv|pdf&...filters → file
GET  /tenants/:id/reports → available types for the active role
```

Report permission map from the `@fiscus/core` `REPORT_ACCESS` matrix:
owner→all; auditor→audit; treasurer→cashflow,budget,payroll;
payroll→payroll,grants; signer→budget,audit (read); funder→audit,cashflow
(read); beneficiary→own history only.

## File Changes

| File | Action | Description |
|------|--------|-------------|
| `platform/src/cache.ts` | Create | chain_events/cache_state, lazy fill, refresh |
| `platform/src/reports.ts` | Create | report models + role filtering |
| `platform/src/export.ts` | Create | CSV + PDF from `ReportModel` |
| `platform/src/db/schema.ts` | Modify | add cache tables |
| `platform/src/db/migrations/` | Modify | new migration |
| `frontend/app/(app)/reports/*` | Create | report screens + export buttons |
| `@fiscus/core` | Consume | Reuse stream/receipt reads + `REPORT_ACCESS` matrix (from PR0) |

## Testing Strategy

| Layer | What | Approach |
|-------|------|----------|
| Unit | idempotent upsert, TTL, role filter map | Vitest |
| Integration | totals reconcile with receipts, export parity, cross-tenant | Vitest + Postgres test schema |
| Contract | lazy fill + refresh against devnet | Yaci |

## Migration / Rollout

Additive tables + read-only endpoints, feature-flagged. New migration is
reversible. Cache starts empty and fills lazily; no validator or flow changes.
Revert commits restore prior behavior.

## Open Questions

- [ ] PDF library choice (lightweight, server-side) and template sharing.
- [ ] Background sync cadence vs pure on-demand for the MVP.
- [ ] Confirm the report→role map against `spec/roles.md` before apply.
