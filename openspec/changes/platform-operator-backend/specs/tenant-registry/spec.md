# tenant-registry Specification

## Purpose

Defines how tenant deployment records and their lifecycle metadata are stored
and kept consistent across the filesystem (git-tracked JSON) and the database
index.

## Requirements

### Requirement: Deployment record generation

The system MUST generate a deployment record per tenant containing addresses,
policy ids, and tenant parameters, and MUST keep it git-tracked.

#### Scenario: Record generated on provisioning
- GIVEN a new tenant
- WHEN provisioning runs
- THEN a deployment file is written and indexed in the DB

### Requirement: Lifecycle status

The system MUST track tenant status as one of `active`, `suspended`, or
`archived`, with timestamps and the actor who changed it.

#### Scenario: Suspend is off-chain only
- GIVEN an active tenant
- WHEN an operator suspends it
- THEN status becomes `suspended` and on-chain assets are untouched

### Requirement: Archive gated on on-chain close

The system MUST allow archiving a tenant only after the treasury is closed
on-chain.

#### Scenario: Archive blocked while funds remain
- GIVEN an active treasury with funds
- WHEN an operator tries to archive the tenant
- THEN the system rejects until the on-chain close is recorded

#### Scenario: Archive after close
- GIVEN a recorded on-chain close
- WHEN archive runs
- THEN the tenant becomes `archived` and remains readable as history

### Requirement: Tenant identity uniqueness

The system MUST reject creating a tenant whose name or instance already exists.

#### Scenario: Duplicate tenant name
- GIVEN tenant "acme" exists
- WHEN creation for "acme" is attempted
- THEN the system rejects with a conflict error
