# ADR-0004 — Treasury policy composition

- Status: Accepted (parameters set 2026-12-10)
- Date: 2026-12-10

## Context

The MVP needs a treasury whose rules are enforced on chain: an M-of-N floor, a
monthly cap, and a recipient allowlist. The library expresses each as a separate
piece:

- the floor (`WalletConfig { members, threshold }`) lives in a **typed Settings**
  UTxO read as a reference input by the wallet spend validator;
- the monthly cap is the delegated withdraw-0 script
  `lovelace_spending_period_limit { interval, max_spend }`;
- the allowlist is `full_recipient_allow_list { allowed }`;
- every delegated script must be invoked and must approve on each spend; stateful
  ones keep their state inside the wallet datum's `spenders` map.

## Decision

Compose them:

- Settings instance (typed) holds `WalletConfig` with 2-of-3 members.
- Wallet datum `spenders = [period-limit script, recipient-allowlist script]`,
  each with its own `Data` (period state / empty config).
- `depositors = []` for the MVP (no deposit policy).

Because the period-limit script validates **time**, every treasury spend must set
`valid_from` and `valid_until` to finite values inside the same 30-day bucket;
otherwise validation fails even if the amount is small.

## Consequences

- The cap is **lovelace only**. Token-level caps exist in the library but are
  not configured (out of MVP scope).
- The cap is cumulative across the period, not per transaction.
- The period buckets are anchored to fixed multiples of `interval` (POSIX ms), so
  the window does not slide; tests must pin `valid_from`/`valid_until`
  accordingly.
- Changing the allowed list or the cap means deploying a **new** spender script
  instance and swapping it via `UpdatePermissions` (parameters are part of the
  script hash). This is a real operational cost, not a runtime edit.
- The floor is independent of the spenders: both must pass.

## Parameters (demo)

- **interval:** 300_000 ms (5 minutes). The 30-day production value is the same
  parameter; only the demo makes the bucket observable.
- **max_spend:** 50 ADA (50_000_000 lovelace), so an over-cap attempt is cheap to
  reproduce several times.
- **floor:** 2-of-3; the three member key hashes come from three test keys
  (distinct hashes; the demo wallet may be one of them).
- **allowlist:** to be filled at deploy with the demo payout addresses.
- **receipt categories:** `payroll`, `grant`, `contractor`, `recovery`, `bonus`
  (see ADR-0008).

Reminder: these parameters are part of each script's hash. Changing the cap or
the allowlist later means deploying new spender scripts and swapping them with
`UpdatePermissions`; changing categories means a new receipt policy.

## Alternatives considered

- **Flat cap per transaction** (`lovelace_spending_limit`). Simpler but not
  "monthly"; rejected as the product story.
- **Deny list** instead of allow list. Weaker control for a treasury; rejected.

## References

- `spec/treasury.md`
- `contracts_library/smart_wallet/withdrawal_scripts/`
