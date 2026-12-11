# wallet-session Specification

## Purpose

Defines how a user proves wallet ownership, establishes a session, and selects
the organization (tenant) they operate in. Covers the login wall behavior.

## Requirements

### Requirement: Wallet login with proof of ownership

The system MUST authenticate a user by connecting a CIP-30 wallet and verifying
a signature over a server-issued nonce before granting a session.

#### Scenario: Successful login
- GIVEN a supported CIP-30 wallet
- WHEN the user connects and signs the nonce
- THEN the backend verifies the signature and a session is created

#### Scenario: Invalid signature rejected
- GIVEN a wallet that returns an invalid signature
- WHEN it submits the login
- THEN the system rejects it with 401 and no session is created

### Requirement: Session persistence and expiry

The system MUST keep the session valid across page reloads until it expires or
the user signs out, and MUST re-authenticate on a 401 response.

#### Scenario: Reload keeps session
- GIVEN an authenticated user
- WHEN the page reloads
- THEN the user remains authenticated without re-signing

#### Scenario: Expired session re-auths
- GIVEN an expired session
- WHEN the app calls an API and receives 401
- THEN the user is prompted to sign again

### Requirement: Organization selection

The system MUST auto-select the only tenant when a wallet belongs to one, and
MUST require an explicit selection when it belongs to more than one.

#### Scenario: Single tenant auto-selected
- GIVEN a wallet in exactly one tenant
- WHEN it logs in
- THEN that tenant is active without a prompt

#### Scenario: Multiple tenants require selection
- GIVEN a wallet in two or more tenants
- WHEN it logs in
- THEN an organization selector is shown before entering

#### Scenario: No tenant membership
- GIVEN a wallet with no role in any tenant
- WHEN it logs in
- THEN the user sees a clear "no access" state, not an empty dashboard

### Requirement: Login wall

The system MUST allow unauthenticated users to see only the landing page and the
login action; every other screen MUST require a session.

#### Scenario: Unauthenticated access blocked
- GIVEN no session
- WHEN the user requests an app screen
- THEN they are redirected to the landing/login

### Requirement: Sign out

The system MUST let the user end the session, clearing the active tenant.

#### Scenario: Sign out clears session
- GIVEN an authenticated user
- WHEN it signs out
- THEN the session and active tenant are cleared
