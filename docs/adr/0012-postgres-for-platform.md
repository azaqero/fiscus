# ADR-0012 — PostgreSQL for the platform backend

- Status: Accepted
- Date: 2026-12-11

## Context

The platform backend (Change A) needs a relational database. On the target
runtime (Node 26) `better-sqlite3` fails to build, Drizzle 0.36 has no
`node:sqlite` driver, and `node:sqlite` is synchronous. A local PostgreSQL 18
instance is available, and production is expected to be Postgres. An async data
layer is desirable for the backend.

## Decision

Use **PostgreSQL via node-postgres (`pg`)** now:

- Async query layer: `Pool` for the server, `Client` for tests.
- App-generated UUIDs; `TIMESTAMPTZ`; real foreign keys with `ON DELETE
  CASCADE`; `UNIQUE` constraints and indexes.
- Idempotent DDL applied at startup; a versioned migration runner comes later.
- Tests run against a throwaway schema (`test_<rand>`) in the dev database and
  drop it afterward.
- Connection via `PLATFORM_DB_URL` (default
  `postgres://fiscus:fiscus@localhost:5432/fiscus`).

## Consequences

- Same engine in dev, test and prod; no dialect split.
- Requires a reachable Postgres and `PLATFORM_DB_URL`; tests need a role with
  `CREATE SCHEMA`.
- Async everywhere; no native build step.

## Alternatives considered

- **`better-sqlite3`** — rejected: does not build on Node 26.
- **`node:sqlite`** — rejected: synchronous; would need async wrappers and a
  later port.
- **Drizzle ORM** — rejected: no `node:sqlite` driver; extra abstraction not
  needed.
- **SQLite now / Postgres later** — rejected: a local Postgres is available now.

## References

- `openspec/changes/platform-operator-backend/design.md`
- `platform/src/db/`
