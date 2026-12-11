# platform-operator Specification

## Purpose

Defines the Platform Operator: the fiscus vendor identity that provisions and
manages organization tenants. Operators authenticate with a CIP-30 wallet and
act under a role. They orchestrate tenant lifecycle but never hold tenant keys
or move funds.

## Requirements

### Requirement: Wallet-based operator authentication

The system MUST authenticate an operator by verifying a CIP-30 wallet signature
against a server nonce, and MUST authorize only wallets in the operator
allowlist.

#### Scenario: Allowlisted operator logs in
- GIVEN a wallet in the operator allowlist
- WHEN it signs the server nonce
- THEN the session is authenticated and the operator role is loaded

#### Scenario: Unknown wallet is rejected
- GIVEN a wallet not in the allowlist
- WHEN it requests an operator action
- THEN the request is rejected with 401/403 and no state changes

### Requirement: Operator roles

The system SHALL support at least `super-admin` and `support` operator roles.

#### Scenario: Support cannot create a tenant
- GIVEN a `support` operator
- WHEN it calls tenant creation
- THEN the system rejects with 403

### Requirement: Tenant lifecycle

The system MUST let an authorized operator create, provision, edit
(non-financial), suspend, and archive a tenant.

#### Scenario: Create and provision
- GIVEN a `super-admin`
- WHEN it creates tenant "acme"
- THEN a deployment record is generated and the Owner is seeded
- AND onboarding is left prepared for the Owner to sign

#### Scenario: Edit non-financial metadata
- GIVEN an existing tenant
- WHEN an operator edits name or contact metadata
- THEN the change is applied and audited, and no funds are touched

### Requirement: Two-phase onboarding

The system MUST separate onboarding into an operator-prepared phase and an
Owner-signed on-chain phase, and MUST NOT store tenant signing keys server-side.

#### Scenario: Operator cannot finish onboarding alone
- GIVEN a prepared onboarding
- WHEN the operator tries to submit the on-chain mint
- THEN the system requires the Owner's signature

### Requirement: Owner seeded once

The system MUST seed the Owner only at tenant creation and MUST NOT let the
operator reassign the Owner afterwards.

#### Scenario: Reassign attempt is rejected
- GIVEN an existing tenant
- WHEN an operator attempts to change the Owner
- THEN the system rejects the change

### Requirement: Operator action audit

The system MUST record an audit entry (actor, action, target, timestamp) for
every operator state change.

#### Scenario: Audit entry written
- GIVEN any operator mutation
- WHEN it succeeds
- THEN an audit entry is persisted
