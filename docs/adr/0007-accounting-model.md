# ADR-0007 — Accounting model: per-source cap and enforced categories

- Status: Accepted
- Date: 2026-12-10 (revised: shared-ledger option removed)

## Context

Two mechanisms exist and must not be confused:

- **Counting toward the monthly cap** — budget enforcement. The cap counter
  (`period`, `acc_spend`) lives inside the **treasury datum** and is updated by
  the treasury's period-limit spender script.
- **Receipts** — the audit trail. Every outflow mints a receipt with an enforced
  category (ADR-0002).

Money around a stream moves twice:

1. **Funding:** treasury -> vesting contract. This is a treasury outflow, so it
   counts toward the cap and mints a receipt.
2. **Claim / cancel:** vesting contract -> beneficiary / locker. The money is no
   longer in the treasury, so it does not count toward the cap, but it still
   mints a receipt.

## Decision

- The cap is enforced on **treasury outflows only** (direct payouts and stream
  funding).
- **All streams are funded from the treasury**, so every outflow originates in
  one place: the treasury. There is no second funding source.
- Every outflow (treasury or vesting) mints a receipt with an enforced category;
  the audit report aggregates receipts by category off-chain.
- Expense is recognised at **commitment** (funding), not at collection (claim).

## Why a shared counter is not used

Counting the claim as well would count the **same money twice**: it was already
counted when the treasury funded the stream. A shared cross-contract counter
would therefore be wrong for treasury-funded streams, and it would add global
mutable state and contention between concurrent payouts for no correctness gain.

## Consequences

- A reviewer must understand the model: the cap bounds commitments per period;
  claims are the collection of amounts already recognised.
- Nothing limits "claim velocity". This is acceptable while streams are funded
  up front, because the funds are already budgeted; a stream cannot exceed what
  was funded.
- If the product later allows streams funded from **outside** the treasury, or
  requires a cap on **actual payouts** (cash basis) or on claim velocity, that is
  a new decision and needs its own ADR.

## Alternatives considered

- **Shared ledger / global counter across treasury and vesting.** Rejected: it
  double-counts treasury-funded streams and introduces cross-contract state and
  contention.
- **Cap per transaction** (`lovelace_spending_limit`). Rejected: it is not a
  monthly budget and lets many small payouts slip through.
- **Cap at claim time.** Rejected: claims move already-committed money; capping
  them would either double-count or require refunding budget at funding.

## References

- `spec/treasury.md`, `spec/vesting.md`, `spec/receipt.md`
- `docs/adr/0002-disbursement-receipts.md`, `docs/adr/0004-treasury-policy-composition.md`
