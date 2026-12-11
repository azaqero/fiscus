# ADR-0001 — Reuse contracts-library for the treasury and vesting

- Status: Accepted
- Date: 2026-12-10
- Deciders: team (hackathon)

## Context

The hackathon scores "Tools" — using `cardano-init` and `contracts-library` —
and "Security". Writing a multisig treasury and a vesting schedule from scratch
in three days would add unaudited, untested on-chain logic.

`@contracts-library/meshjs@0.2.0` ships **precompiled** validators plus Mesh
builders for:
- `smart_wallet` (one-shot NFT wallet, M-of-N floor from a typed Settings UTxO,
  delegated withdraw-0 spender/depositor scripts, mutable state in the datum);
- `vesting` (linear schedule with `Claim`/`Cancel`);
- `settings` (already used by the scaffold for pause).

The Aiken dependency `input-output-hk/contracts-library-aiken` is pinned at
`v0.1.0` and is used only for shared **types** (e.g. `SettingsDatum`).

## Decision

Fiscus reuses contracts-library validators for the treasury (`smart_wallet`) and
for salary/grant streams (`vesting`). We add **no** custom treasury or vesting
validator.

## Consequences

- Minimal new on-chain attack surface; the risky logic is a documented, tested
  library (beta, unaudited — disclosed).
- Reused tooling must be **explicitly disclosed** in the README and not claimed
  as original (see ADR-0005).
- Library behaviour constrains the product (e.g. the cap is lovelace-only, the
  cliff is modeled by `start_time`); see ADR-0003 and ADR-0004.
- Aiken and npm versions of the library must move together; today they are
  `0.1.0` vs `0.2.0` (open — see ADR-0006).

## Alternatives considered

- **Write our own treasury/vesting validators.** More "original" code, but a
  large security and time risk, and it contradicts the scoring for tool reuse.
- **Contracts-library via a third-party wrapper only.** Rejected: the library
  itself is the intended tool.

## References

- `spec/treasury.md`, `spec/vesting.md`
- `off-chain/node_modules/@contracts-library/meshjs/dist/smart_wallet`,
  `.../dist/vesting`
