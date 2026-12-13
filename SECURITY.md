# Security

Fiscus is a treasury: the interesting question is not whether the UI looks
right, but whether a payout that breaks the rules can reach a block. The rules
live in validators, so the answer is testable by submitting the bad transaction
and watching the node refuse it.

This document states the model, the attacks we run, the observed results, and
the limits we do **not** claim to have solved. Everything here is reproducible
from the repository.

## Trust model

| Rule | Enforced by | Where |
|---|---|---|
| 2-of-3 signers (floor, mutable via Settings) | `smart_wallet` spend + typed `Settings` | contracts-library |
| 50 ADA per period (cumulative, not per tx) | delegated `lovelace_spending_period_limit` | contracts-library |
| Recipient must be on the allowlist | delegated `full_recipient_allow_list` | contracts-library |
| One receipt per outflow, forced category, forced auditor | `disbursement_receipt` minting policy | **ours** (`on-chain/validators/receipt.ak`) |
| A closed treasury cannot reopen | wallet NFT burn + admin signature | contracts-library |

The platform backend (`platform/`) is **not** in the trust path for customer
funds: it never holds a key to the treasury and cannot move treasury funds. It
may hold a separate, optional billing key used only to derive invoice receive
addresses for its own fees; a compromise there costs roles, metadata and
uncollected fees, not the treasury. This is deliberate and is why billing has
no on-chain contract.

## Threat model

**Assets:** treasury funds, the integrity of the receipt trail, the auditor's
identity, the policy parameters (cap, allowlist, threshold, categories), and the
signers' keys.

**Actors:** signers/admin (trusted to sign, not trusted to follow the rules),
beneficiaries (untrusted), auditor (read-only), platform operator (untrusted for
funds), chain provider (untrusted for truth), external attacker.

| Threat | Where it is stopped | Mechanism |
|---|---|---|
| A signer overspends | wallet validator | cumulative period cap; refusal is on chain |
| Two signers collude to drain | wallet + cap + allowlist | the cap bounds the period and the allowlist bounds the destination; Close returns the balance to the admin and burns the NFT |
| A payer skips the audit trail | receipt policy | one receipt per watched-source spend, forced to the auditor, no burn |
| A payer mislabels an expense | receipt policy | the category is a policy parameter and must match the inline datum |
| Funds go to an attacker's address | allowlist spender | destination must be allowlisted; the change returns to the admin |
| A forged approval in the browser | platform (outside the trust path) | witnesses are attributed by session key hash; the platform holds no treasury key |
| An operator grants itself tenant powers | platform | segregation of duties and role validation, with tests |
| The provider lies | provider | the validator is the source of truth; a provider can delay or hide, not forge |
| A signer key is compromised | out of scope | 2-of-3 means one key is not enough; a compromised quorum is unrecoverable by design |
| A reused library bug | dependency | disclosed (beta, unaudited); the surface is limited to the library components |

The platform is deliberately **not** in this list as a custody or signing
component for customer funds: it cannot move treasury funds, so its compromise
costs metadata and roles, not the treasury. The optional billing key only
receives platform fees at per-invoice addresses.

## Attack matrix

Run on a local Yaci devnet with `just demo` (see *Reproduce*). The malicious
transactions are built by the same off-chain code as the honest ones, then
submitted; they are rejected during evaluation, so they never produce a tx hash.
The honest control transaction next to each attack *does* land, which is what
makes the rejection meaningful rather than a broken script.

| # | Attack | Expected | Observed | Honest control |
|---|---|---|---|---|
| A1 | Pay with **one** signer (floor is 2-of-3) | rejected | `spend: script evaluation failed: Spend[0]` — never submitted | payout with 2 signers: `8c2324bc…6f28db` |
| A2 | Pay **100 ADA** in one period (cap is 50) | rejected | `withdrawal: script evaluation failed: Reward[0]` — never submitted | 10 ADA payout: `8c2324bc…6f28db` |
| A3 | Fund a stream that pushes the period over the cap (10 + 30 + 20 > 50) | rejected | `withdrawal: script evaluation failed: Reward[0]` — never submitted | stream funding 30 ADA: `7c500c76…fe0fa` |
| A4 | Fund a stream to an address **removed** from the allowlist | rejected | refused before build: *"is not in the treasury allowlist"*; the same call succeeds after restoring it (`f06ada5d…6d2c9a`) | restored funding path exercised by A3 |
| A5 | Pay with **two** signers after the floor moved to 3-of-3 | rejected | `spend: script evaluation failed: Spend[1]` — never submitted | Settings propose/apply: `e749cd5c…8a8a7`, `31e4f050…56782a` |
| A6 | Close the treasury and keep the NFT alive | impossible | close burns the NFT and empties the address: `2efd5b47…dbb579` | treasury address verified empty after close |

