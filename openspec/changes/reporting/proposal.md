# Proposal: Reporting

## Intent

Owners, auditors, and the internal team need to answer "how much left the
treasury, to whom, for what, and how much budget remains" without spreadsheets
or trusting the app. Reporting turns on-chain data plus tenant metadata into
role-scoped, verifiable, exportable reports.

## Scope

### In Scope
- Five reports: **audit / disbursement trail**, **payroll & streams**,
  **budget / cap usage**, **grants progress**, **cash flow**.
- **Role-scoped access** for all internal roles (`spec/roles.md`).
- On-screen + **CSV + PDF** export.
- **Cache-first data**: on-chain events cached to the DB; a miss reads the chain
  (lazy fill); a forced refresh re-reads on request. **Chain stays source of
  truth**; the DB cache is a derived projection.
- Read-only and verifiable (tx hashes, receipts).

### Out of Scope
- New on-chain logic; scheduled/emailed delivery; operator analytics; payment
  changes.

## Capabilities

### New Capabilities
- `reporting`: report read models, role-scoped access, CSV/PDF export.
- `chain-cache`: DB projection of on-chain events (lazy fill + forced refresh).

### Modified Capabilities
None.

## Approach

Read-only reporting endpoints in the platform backend compose cached chain
events (lazy-filled and refreshable) with DB metadata (names, status). The cache
is derived, never authoritative: every row keeps `source`, `slot`, and
`last_synced_at`, and reports show an as-of marker. Upserts are idempotent by
`tx_hash + output_index`; reorgs are handled by re-sync. Immutable events
(receipts, outflows) cache safely; mutable state (period usage) uses a short TTL
or refresh. Role filtering uses `spec/roles.md`. Exports render server-side from
the same model, so screen and download never diverge.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `platform/src/reports.ts` | New | Report models + endpoints |
| `platform/src/cache.ts` | New | Chain→DB cache, lazy fill, refresh |
| `platform/src/export.ts` | New | CSV/PDF generation |
| `frontend/app/(app)/reports` | New | Report screens |
| `off-chain/src/api.ts` | Modified | Reuse stream/receipt reads |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Cache staleness / reorg | Med | Upsert by tx/output, as-of marker, refresh |
| Role leakage | Med | Matrix filter + tests |
| Large data / timeouts | Med | Paginate, cap range |
| PDF dependency weight | Low | Small server lib |

## Rollback Plan

Additive read-only endpoints and screens, feature-flagged. No mutation. Reverting
commits restores prior behavior safely.

## Success Criteria

- [ ] Each role sees only its reports.
- [ ] Five reports render from cache + DB; a miss fills from the chain.
- [ ] Forced refresh updates the cache; the chain remains source of truth.
- [ ] CSV/PDF match on-screen data; totals reconcile.
- [ ] No role sees another tenant's or unauthorized data.
