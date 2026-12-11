# reporting Specification

## Purpose

Defines role-scoped, verifiable reports built from the chain cache and tenant
metadata, with CSV/PDF export.

## Requirements

### Requirement: Report set

The system MUST provide five reports: audit/disbursement trail, payroll &
streams, budget/cap usage, grants progress, cash flow.

#### Scenario: Allowed reports listed
- GIVEN an authorized internal role
- WHEN it opens reports
- THEN the reports it is allowed to see are listed

### Requirement: Role-scoped access

The system MUST restrict each report to roles allowed by `spec/roles.md`, and a
Beneficiary MUST only see its own payment history.

#### Scenario: Auditor sees audit trail
- GIVEN an Auditor
- WHEN it opens reports
- THEN the audit trail is available

#### Scenario: Beneficiary sees only own payments
- GIVEN a Beneficiary
- WHEN it opens reports
- THEN only its own payment history is shown, not org-wide reports

### Requirement: Data consistency and as-of

The system MUST build reports from the chain cache plus DB metadata, MUST
reconcile totals with on-chain receipts, and MUST show an as-of marker.

#### Scenario: Totals reconcile
- GIVEN a disbursement report
- WHEN totals are computed
- THEN they match the on-chain receipts

### Requirement: Export parity

The system MUST export CSV and PDF that exactly match the on-screen report for
the same filters.

#### Scenario: CSV matches screen
- GIVEN an on-screen report
- WHEN exported to CSV
- THEN rows and totals match the screen

### Requirement: Per-tenant isolation

The system MUST scope reports to the active tenant and MUST NOT expose another
tenant's data.

#### Scenario: Cross-tenant blocked
- GIVEN a user of tenant A
- WHEN it requests tenant B's report
- THEN the system returns 403/404
