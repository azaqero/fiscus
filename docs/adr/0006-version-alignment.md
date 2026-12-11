# ADR-0006 — contracts-library version alignment (open)

- Status: Accepted (Option 2) — executed 2026-12-10
- Date: 2026-12-10

## Context

Two artifacts of the same library are pinned differently:

| Artifact | Version | Used for |
|---|---|---|
| `input-output-hk/contracts-library-aiken` (Aiken) | `v0.1.0` | shared types only (e.g. `SettingsDatum`) |
| `@contracts-library/meshjs` (npm) | `0.2.0` | precompiled validators + Mesh builders |

`AGENTS.md` says both must be bumped together. They are not aligned today, and
the Aiken dependency no longer provides validator logic to us — only types.

## Decision

**Option 2 — remove the Aiken dependency — accepted and executed (2026-12-10).**

Rationale: after the gift-card example was removed, the only users of
`contracts-library-aiken` were `lib/helpers.ak` (test mocks) and
`lib/protocol_settings.ak` (pause Settings reader), both dead code. The MVP does
not use pause. Deleting them and dropping the dependency leaves exactly one
library version to track (the npm package that ships the validators).

Important distinction: the **Aiken language/compiler stays**. `receipt.ak` is
still compiled by `aiken build` into the blueprint; only the third-party Aiken
*library* dependency was removed.

Options considered:

1. **Bump the Aiken dep to `v0.2.0`** to match npm and the documented rule.
   Risk: upstream 0.2.0 may change type shapes used by `lib/helpers.ak`.
2. **Drop the Aiken dependency** and inline the tiny `SettingsDatum` shape (or
   stop needing it) so only the npm version matters.
3. **Leave as is** and document the skew as intentional (types only).
4. **Remove the Aiken dependency entirely.** After dropping the gift-card
   example, `lib/helpers.ak` and `lib/protocol_settings.ak` are dead weight (the
   treasury/vesting never read the pause Settings). Deleting them and dropping
   `contracts-library-aiken` from `aiken.toml` leaves exactly one library
   version to track: the npm package that ships the validators. Cleanest
   resolution if pause is not part of the MVP.

Whichever we pick, the README must state the exact versions and the disclosure
that these are third-party components.

## Consequences

- One version to track: `@contracts-library/meshjs`. No Aiken/npm drift.
- `lib/` is gone; if pause is ever needed again, re-add the library (its
  `get_settings_datum` helper) or read the Settings datum inline.
- The blueprint still contains the project-owned receipt validator; treasury,
  vesting and settings remain precompiled in the npm package (ADR-0005).
- Evidence: `aiken check` green (12 tests), `just build` green after the change.

## References

- `on-chain/aiken.toml`
- `off-chain/package.json`
- `AGENTS.md` (Contracts-library section)
