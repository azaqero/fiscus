# ADR-0008 — Bonus payouts: category now, dedicated pot later

- Status: Accepted (category now); second treasury deferred as a future idea
- Date: 2026-12-10

## Context

The team asked whether end-of-year bonuses could be paid "outside the monthly
cap", inspired by the gift-card example that shipped with the scaffold.

Two facts framed the discussion:

1. **A gift card is not a bonus instrument.** It is a one-shot token + locked
   value that *anyone* can redeem; the scaffold's own spec listed "restricting
   who may redeem" as out of scope. It cannot be used to pay a named employee.
2. **"Outside the cap" is a policy exemption, not a technical feature.** If the
   money comes from the company treasury, it leaves the company; the cap exists
   precisely to bound that. A pot that does not consume the cap is a separate
   accounting object and must be explainable to an auditor.

## Decision

- **Now (MVP): bonuses are normal treasury payouts** labelled with the `bonus`
  receipt category. No new contract, no bypass of the monthly cap.
- **Future idea (documented, not built): a dedicated "bonus" treasury.** A second
  smart wallet with its own cap and allowlist, funded explicitly and separately,
  reusing the same contracts-library components and receipt policy. This gives a
  clean "bonus pot outside the operating budget" story without weakening the main
  treasury's rules.
- **Do not revive the gift-card example** for this purpose. It would need a
  beneficiary check and a receipt source, which is more work than the value it
  adds to the MVP.

## Consequences

- The category is part of the receipt policy's parameters, so it is enforced:
  a bonus cannot be mislabelled, and a mislabelled receipt is rejected.
- The cap still applies to bonuses in the MVP; that is deliberate and honest.
- The future second treasury needs: its own typed Settings (`WalletConfig`), its
  own wallet NFT, its own spender scripts (cap + allowlist), and the receipt
  policy must list its script as a source. All pieces already exist; what is
  needed is wiring and UI, not new on-chain logic.
- Multi-treasury management remains out of MVP scope (IDEA §10.2).

## Alternatives considered

- **Revive the gift card with a beneficiary.** New/changed validator, tests and
  UI; rejected for scope.
- **Exempt a category from the cap.** Would require the cap script to understand
  categories; the library's cap script does not, so this would mean new
  on-chain logic and a weaker policy story.
- **Pay bonuses from a personal wallet.** Not company accounting; rejected.

## References

- `spec/receipt.md` (category list)
- `docs/adr/0004-treasury-policy-composition.md`
- `docs/adr/0007-accounting-model.md`
