# Design: Platform Operator Backend

## Technical Approach

A new Node service (`platform/`) sits beside `off-chain/`. First we extract the
shared browser-safe logic into a new **`core/`** package (`@fiscus/core`) that
`off-chain/`, `frontend/`, and `platform/` all depend on — for both the chain
adapters and the **shared role contract** (catalog + capability/UI/report
matrices) — so no component imports another's *source* (AGENTS golden rule 5)
and logic/roles stay single-sourced. The service owns authentication, RBAC,
tenant lifecycle, and the contact directory backed by a relational DB;
deployment records remain git-tracked JSON and are indexed by the DB. Onboarding
becomes two-phase: the service builds an **unsigned** transaction, the Owner
signs it with a CIP-30 wallet, and the service submits the signed transaction.

## Architecture Decisions

| Decision | Alternatives | Choice / Rationale |
|----------|--------------|--------------------|
| Service location | Extend `off-chain/`; bespoke server | **New `platform/`** as its own package. Keeps `off-chain` browser-safe and CLI-focused. |
| Shared chain logic | platform imports off-chain source; duplicate | **Extract `core/` (`@fiscus/core`)**: shared chain modules + role contract; off-chain/frontend/platform consume it. No cross-component source imports (AGENTS rule 5). |
| Persistence | JSON only; SQLite; Drizzle | **PostgreSQL (node-postgres)** with async repositories. Same engine in dev/test/prod; no native build. |
| Auth | Email/password; API key | **CIP-30 challenge-response**: nonce + `signData` + signature verify; signed session cookie. No passwords. |
| Roles source of truth | On-chain; hybrid | **DB now** + audit log; hybrid DB→chain mirror documented as future (ADR). |
| On-chain user signature | Operator-held tenant key; Owner runs CLI | **Operator builds unsigned tx, Owner signs via CIP-30, service submits.** No tenant keys server-side. |
| Tenant lifecycle destructive ops | Hard delete; ignore | **Soft status** `active/suspended/archived`; archive gated on recorded on-chain close. |

## Data Model

```
operators(id, wallet_key_hash UNIQUE, role, active, created_at)
tenants(id, name UNIQUE, network, owner_key_hash, status,
        deployment_path, created_at, status_actor, status_at, closed_on_chain_at)
role_assignments(id, tenant_id FK, subject_key_hash, role,
        granted_by, granted_at)              -- additive; unique(tenant,subject,role)
audit_log(id, tenant_id, actor, action, target, meta_json, at)
directory_people(id, tenant_id FK, display_name, email, entity,
        department, role_hint, created_by, updated_at)
directory_addresses(id, tenant_id FK, person_id FK, address, network, label)
```

## Data Flow

```
Operator wallet ──signData(nonce)──▶ platform auth ──session──▶ guards
                                                               │
POST /tenants ──▶ create tenant + seed Owner ──▶ deployment JSON + DB index
POST /tenants/:id/provision ──▶ build UNSIGNED tx (off-chain lib)
        │                                   │
        └──▶ Owner signs (CIP-30) ──▶ platform submits signed tx
Directory CRUD ──▶ DB ──▶ serialization filters PII by role
```

Status changes write `audit_log`; archive checks `closed_on_chain_at`.

## Interfaces / Contracts

- `POST /auth/nonce` → nonce; `POST /auth/login` (signature) → session.
- `POST /tenants`, `GET /tenants`, `PATCH /tenants/:id` (metadata only).
- `POST /tenants/:id/provision` → unsigned tx; `POST /tenants/:id/submit` →
  submits Owner-signed tx.
- `POST /tenants/:id/suspend`, `POST /tenants/:id/archive`.
- `GET/POST/PATCH /tenants/:id/directory` (search by name).
- `GET/POST/DELETE /tenants/:id/roles`.
- Guard middleware: `requireCapability(role, capability)` from `spec/roles.md`.
- PII serializer: full contact for `owner|payroll`, name-only otherwise.

## File Changes

| File | Action | Description |
|------|--------|-------------|
| `core/src/*` | Create | Browser-safe chain modules (api, treasury, vesting, receipt, spendState) |
| `core/src/types.ts` | Create | `Deployment` types (split from Node fs) |
| `core/src/roles.ts` | Create | Role catalog + capability/UI/report matrices (single source) |
| `off-chain/src/*` | Modify | Re-export shared modules from `core` |
| `frontend/lib/chain.ts` | Modify | Import from `core` |
| `platform/src/server.ts` | Create | HTTP bootstrap + middleware |
| `platform/src/auth.ts` | Create | CIP-30 nonce + signature verify + session |
| `platform/src/rbac.ts` | Create | role catalog, guards, assignment |
| `platform/src/tenants.ts` | Create | lifecycle + two-phase onboarding |
| `platform/src/directory.ts` | Create | directory CRUD + PII serializer |
| `platform/src/db/schema.ts` | Create | Postgres DDL + row types (pg) |
| `platform/src/db/migrations/` | Create | reversible migrations |
| `off-chain/src/deployment.ts` | Modify | expose `newDeployment`/status helpers |
| `off-chain/src/onboard.ts` | Modify | split build-unsigned vs sign-submit |
| `docs/adr/0011-platform-backend.md` | Create | decisions + hybrid future |
| `README.md` | Modify | hybrid-future note |

## Testing Strategy

| Layer | What | Approach |
|-------|------|----------|
| Unit | guards, PII filter, status transitions | Vitest |
| Integration | auth, tenant lifecycle, directory, DB | Vitest + Postgres test schema |
| Contract | unsigned-tx build + submit path | Devnet/Yaci |

## Migration / Rollout

Additive and feature-flagged (`PLATFORM_BACKEND=1`). DB migrations are
reversible. Existing CLI/deployments keep working; the service indexes them
without rewriting. No validator changes. Hybrid on-chain mirror is deferred.

## Open Questions

- [ ] Exact CIP-30 verify API in the installed MeshJS version (confirm
      `signData`/`checkSignature` surface before apply).
- [ ] Confirm unsigned-tx refactor of `onboard.ts` scope with devnet tests.
- [ ] Resolved: PostgreSQL (node-postgres) via local system PG; `PLATFORM_DB_URL`.
