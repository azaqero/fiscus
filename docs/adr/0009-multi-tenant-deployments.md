# ADR-0009 — Multi-tenant: one codebase, one deployment per customer

- Status: Accepted (design); onboarding automation lands with T3
- Date: 2026-12-10

## Context

Fiscus is sold per customer (a team, DAO or foundation). Each customer needs its
own treasury, policy, auditor and — because parameters are compiled into the
script hashes — its own script instances. Regenerating the project per customer
would fork the code and make upgrades impossible.

The addressable alternative is: **the code is the product; each customer is a
deployment**.

## Decision

- One repository, one codebase. Per customer we run an **onboarding** that
  deploys a fresh set of instances and records them in
  `deployments/<tenant>.json` (public: addresses, policy ids, parameters; no
  secrets).
- The onboarding is a **numbered, ordered, resumable sequence**:
  1. `settings` — typed Settings holding `WalletConfig` (members, threshold);
  2. `wallet` — treasury NFT (seed UTxO, admin, token name). The two spender
     scripts are **registered in this same transaction** (their hashes are part
     of the initial wallet datum);
  3. `spenders` — derivation step: record the spender hashes/addresses (no
     transaction of its own);
  4. `receipt` — derivation step: compute and record the receipt policy id from
     the treasury hash, auditor and categories (no deployment transaction: a
     Plutus policy is attached to each mint);
  5. `done` — final verification.
  Only `settings` and `wallet` submit transactions; the rest derive and record.
- Each step refuses to run before its predecessor, is idempotent on resume, and
  records its transaction hash in the deployment file. `--dry-run` computes and
  prints every hash/address without sending anything.
- Parameters are never hardcoded: the CLI reads the deployment config; secrets
  stay in `.env.local`.
- `vesting` is **global** (the library's script has no parameters). Tenancy is
  logical: the app filters streams by `locker` (the customer's treasury/admin).
  The contract guarantees that only `beneficiary` can claim, and its remainder
  rules are anti-merge, so two customers sharing a beneficiary cannot combine
  streams.
- Changing a parameter is an operational action, not a code change:
  members/threshold via Settings propose/apply; cap/allowlist by deploying a new
  spender instance and swapping it with `UpdatePermissions`; auditor/categories
  by deploying a new receipt policy (old receipts stay valid).

## Consequences

- Selling to N customers does not fork the product; it produces N deployment
  records.
- The frontend is one app resolving a tenant to its deployment record.
- Onboarding must handle partial failure: resume, never duplicate.
- A shared vesting address means a bad index can show another tenant's streams;
  the resolver must filter by the tenant's treasury/admin credential.
- Strict on-chain isolation per customer would require parameterising the
  vesting script (new code) — out of MVP scope, recorded here as a known limit.
- Upgrading existing customers' contracts is future work (contracts-library
  upgradeability module).

## Alternatives considered

- **Fork the project per customer.** Rejected: code drift, no upgrades, no
  shared fixes.
- **One global instance with tenant tags.** Rejected: contracts-library scripts
  have no tenant concept; a shared treasury would be a security nightmare.
- **One shared vesting instance restyled per tenant.** Rejected for the same
  reason as above, with the tenancy caveat documented instead.

## References

- `docs/adr/0004-treasury-policy-composition.md`
- `docs/adr/0002-disbursement-receipts.md`
- `spec/treasury.md`, `spec/vesting.md`