Every receipt in A1–A5 remains: the auditor address holds 3 receipts for the 3
honest outflows of the run (pay, fund, claim), and none for the refused ones.

What these prove: the cap is **cumulative per period** (A2, A3), the floor is
read from the on-chain Settings at spend time and not from an app constant (A5),
the allowlist is checked per recipient (A4), and a receipt cannot be minted by a
transaction that does not spend a watched source (otherwise the refused attacks
would have left receipts).

## Reproduce

```bash
just build          # blueprint from on-chain/, then off-chain build
just demo           # ephemeral devnet: onboarding, honest flows, every attack
```

`just demo` prints each attack, the validator's refusal, and the hash of the
adjacent honest transaction. Nothing is mocked: the devnet is a real node and
the refusals are real script evaluations. The same code paths are exercised on
preprod by `just verify preprod` (read-only) and the CLI (`just pay`, etc.).

### Preprod evidence

The same attacks were run against the **live preprod deployment**, signed with
two of the three member keys, with no code change and no mock:

| Attempt | Result | Evidence |
|---|---|---|
| Pay with one signer | refused | `spend: script evaluation failed: Spend[1]` on the treasury script `1c0b4dbf…`; never in a block |
| Pay a recipient outside the allowlist | refused | `withdrawal: script evaluation failed` on the allowlist spender `5d0751a3…`; never in a block |
| Honest 2-signer payout, category `contractor` | landed | tx `7241c37b2eefd1d191d592767d931595545dbc81846ee800cae6bdca7d7232d8`, receipt minted to the auditor |

`just verify preprod` after the run: **9 OK / 0 WARN / 0 FAIL**; period usage
2.83 of 50 ADA; two receipts at the auditor (`26c6d1af…`, `7241c37b…`). The
preprod treasury is public:
`addr_test1wqwqkndlra6uxuzs5fuj9msck9wzem773mhqzlp4qjnll2syeaxl2`.

## Limits (disclosed, not hidden)

- **Library beta.** Treasury and vesting are **reused** from IOG's
  `contracts-library` (precompiled in `@contracts-library/meshjs@0.2.0`, not
  audited, beta). Only `disbursement_receipt` is ours. Reuse is a deliberate
  trade: less new attack surface, but we do not claim to have audited theirs.
- **Cap is lovelace-only.** Token-level caps exist in the library and are not
  configured. Reported as a product limit, not a security claim.
- **Claims are uncapped by design.** The period cap bounds treasury
  *commitments* (payouts and stream funding); a claim moves money already
  committed, so capping it would double-count. See ADR-0007.
- **Categories and auditor are policy parameters.** Changing them means a new
  receipt policy; old receipts stay valid and point at the old auditor. That is
  intentional (an auditor cannot be swapped under existing receipts).
- **Receipt uniqueness** is per UTxO reference; asset names are descriptive and
  not enforced unique on chain.
- **Devnet evidence.** The matrix above is a local devnet run, which is what
  makes it reproducible in one command without funds. Preprod carries the same
  validators and parameters (see README); a reader who wants to repeat the
  attacks on preprod can point the CLI at it.
- **Not audited.** No third-party audit. This is a hackathon submission on
  testnet, and the README says so.

## Design decisions with security impact

- `docs/adr/0001-reuse-contracts-library.md` — why no custom treasury/vesting.
- `docs/adr/0002-disbursement-receipts.md` — the receipt policy and its rules.
- `docs/adr/0004-treasury-policy-composition.md` — how the three rules compose.
- `docs/adr/0007-accounting-model.md` — why the cap is on commitments.
- `docs/adr/0014-approvals-queue.md` — asynchronous M-of-N with witness
  attribution by session key hash (the backend cannot forge an approval).

## Claim → evidence

| Claim | Check it |
|---|---|
| 2-of-3 floor, period cap and allowlist are refused on chain | the refusal rows above; `just demo` reproduces them |
| One receipt per outflow, enforced category, fixed auditor | the auditor address holds one receipt per payout/funding/claim; `just verify preprod` lists them |
| The label cannot be spoofed | `on-chain/validators/receipt.ak` (22 tests, `just test-on-chain`) |
| Treasury and vesting are reused, not reimplemented | `docs/adr/0001`, README "contracts-library (beta)" |
| The deployment is live on preprod | `deployments/preprod.json`, `just verify preprod` |
