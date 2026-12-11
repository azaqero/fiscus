# rbac Specification

## Purpose

Defines the role catalog, role assignment, separation of duties, endpoint
guards, and the audit of role changes. Roles are the real-world model in
`spec/roles.md`; the database is the off-chain source of truth.

## Requirements

### Requirement: Role catalog

The system MUST support the roles: Platform Operator, Organization Owner,
Approver/Signer, Treasurer/Payer, Payroll/Programs Manager, Funder/Depositor,
Beneficiary/Payee, Auditor/Viewer.

#### Scenario: Unknown role rejected
- GIVEN a role assignment request with an unknown role
- WHEN it is submitted
- THEN the system rejects it

### Requirement: Additive assignment by Owner

The system MUST let the Organization Owner assign roles additively, and MUST
NOT allow self-assignment or assignment by non-Owner roles.

#### Scenario: Owner assigns Payroll + Treasurer
- GIVEN an Owner
- WHEN it grants both roles to one user
- THEN both roles apply and neither is removed

#### Scenario: Self-assignment blocked
- GIVEN a non-Owner user
- WHEN it tries to grant itself a role
- THEN the system rejects with 403

### Requirement: Separation of duties

The system MUST prevent a single person from satisfying the approval quorum for
a payment they prepared.

#### Scenario: Preparer cannot self-approve
- GIVEN a payment prepared by user X
- WHEN only X signs
- THEN the approval quorum is not met

### Requirement: Endpoint guards

The system MUST enforce access on every endpoint according to assigned roles,
returning 403 when the role lacks the required capability.

#### Scenario: Auditor cannot execute a payment
- GIVEN an Auditor session
- WHEN it calls payment execution
- THEN the system rejects with 403

### Requirement: Role change audit

The system MUST persist an audit entry for every role grant or revocation.

#### Scenario: Role change recorded
- GIVEN any role change
- WHEN it succeeds
- THEN an audit entry with actor, target, role, and timestamp is written
