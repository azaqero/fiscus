# ADR-0005 — The blueprint is not the only contract source

- Status: Accepted
- Date: 2026-12-10

## Context

`cardano-init`'s golden rule says the CIP-57 blueprint is the on-chain →
off-chain contract. That held for the gift-card example because both of its
validators were built in `on-chain/`. Our design changes that:

- treasury, vesting and settings validators come **precompiled with the npm
  package** `@contracts-library/meshjs`, not from `on-chain/`;
- the only validator built here is `disbursement_receipt`.

So `blueprint/plutus.json` describes a subset of the protocol.

## Decision

Keep the blueprint as the contract for **project-owned** validators only, and
consume library validators from the npm package through its builders
(`smartWalletScript`, `vestingScript`, `settingsTypedScript`, …). Do not copy
library scripts into the blueprint.

## Consequences

- `just build` stays valid: the on-chain component builds the receipt policy and
  copies `plutus.json`; the off-chain component bundles library scripts from the
  package.
- The off-chain code must import the **same version** of the library the
  validators were compiled from; version drift is a correctness risk
  (see ADR-0006).
- Blueprint-driven tooling (e.g. a generic explorer) will not see treasury or
  vesting; that is expected and documented.
- Reuse must be disclosed (see the README "Reused tooling" section).

## Alternatives considered

- **Recompile library validators in `on-chain/`** to own the blueprint. Rejected:
  duplicates upstream code, breaks the "reuse the tool" story, and adds build
  nuance for no product value.
- **Ship an extra combined blueprint.** No consumer needs it; rejected as noise.

## References

- `.atl`/`AGENTS.md` golden rules 1–2
- `off-chain/scripts/bundle-blueprint.mjs`
