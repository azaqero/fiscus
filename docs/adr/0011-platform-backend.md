# ADR-0011 — Platform operator backend

- Status: Accepted (design); two-phase onboarding pending
- Date: 2026-12-11

## Context

Fiscus needs a backend so a **Platform Operator** can provision and manage
organization tenants, and so roles, audit and a contact directory exist outside
the CLI. It shares chain logic and the role model with the CLI and the dApp.

## Decision

A **Hono** service in `platform/`:

- Uses the shared **`@fiscus/core`** package for chain reads and the role
  contract (catalog, capability/UI/report matrices). No cross-component source
  imports (AGENTS golden rule 5).
- Persists to **PostgreSQL** via `node-postgres`, behind async repositories
  (ADR-0012).
- Auth: **CIP-30 challenge-response** — a server nonce the wallet signs; the
  backend verifies with MeshJS `checkSignature`, derives the key hash and issues
  an httpOnly session cookie. Operators come from the DB/allowlist; tenant users
  from `role_assignments`.
- RBAC: capability guards driven by `@fiscus/core` (`hasCapability`), additive
  across a user's roles.
- Audit: every operator/role/tenant/permission change writes `audit_log`.
- Directory: per-tenant contact records with role-filtered PII (full contact for
  Owner + Payroll only).
- **Two-phase onboarding** (designed, pending): the operator builds an unsigned
  transaction, the Owner signs it with a CIP-30 wallet, the backend submits.
  The operator never holds tenant keys.
- **Hybrid** (DB role source of truth → on-chain mirror) is a documented future,
  not implemented.

## Consequences

- Nonce and session stores are in-memory for the MVP; move to Redis/DB for
  horizontal scale.
- Requires a reachable Postgres (`PLATFORM_DB_URL`).
- Tenant lifecycle (create/suspend/archive with on-chain-close gate) and
  directory are live; on-chain provisioning is the remaining piece.

## Alternatives considered

- **Extend the CLI only** — rejected: needed a multi-tenant, authenticated API.
- **Other frameworks** (Express/Fastify) — viable; chose Hono for a light,
  TS-first surface.
- **Store roles on-chain now** — deferred; DB + audit first, mirror later.

## References

- `openspec/changes/platform-operator-backend/`
- `spec/roles.md`
- `docs/adr/0012-postgres-for-platform.md`
