# Treasury (smart wallet with policy)

## Overview

A **treasury** is a `smart_wallet` instance from the
[contracts-library](https://github.com/input-output-hk/contracts-library)
(beta). It holds the team's funds behind an M-of-N floor plus a set of
delegated **policy scripts** that must approve every spend. Fiscus configures it
as:

- **Floor:** 2-of-3 member signatures (`WalletConfig` read from a typed Settings
  UTxO).
- **Monthly cap:** `lovelace_spending_period_limit` — at most `max_spend`
  lovelace leave the treasury per fixed `interval` (30 days) bucket.
- **Recipient allowlist:** `full_recipient_allow_list` — payouts may only go to
  the listed bech32 addresses.

The policy is enforced by the validators, not by the application.

## Actors

| Actor   | Role                                                              |
|---------|-------------------------------------------------------------------|
| Admin   | Owns the wallet: creates it, rewrites permissions, closes it.     |
| Member  | One of the N signers; M of them authorize a spend.                |
| Payer   | Builds a spend (payout) and collects the members' signatures.     |
| Auditor | Receives one `disbursement_receipt` token per payout (see `receipt.md`). |

## Components (contracts-library, reused)

- `smart_wallet` mint validator: one-shot wallet NFT from a seed UTxO.
- `smart_wallet` spend validator: `Spend | UpdatePermissions { out_ix } |
  Deposit { out_ix } | Close`.
- Delegated withdraw-0 scripts stored in the wallet datum:
  `spenders: Pairs<ScriptHash, Data>` and `depositors: Pairs<ScriptHash, Data>`.
- Typed Settings (`settings_typed`) holding `WalletConfig { members, threshold }`
  as `current`.

## Parameters

`WalletParams`: `seed_utxo`, `settings_policy`, `settings_token_name`,
`wallet_token_name`, `admin`.

Policy scripts are parameterised by `{ wallet: Credential, wallet_token_name }`
plus their own configuration:
`lovelace_spending_period_limit { interval, max_spend }` and
`full_recipient_allow_list { allowed: List<Address> }`.

## Datum and mutable state

`WalletDatum { spenders, depositors }`. Stateful scripts carry their state in
their own `Data` entry of the `spenders` map; the period-limit script stores
`SpendingPeriodState { period, acc_spend }`.

## Rules

1. **M-of-N floor.** A `Spend` requires `threshold` signatures from `members`
   (read from the Settings reference UTxO).
2. **Every delegate runs.** A `Spend` must invoke, as withdraw-0, every script
   in `spenders`; a `Deposit` must invoke every script in `depositors`.
3. **Monthly cap.** Both validity bounds of a spend must be finite and inside
   the same period bucket; the treasury's net lovelace outflow (`inputs -
   outputs` at the treasury credential, summed across NFT-bearing UTxOs) plus
   the period's accumulated spend must not exceed `max_spend`.
4. **Allowlist.** Every payout address of a spend must be in `allowed` (or not
   in `denied`, per the chosen script).
5. **Continuation.** Every spend keeps the wallet NFT and writes a continuation
   datum: `depositors` identical, `spenders` key set identical (state may
   advance); the continuation value is a subset of the spent value.
6. **Admin-only changes.** `UpdatePermissions` and `Close` require the admin
   credential; `Close` burns the NFT.

## Transactions

### Create

| | |
|---|---|
| Inputs  | Admin's seed UTxO + funding. |
| Mint    | `+1` wallet NFT, redeemer `Mint { out_ix }`. |
| Outputs | The treasury UTxO (NFT + funds) with `WalletDatum`, continuation at `out_ix`. |
| Other   | Every initial `spenders`/`depositors` script is published (registered). |

### Deposit

| | |
|---|---|
| Inputs  | The treasury UTxO. |
| Outputs | Continuation with the NFT, `spenders` identical and `depositors` keys preserved. |
| Withdrawals | `0` from every `depositors` script. |

### Spend (payout)

| | |
|---|---|
| Inputs  | The treasury UTxO (+ collateral; a seed for the receipt mint). |
| Reference inputs | The treasury Settings UTxO (`WalletConfig`). |
| Outputs | Payout(s) to allowlisted addresses; continuation with the NFT; the receipt output (see `receipt.md`). |
| Mint    | `+1` `disbursement_receipt` token. |
| Withdrawals | `0` from every `spenders` script. |
| Validity | Finite `valid_from`/`valid_until` inside one period bucket. |

Funding a vesting stream is a `Spend` whose payout is the **vesting script
address** with a `VestingDatum`. That address is a normal payout for the
allowlist rule, so it must be listed in `parameters.allowlist`; the outflow
counts toward the period cap and mints a receipt like any other payout.

### UpdatePermissions / Close

Admin rewrites `spenders`/`depositors` (state preserved or swapped) or burns the
NFT and closes the treasury.

## Invariants

1. Funds leave only through a `Spend` that satisfies the floor and every
   spender script.
2. The monthly cap holds across transactions inside a period, not per
   transaction.
3. Only allowlisted addresses receive payouts.
4. The policy cannot be bypassed by rebuilding a transaction: it is validated
   on the tx body, and the required signer set is part of that body.
5. State (period accumulation, window timestamps) lives in the datum and is
   enforced on every transition.

## Bonus payouts

A bonus is a normal payout from the treasury, labelled with the `bonus` receipt
category; it counts toward the monthly cap like any other payout. A separate
"bonus pot" (a second treasury with its own cap) is a documented future option
(ADR-0008), not part of the MVP.

## Out of scope

- Multi-treasury management and role-based UI.
- Non-ADA caps (the cap is lovelace; asset-level limits are available in the
  library but not configured).
