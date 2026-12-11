# Tasks: Reporting

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | ~650–950 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | PR1 cache → PR2 reports → PR3 export → PR4 frontend → PR5 tests/docs |
| Delivery strategy | ask-on-risk |
| Chain strategy | stacked-to-main (reuse) |

Decision needed before apply: No
Chained PRs recommended: Yes
Chain strategy: stacked-to-main
400-line budget risk: High

### Suggested Work Units

| Unit | Goal | Likely PR | Notes |
|------|------|-----------|-------|
| 1 | Chain cache: schema, migration, lazy fill, refresh, TTL | PR 1 | base `main` |
| 2 | Report models + role filtering (5 reports) | PR 2 | base PR 1 |
| 3 | CSV/PDF export from the same model | PR 3 | base PR 2 |
| 4 | Frontend report screens + refresh/export | PR 4 | base PR 3 |
| 5 | Integration/contract tests + docs | PR 5 | base PR 4 |

## Phase 1: Chain Cache (test-first)

- [ ] 1.1 RED: idempotent upsert, duplicate rejected, TTL refresh, as-of
- [x] 1.2 Add `chain_events` + `cache_state` to `platform/src/db/schema.ts`
- [x] 1.3 Create reversible migration in `platform/src/db/migrations/`
- [x] 1.4 Create `platform/src/cache.ts`: cache-first, lazy fill, forced refresh — lazy fill lives in `server.ts`; `cache_state` TTL still pending
- [x] 1.5 Reorg re-sync by `tx_hash + output_index`

## Phase 2: Reports (test-first)

- [ ] 2.1 RED: role filter map (from `@fiscus/core` `REPORT_ACCESS`), beneficiary own-only, cross-tenant
- [x] 2.2 Create `platform/src/reports.ts`: `ReportModel` + 5 report builders
- [ ] 2.3 Compose cache + directory names; totals reconcile with receipts
- [x] 2.4 Expose `GET /reports`, `GET /reports/:type`, `POST /reports/:type/refresh`

## Phase 3: Export

- [x] 3.1 Create `platform/src/export.ts`: CSV from `ReportModel`
- [ ] 3.2 Add server-side PDF rendering from the same model
- [ ] 3.3 `GET /reports/:type/export?format=csv|pdf` honors identical filters

## Phase 4: Frontend

- [ ] 4.1 Create `frontend/app/(app)/reports/[type]/page.tsx`
- [ ] 4.2 Add as-of marker, refresh button, export (CSV/PDF) actions
- [ ] 4.3 Gate report nav by role via `role-views` map (Change B)

## Phase 5: Tests + Docs

- [ ] 5.1 Integration: totals vs receipts, export parity, cross-tenant (Postgres test schema)
- [ ] 5.2 Contract: lazy fill + refresh against devnet
- [x] 5.3 Update README/roles note on reports and cache behavior — platform README section documents cache/lazy fill/refresh and the real chain source
