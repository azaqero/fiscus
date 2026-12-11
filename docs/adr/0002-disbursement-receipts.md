# ADR-0002 — On-chain disbursement receipts

- Status: Accepted (user decision, 2026-12-10)
- Deciders: team (hackathon)
- Supersedes: none

## Context

The product's claim is a verifiable audit trail: an auditor should be able to
enumerate disbursements without trusting the app. Two ways to deliver it:

1. **Derive it off-chain** from treasury transaction history (indexer queries).
2. **Emit an on-chain artifact** per disbursement that anyone can enumerate.

Option 1 needs no new on-chain code but the trail is only as good as the indexer
and the app that queries it. Option 2 costs one small validator but makes the
trail part of the ledger.

## Decision

Add a project-owned minting policy, `disbursement_receipt(sources, auditor, categories)`,
that mints exactly one token per watched outflow and forces it into an output paid
to `auditor`. Rules (see `spec/receipt.md`):

1. exactly one asset of the policy is minted, quantity `+1`;
2. the transaction spends an input locked at one of the `sources` credentials
   (treasury script and vesting script);
3. an output carries that token, its payment credential is the auditor, and its
   inline datum names a category from the configured list;
4. there is no `Burn` handler.

Update (2026-12-10, user decision): receipts are **not** restricted to treasury
spends. Every money outflow, including a vesting claim or recovery, must be
receipted; hence `sources` is a list. The vesting script is unparameterised, so
its credential is a single fixed hash.

This is the only **original** validator we own, and it also satisfies the
"own validator tests" requirement unambiguously.

## Consequences

- The audit trail becomes `receipt` UTxOs; no receipt without an outflow from a
  watched source.
- The receipt is non-custodial: the payer cannot keep or redirect it.
- The category is enforced, so the accounting label is not spoofable by the
  payer. Categories are part of the policy parameters, so changing them changes
  the policy id.
- The auditor identity is a policy parameter, so the treasury cannot change it
  later without redeploying the policy (see open decision below).
- Asset-name uniqueness across transactions is **not** enforced on chain;
  entries are distinguished by UTxO reference. Off-chain naming is descriptive.
- The blueprint is non-empty and meaningful (`receipt.disbursement_receipt`).

## Auditor decision (2026-12-10)

The **ideal** is a dedicated, read-only audit wallet: a payment key hash whose
only job is to receive receipts, so the audit trail is separate from the
operator's wallet. Receipts are pushed to it, never signed by it.

For the **hackathon demo** the auditor is the team's Eternl account. The
parameter is fixed per deployment: changing it means deploying a new receipt
policy (old receipts remain valid and point at the old auditor).

## Alternatives considered

- **Off-chain-only trail.** Cheaper, weaker; rejected by the team because it
  leaves the audit trail outside the ledger.
- **A "registry" contract that stores payouts.** Heavier: mutable state,
  continuations, more rules to audit; rejected for MVP scope.

## References

- `on-chain/validators/receipt.ak`
- `spec/receipt.md`
