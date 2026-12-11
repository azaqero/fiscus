# Disbursement receipt (on-chain audit trail)

## Overview

Every outflow of money from the protocol mints a **receipt token**: a unique,
non-transferable-by-policy artifact that proves, on chain, that a disbursement
happened and lets an auditor enumerate payouts without trusting the app.

Receipts cover **both** payment paths: a direct treasury payout *and* money
leaving a vesting contract (a beneficiary claim or a locker recovery).

The `disbursement_receipt` minting policy is Fiscus's own validator. It is
deliberately small: it does not decide *who* may be paid (the treasury policy
does), it only witnesses that the treasury was spent and pins where the receipt
goes.

## Actors

| Actor   | Role |
|---------|------|
| Treasury | The smart wallet whose spend is being receipted. |
| Auditor  | The key hash that must receive the receipt token. |

## Assets

- **Receipt token**: one native token under the `disbursement_receipt` policy.
  Its asset name is chosen off-chain; the policy does not constrain it.
- **Receipt datum**: the auditor's receipt output carries an inline datum
  `ReceiptDatum { category }` (encoding `Constr 0 [category]`). The category
  must be one of the configured `categories`; this makes the label trustworthy
  for accounting instead of a free-text field the payer could fake.

## Validator

Parameters:

- `sources: List<Credential>`: payment credentials whose outflows are receipted.
  Fiscus configures the treasury script and the vesting script. The list must
  not be empty.
- `auditor: VerificationKeyHash`: the payment key hash that receives receipts.
- `categories: List<ByteArray>`: the accounting labels a receipt may declare
  (`payroll`, `grant`, `contractor`, `recovery`, `bonus`). A receipt labelled otherwise
  is rejected. The list must not be empty.

Redeemer: `Action = Mint` (constructor 0). There is no `Burn` handler; burning is
rejected.

### Rules (on `Mint`)

1. Exactly one asset of this policy is minted, with quantity `+1`.
2. The transaction spends at least one input whose output address payment
   credential is in `sources`.
3. Exactly one output carries one unit of `policy_id + asset_name`, its address
   has payment credential `VerificationKey(auditor)`, and its inline datum is a
   `ReceiptDatum` whose `category` is in `categories`.

Any other mint or burn under this policy fails.

## Transactions

### Mint (inside a treasury spend)

| | |
|---|---|
| Inputs  | A watched source UTxO: the treasury UTxO or a vesting UTxO (rule 2), plus the seed the policy id is bound to. |
| Mint    | `+1` receipt token, redeemer `Mint`. |
| Outputs | The receipt token to the auditor's address with the `ReceiptDatum` (rule 3); the payout(s) and the source's continuation. |

## Invariants

1. **No receipt without a watched outflow.** Rule 2 ties every mint to one of
   the configured source credentials (treasury or vesting).
2. **One receipt, one payout.** Rule 1 allows exactly one token per transaction,
   so a receipt cannot be split into several.
3. **Non-custodial receipt.** Rule 3 forces the token to the auditor, so the
   payer cannot redirect or keep it.
5. **Honest labelling.** Rule 3 also pins the category to a configured list, so
   a payout cannot be mislabelled for accounting (e.g. a grant booked as
   payroll).
4. **No erasure.** There is no burn path; an audit trail entry cannot be deleted.

## Notes

- The policy id is fixed per deployment (compiled with the treasury and auditor
  parameters), so receipts of one treasury cannot be confused with another's.
- Uniqueness of the asset *name* across transactions is not enforced on chain;
  entries are distinguished by their UTxO reference. Off-chain code gives each
  receipt a descriptive name.
- Any outflow from the vesting script is receipted, including `Cancel`
  recoveries: on chain the policy cannot distinguish a beneficiary `Claim` from
  a locker `Cancel`, and both move money. Accounting treats both as movements.
- Reuse disclosure: the treasury and vesting validators are contracts-library
  components; this receipt policy and the Fiscus business logic are original
  hackathon work.
