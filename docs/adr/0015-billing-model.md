# ADR-0015 — Billing model: hybrid subscription, on-chain settlement, period-TWAP USD valuation

- Status: Accepted (MVP implemented: metering, billing, dunning, on-chain payment verification, TWAP automation). MVP settles/verifies ADA; stablecoin settlement, dunning grace/reminders, agent CLI, dunning waiver and native-asset edge cases remain (TODO)
- Date: 2026-12-12 (revised: TWAP valuation, calendar co-terminus periods, price source and dunning)

## Context

`IDEA.md` §4.2 defines the revenue model: a **fixed monthly fee + a small bps
commission on the money moved**, plus an enterprise retainer. None of it exists
in code today: the platform (`ADR-0011`) has tenants, RBAC, audit, directory and
reports, but no plans, subscriptions, invoices, usage or payments.

Two existing pieces shape the design:

- **Accounting model (`ADR-0007`).** Expense is recognised at **commitment**
  (treasury funding), not at collection (claim). The monthly cap is enforced on
  **treasury outflows only**: direct payouts and stream funding. A claim is the
  same money moving a second time and must never be counted twice.
- **Chain cache (`platform/src/cache.ts`, `chainSource.ts`).** `chain_events`
  stores `kind`, `amount`, `assetUnit`, `category`. Reality check:
  - `kind = "stream"` → `amount` is the **funded stream amount** (usable volume).
  - `kind = "receipt"` → `amount` is the **receipt output lovelace** (~2 ADA
    dust), not the payout amount.
  - direct treasury payout **amounts are not persisted**.
  - `slot` and `blockTime` are written as `null` by both mappers → **no
    periodization** is possible from the cache as it stands.

So "volume" is most correctly derived from the accounting model, but the cache
does not yet carry enough data to compute it.

## Decision

### Pricing

A **plan** is `monthly_usd` (fixed) + `bps` applied to billable volume **above**
`volume_threshold_usd`. Enterprise is a plan with `custom = true`: negotiated
price, no formula billing.

### Settlement — crypto, self-hosted, no custody

- Currency on Cardano. Plans are **priced in USD**; invoices settle in a
  supported asset.
- **Per-invoice derived address**: each invoice gets a unique deposit address.
  Reconciliation matches by address alone (unambiguous, no metadata parsing),
  reusing the read-only chain pattern of `ADR-0002` receipts.
- Verification is **read-only**: Fiscus never signs, never holds tenant keys and
  never custodies funds. A `txHash + outputIndex` is recorded per payment,
  idempotent like the event cache.
- **No on-chain subscription contract.** The platform is off-chain SaaS; adding a
  billing validator increases the security surface with no benefit for a
  push-payment model.

### FX — period TWAP for volume valuation

Volume is valued in USD with a **TWAP (time-weighted average price) over the
billing period**, at daily-close granularity. The methodology, source, window and
a reproducible digest of the price series are pinned and stored on the invoice.
Stablecoins on a documented whitelist (USDM, DJED) are valued at peg; unknown
assets are **excluded from billable volume and flagged**, never silently valued.

Rationale: a single period-close rate is a lottery — a crash at close under-bills
Fiscus and a pump over-bills clients, so it is bad for both sides. A TWAP removes
that instant-of-close risk, is fair to the customer, stable for revenue, and still
deterministic and reproducible when the methodology and inputs are archived. The
most exact option (per-transaction VWAP) is deferred: it needs historical per-tx
prices and is a documented future enhancement.

### Price source (TWAP)

- **Primary: Pyth Pro**, through the free one-year Cardano project subscription
  arranged by Intersect — institutional-grade, pull-based and on-chain verifiable.
- **Fallback: CoinGecko** free tier, or the last valid TWAP, only if the primary
  is unreachable at the daily close; the fallback actually used is recorded.
- **Rejected sources:** Orcfax moved to a reduced "operational mode" in March
  2026; DIA's hosted API is free only for evaluation (production is paid); Charli3
  ceased operations in May 2026.

The provider is read off-chain at each daily close and the daily series is
archived; the TWAP is computed from the archived closes. This keeps the valuation
reproducible and, with Pyth, on-chain verifiable. Because the need is ~one close
per asset per day, the cost is effectively zero for the MVP.

### Settlement currency

Invoices are denominated in **USD**. Settlement defaults to a **whitelisted
stablecoin at peg** (USDM, DJED), so the settlement conversion is near 1:1 and
carries almost no FX risk. Paying in **ADA** is supported as a secondary option
through a **72-hour, re-quotable quote** issued at payment time (expiry is not a
default: the customer just re-quotes). The quoted rate and window are persisted
with the payment.

### Billable volume — treasury outflows at commitment

> Billable volume = Σ USD value (period TWAP) of every **treasury
> outflow executed in the period** — direct payouts + stream funding — each
> counted **once**.

Excluded: treasury deposits/funding, vesting **claims**, internal transfers,
receipt outputs, and network fees. This mirrors `ADR-0007` exactly and avoids the
double-count of stream funding that `reports.ts` already warns about.

### Billing period and invoices

