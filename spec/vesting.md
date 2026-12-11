# Vesting streams

## Overview

Salary and grant streams use the contracts-library **linear vesting** validator
(beta). A locker locks a bundle at the vesting script address with an inline
datum; the beneficiary claims the vested portion until the end; after a recovery
time the locker may recover whatever remains.

Fiscus configures two stream kinds:

- **Salary:** ADA, `start_time = now`, `end_time = now + 12 months`. Nothing is
  vested before `start_time`; vesting is linear between start and end.
- **Grant with cliff:** a native asset, `start_time = cliff_end` (nothing vests
  during the cliff), `end_time = cliff_end + duration`, `recovery_time >
  end_time`.

## Actors

| Actor       | Role                                                        |
|-------------|-------------------------------------------------------------|
| Locker      | Locks the bundle (usually the treasury admin) and may cancel after recovery time. |
| Beneficiary | Claims the vested part; authorizes by signing or by script. |

## Assets

Any native asset, including ADA, described by `VestedAsset { policy, name, total }`
with its **original** total. Keys must be strictly ascending and totals
non-negative.

## Validator (contracts-library, reused)

`vesting` spending validator, no compile-time parameters. Its datum is immutable
state; every continuing output must reproduce it verbatim.

Parameters: none.

Datum: `VestingDatum { beneficiary: Credential, locker: Credential, vesting:
List<VestedAsset>, start_time, end_time, recovery_time }` (POSIX ms).

Redeemer: `Claim | Cancel`.

### Rules

| Redeemer | Must hold |
|----------|-----------|
| `Claim`  | Beneficiary authorized; `start_time < end_time`; bundle well-formed; `now` is the finite lower bound of the validity range; the contract input has an inline datum; every asset's **required remainder** stays in continuing outputs that reproduce the input's address and datum. |
| `Cancel` | Locker authorized; `start_time < end_time < recovery_time`; the validity range lies entirely after `recovery_time`. |

Vested quantity at `now`:

```
0                       if now <= start
total                   if now >= end
total * (now - start) / (end - start)   otherwise (floored)
```

A claim may withdraw **up to** the vested amount; the remainder rule keeps the
unvested part (and any locked excess) protected.

## Transactions

### Fund (lock) — from the treasury

Funding a stream is a **treasury `Spend`**, not a plain wallet payment: the
money must come from the treasury so it counts toward the period cap and mints
a receipt (ADR-0007).

| | |
|---|---|
| Inputs | The treasury UTxO + the treasury Settings reference. |
| Outputs | The bundle at the vesting script address with the inline `VestingDatum`; the treasury continuation; the receipt output. |
| Mint | `+1` `disbursement_receipt`, category `payroll` (ADA salary) or `grant` (native grant). |
| Withdrawals | Every treasury spender: the period cap and the recipient allowlist. |
| Validity | Finite `valid_from`/`valid_until` inside one cap period. |
| Allowlist | The **vesting script address must be in the treasury's recipient allowlist**. |

The locked value must cover every scheduled total; unlisted value is rejected
unless explicitly allowed (it would be sweepable). The net lovelace outflow
(the bundle plus the fee) advances the treasury's period-cap accumulator.

### Claim

| | |
|---|---|
| Inputs  | The vesting UTxO(s). |
| Outputs | Payout to the beneficiary; a continuation per contract input reproducing address and datum with the required remainder. |
| Validity | `valid_from` finite and equal to the "now" the amount was computed at. |

### Cancel

| | |
|---|---|
| Inputs  | The vesting UTxO. |
| Outputs | The remainder to the locker (no continuation required). |
| Validity | Entirely after `recovery_time`. |

## Invariants

1. Nothing vests before `start_time`; everything vests at `end_time`.
2. Vested quantity is monotone in time and floored, so it never over-releases.
3. The datum is immutable across claims.
4. Unvested funds cannot leave before recovery time; after it, only the locker
   can take them.

## Out of scope

- Non-linear schedules and revocation while vesting.
