# address-directory Specification

## Purpose

Defines a per-tenant contact directory that maps human names to wallet
addresses, so non-technical users operate by names. It stores contact data and
enforces PII visibility.

## Requirements

### Requirement: Directory entry

The system MUST let an authorized user create and edit a directory entry with
display name, email, entity, department, role hint, and one or more addresses.

#### Scenario: Create entry by name
- GIVEN an authorized user
- WHEN it adds "Ana Torres" with an address
- THEN the entry exists and the address resolves to "Ana Torres"

#### Scenario: One person, several addresses
- GIVEN a directory person
- WHEN a second address is added
- THEN both addresses resolve to the same person

### Requirement: Name resolution

The system MUST resolve any stored address to its person and MUST show human
names wherever an address is displayed to a non-technical user.

#### Scenario: Address resolves to name
- GIVEN a stored address
- WHEN the UI lists it
- THEN the display name is shown, with the address available as detail

### Requirement: PII visibility

The system MUST show full contact data (email, entity, department) only to the
Owner and Payroll roles; every other role MUST see the display name only.

#### Scenario: Treasurer sees name only
- GIVEN a Treasurer session
- WHEN it opens the directory
- THEN it sees names and addresses but not email, entity, or department

#### Scenario: Owner sees full contact
- GIVEN an Owner session
- WHEN it opens the directory
- THEN it sees full contact data

### Requirement: Per-tenant isolation

The system MUST scope directory entries to a single tenant and MUST NOT leak
entries across tenants.

#### Scenario: Cross-tenant access denied
- GIVEN a user of tenant A
- WHEN it requests a directory entry of tenant B
- THEN the system returns 404/403

### Requirement: CRUD by human name

The system MUST allow searching and editing directory entries by human name
rather than raw address.

#### Scenario: Search by name
- GIVEN a populated directory
- WHEN a user searches "Ana"
- THEN matching people are returned before any address is required
