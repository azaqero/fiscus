# role-views Specification

## Purpose

Defines how the UI renders per role: landing dashboard, visible screens, route
guards, and the rule that roles come from the backend, per `spec/roles.md`.

## Requirements

### Requirement: Role-based landing and consolidation

The system MUST route a single-role user to that role's dashboard, and MUST show
a consolidated home composing a section for every role a multi-role user holds.

#### Scenario: Single role lands on its dashboard
- GIVEN an authenticated user whose only role is Treasurer
- WHEN entering the app
- THEN the payments dashboard is the landing screen

#### Scenario: Single Beneficiary lands on my payments
- GIVEN an authenticated user whose only role is Beneficiary
- WHEN entering the app
- THEN the self-service payments screen is the landing screen

#### Scenario: Multiple roles land on consolidated home
- GIVEN an authenticated user with Payroll and Treasurer roles
- WHEN entering the app
- THEN the consolidated home shows both a payroll section and a payments section

### Requirement: UI visibility from the role matrix

The system MUST render only the screens the active role is allowed to see per
the `spec/roles.md` UI matrix, and MUST hide, not merely disable, disallowed
screens.

#### Scenario: Auditor sees no action controls
- GIVEN an authenticated Auditor
- WHEN browsing allowed screens
- THEN all screens are read-only with no action controls

#### Scenario: Beneficiary sees only own payments
- GIVEN an authenticated Beneficiary
- WHEN browsing the app
- THEN no treasury, payroll, or directory screens are rendered

### Requirement: Route guards

The system MUST block direct navigation to a screen the active role cannot
access and redirect to the role's landing.

#### Scenario: Direct URL to a forbidden screen
- GIVEN an authenticated Treasurer
- WHEN it navigates directly to the governance settings URL
- THEN the app redirects to the Treasurer landing

### Requirement: Roles sourced from backend

The system MUST obtain the user's roles per tenant from the backend (Change A)
and MUST NOT infer roles locally from the wallet key hash.

#### Scenario: Roles reflect backend
- GIVEN a user whose backend roles change
- WHEN the app reloads the session
- THEN the visible screens match the updated roles

### Requirement: Multiple roles combine

When a user holds several roles, the system MUST render the union of their
allowed screens and the highest permission per screen.

#### Scenario: Payroll + Treasurer combined
- GIVEN a user with Payroll and Treasurer roles
- WHEN entering the app
- THEN both payroll and treasurer screens are visible and editable