**Calendar month, co-terminus.** Every tenant's period ends on the same date
(month end); the first partial month is **prorated** from signup to month end,
then all periods align. This aligns with financial close, MRR/ARR and dunning
batches, and lets a **single TWAP per month** serve every tenant instead of a
per-tenant price window.

At close, usage is **snapshotted** into an immutable `usage_periods` row; invoices
are generated from the snapshot and are never recomputed. One invoice per
`(tenant, period)`.

### Plan changes

- **Upgrade:** immediate, **prorated** (credit for unused days + charge for the
  remainder).
- **Downgrade:** scheduled for the **next period** (`pending_plan_id`), applied at
  renewal. Avoids mid-cycle refunds and gaming.

### Enterprise and "auto-billing"

- **Non-custom plans — automated lifecycle, not auto-debit.** "Auto-billing"
  means the platform automatically **issues the invoice at period close**,
  **reconciles the on-chain payment**, and runs **dunning**. Crypto is a
  push-payment: the customer always initiates the transfer. There is no card on
  file and therefore no auto-charge.
- **Enterprise (`custom = true`):** no automatic invoicing or reconciliation.
  The operator issues a **manual** invoice for the negotiated amount; payment may
  still be on-chain but is marked by the operator.
- True **auto-charge** only becomes possible if fiat (Stripe) is added later.

### Payment window, dunning and suspension

- **Due date: net 7** from invoice issue.
- **Reminders:** at issue (T+0), T+3 and T+6.
- **Grace: 7 days** after the due date → **suspension at T+14**.
- **ADA quote: 72 h, re-quotable.** A quote expiring is **not** a payment default:
  the customer just requests a new quote. Stablecoin settlement needs no quote
  (fixed at peg).
- **Suspension blocks the workspace** (no treasury/payroll operations) but keeps a
  **billing/payment page reachable** so the tenant can pay and self-reactivate.
- **Auto-reactivation** on a verified on-chain payment.
- Suspension is triggered only by **unpaid debt past due + grace**, never by a
  quote expiry.

### RBAC and audit

New capabilities: `billing:manage` (operator) and `billing:read`
(owner/auditor). Every billing mutation writes `audit_log`.

## Consequences

- **Blocking prerequisite:** `chain_events` must be enriched with the real
  `outflow_amount` per receipt and a populated `blockTime`/`slot`, otherwise the
  volume is wrong or unperiodizable. This also fixes the existing reports gap.
- A price-series dependency is introduced (Pyth Pro, free for one year via
  Intersect; CoinGecko fallback). The TWAP methodology, source, window and a
  reproducible series digest are persisted per invoice for auditability.
- The free Pyth subscription must be renewed or replaced after its first year.
- The stablecoin whitelist becomes maintained configuration.
- Calendar co-terminus requires first-month proration logic.
- Dunning: net-7 due, T+3/T+6 reminders, 7-day grace, **suspension at T+14**;
  suspension blocks the workspace but keeps the billing/payment page reachable,
  and reactivates automatically on payment. This ties billing status to tenant
  lifecycle and must stay explicit in code.
- No custody and no signing surface are added.

## Alternatives considered

- **On-chain subscription contract** — rejected: overkill, extra security and
  audit surface, no benefit for push payments.
- **Fiat / Stripe now** — deferred: fastest for traditional B2B but breaks the
  Cardano-native story and needs a legal entity/KYC.
- **Single period-close rate** — rejected: an instant-of-close rate is a lottery
  (a crash under-bills Fiscus, a pump over-bills clients) and is trivial to
  snipe. Superseded by the period TWAP.
- **Per-transaction rate (VWAP)** — deferred: the most exact option, but needs
  historical per-tx prices and is harder to reproduce. Revisit if a customer
  requires per-payment fairness.
- **Rolling month from signup (per-tenant anniversary)** — rejected for the MVP:
  spreads invoicing across the month, fragments the price windows and complicates
  financial close/MRR versus a single calendar co-terminus period.
- **Bill on AUM / net flow / claims / deposits** — rejected: AUM punishes saving,
  net flow is gameable, claims double-count, deposits charge money coming in.
- **Auto-debit in crypto** — not possible without custody or a custodial
  processor; incompatible with the no-custody decision.
- **Orcfax / DIA / Charli3 as the price source** — rejected: Orcfax reduced to
  operational mode (2026), DIA production is paid, Charli3 ceased operations.

## Open risks

- **Pyth subscription renewal** after the free year: renegotiate or fall back.
- **Stablecoin depeg** tolerance for USDM/DJED must be defined operationally.

## References

- `IDEA.md` §4.2 (pricing)
- `docs/adr/0007-accounting-model.md` (commitment accounting; cap on treasury outflows)
- `docs/adr/0002-disbursement-receipts.md` (read-only chain verification pattern)
- `docs/adr/0009-multi-tenant-deployments.md`
- `docs/adr/0011-platform-backend.md`
- `platform/src/chainSource.ts`, `platform/src/reports.ts`, `platform/src/cache.ts`
- `docs/internal/modelo-facturacion.md` (Spanish working doc, fairness table and phases)
- `docs/internal/dogfooding-fiscus-tenant.md` (Fiscus running its own tenant)
