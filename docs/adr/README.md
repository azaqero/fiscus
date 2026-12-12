# Architecture Decision Records

Engineering decisions for Fiscus, one file per decision, with the context, the
choice, the consequences and the alternatives that were rejected. Read these
before changing an architecture-level behaviour; add a new ADR instead of
rewriting history (supersede old ones explicitly).

## Index

| ADR | Title | Status |
|---|---|---|
| [0001](0001-reuse-contracts-library.md) | Reuse contracts-library for the treasury and vesting | Accepted |
| [0002](0002-disbursement-receipts.md) | On-chain disbursement receipts | Accepted |
| [0003](0003-cliff-as-start-time.md) | Model the cliff as vesting `start_time` | Accepted |
| [0004](0004-treasury-policy-composition.md) | Treasury policy composition | Accepted (parameters pending) |
| [0005](0005-blueprint-scope.md) | The blueprint is not the only contract source | Accepted |
| [0006](0006-version-alignment.md) | contracts-library version alignment | Proposed / open |
| [0007](0007-accounting-model.md) | Accounting model: per-source cap and enforced categories | Accepted |
| [0008](0008-bonus-payouts.md) | Bonus payouts: category now, dedicated pot later | Accepted (category); pot deferred |
| [0009](0009-multi-tenant-deployments.md) | Multi-tenant: one codebase, one deployment per customer | Accepted (design) |
| [0010](0010-frontend-dapp.md) | Frontend dApp: local-first Next.js, CIP-30 read + claim + deposit | Accepted (demo runner retired) |
| [0011](0011-platform-backend.md) | Platform operator backend: Hono, CIP-30 auth, RBAC, directory | Accepted (onboarding pending) |
| [0012](0012-postgres-for-platform.md) | PostgreSQL + Drizzle ORM for the platform backend | Accepted |
| [0013](0013-wallet-connect-vs-sign-in.md) | Wallet connect vs sign-in: two mechanisms, one entry point | Accepted |
| [0014](0014-approvals-queue.md) | Approvals queue for M-of-N treasury transactions | Accepted (phase 1) |
| [0015](0015-billing-model.md) | Billing model: hybrid subscription, on-chain settlement, period-TWAP USD valuation | Accepted (MVP implemented); CLI/waiver/multi-asset pending |

## Convention

- Filename: `NNNN-short-title.md`.
- Sections: Status, Context, Decision, Consequences, Alternatives considered,
  References.
- Status values: `Proposed`, `Accepted`, `Superseded by ADR-NNNN`, `Deprecated`.
- Technical documents in this repo are written in English.
