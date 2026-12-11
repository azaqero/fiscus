# Tasks: Platform Operator Backend

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | ~1,450–2,000 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | PR0 core → PR1 foundation → PR2 auth+rbac → PR3 lifecycle → PR4 directory → PR5 tests/docs |
| Delivery strategy | ask-on-risk |
| Chain strategy | stacked-to-main |

Decision needed before apply: No
Chained PRs recommended: Yes
Chain strategy: stacked-to-main
400-line budget risk: High

### Suggested Work Units

| Unit | Goal | Likely PR | Notes |
|------|------|-----------|-------|
| 0 | Extract `core/` shared package (chain + roles) | PR 0 | base `main` |
| 1 | Platform scaffold + DB schema/migrations | PR 1 | base PR 0 |
| 2 | CIP-30 auth + RBAC guards + audit | PR 2 | base PR 1 |
| 3 | Tenant lifecycle + two-phase onboarding | PR 3 | base PR 2 |
| 4 | Address directory + PII serializer | PR 4 | base PR 3 |
| 5 | Tests + ADR/README | PR 5 | base PR 4 |

## Phase 0: Shared Core (PR0)

- [x] 0.1 Create `core/` package `@fiscus/core` (package.json, tsconfig)
- [x] 0.2 Move browser-safe modules (api, treasury, vesting, receipt, spendState)
- [x] 0.3 Create `core/src/roles.ts`: role catalog + capability/UI/report matrices
- [x] 0.4 Split `Deployment` types from Node fs into `core/src/types.ts`
- [x] 0.5 `off-chain` + `frontend/lib/chain.ts` import `core`
- [x] 0.6 `just test-off-chain` green

## Phase 1: Foundation (PR1)

- [x] 1.1 Create `platform/package.json` + deps (hono, @hono/node-server, pg, `@fiscus/core`)
- [x] 1.2 Create `platform/src/db/schema.ts` with all tables
- [x] 1.3 Create reversible migrations in `platform/src/db/migrations/`
- [ ] 1.4 Expose `newDeployment`/status helpers from `core`
- [x] 1.5 Config/env loader (`PLATFORM_BACKEND`, DB URL, operator allowlist)

## Phase 2: Auth + RBAC (PR2, test-first)

- [x] 2.1 RED: auth — allowlist accept/reject, bad signature
- [x] 2.2 Create `platform/src/auth.ts`: nonce, `signData` verify, session cookie
- [x] 2.3 RED: guards — auditor cannot execute, support cannot create
- [x] 2.4 Create `platform/src/rbac.ts`: catalog from `core`, `requireCapability`, assignment
- [ ] 2.5 Write `audit_log` on auth and role changes

## Phase 3: Lifecycle + Onboarding (PR3, test-first)

- [ ] 3.1 RED: create/seed Owner, duplicate 409, reassign rejected
- [x] 3.2 Create `platform/src/tenants.ts`: create/provision/edit/suspend/archive
- [x] 3.3 Gate archive on `closed_on_chain_at`
- [x] 3.4 Refactor onboarding (in `core`): split unsigned build vs submit — platform flow uses new core helpers (`buildUnsignedTx`, onboarding parts); the off-chain CLI keeps its own loop
- [x] 3.5 Provision returns unsigned tx; submit accepts Owner-signed tx

## Phase 4: Address Directory (PR4, test-first)

- [x] 4.1 RED: PII (treasurer name-only, owner full), tenant isolation
- [x] 4.2 Create `platform/src/directory.ts`: CRUD by name + name resolution
- [x] 4.3 PII serializer by role; per-tenant scoping

## Phase 5: Verification + Docs (PR5)

- [x] 5.1 Unit: guards, PII, status transitions (Vitest)
- [x] 5.2 Integration: auth/lifecycle/directory (Postgres test schema)
- [x] 5.3 Contract: unsigned→submit on devnet — verified manually on Yaci (settings + wallet mint, Owner-signed via `signTx`); scripted test pending
- [x] 5.4 ADR-0011 + README hybrid-future note
