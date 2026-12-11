# chain-cache Specification

## Purpose

Defines a derived DB projection of on-chain events used by reports and other
reads, so the app answers fast without giving up verifiability. The chain
remains the source of truth; the cache is always rebuildable.

## Requirements

### Requirement: Cache-first read

The system MUST serve cached on-chain data from the DB when present and fresh.

#### Scenario: Cache hit
- GIVEN an event already cached
- WHEN a report requests it
- THEN the data is served from the DB without a chain call

### Requirement: Lazy fill on miss

The system MUST query the chain when requested data is not cached, and persist
the result.

#### Scenario: Cache miss fills from chain
- GIVEN an event not cached
- WHEN a report requests it
- THEN the system reads the chain and upserts the event

### Requirement: Forced refresh

The system MUST let an authorized user force a re-read from the chain that
updates the cache.

#### Scenario: Auditor refreshes
- GIVEN an Auditor viewing a report
- WHEN it requests refresh
- THEN the system re-reads the chain and updates the cached rows

### Requirement: Provenance and as-of

The system MUST store `source`, `slot`, and `last_synced_at` per cached row and
MUST expose an as-of marker in reports.

#### Scenario: As-of shown
- GIVEN a report built from cached data
- WHEN it renders
- THEN it shows the as-of slot/time

### Requirement: Idempotent upsert and reorg handling

The system MUST upsert by `tx_hash + output_index`, MUST NOT duplicate events,
and MUST re-sync on a detected reorg.

#### Scenario: Re-processing same event
- GIVEN an event already cached
- WHEN it is read again from the chain
- THEN the row is updated in place, not duplicated

### Requirement: Mutable state TTL

The system MUST apply a short TTL or refresh to mutable state (e.g., period
usage) instead of treating it as immutable.

#### Scenario: Stale mutable state refreshes
- GIVEN cached period usage past its TTL
- WHEN requested
- THEN the system refreshes it from the chain
