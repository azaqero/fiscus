# ADR-0003 — Model the cliff as vesting `start_time`

- Status: Accepted
- Date: 2026-12-10

## Context

Grants need a **cliff**: no tokens vest for an initial period, then the schedule
runs. The contracts-library vesting validator is linear only:

```
vested(now) = 0                          if now <= start
              total                      if now >= end
              total*(now-start)/(end-start) otherwise
```

## Decision

Model the cliff by setting `start_time` to the cliff end:

- salary: `start = now`, `end = now + 12 months`;
- grant: `start = cliff_end`, `end = cliff_end + duration`, and
  `recovery_time > end_time` (the validator enforces this).

No custom validator, no extra datum fields.

## Consequences

- "Cliff" is a configuration convention, not a distinct on-chain state. The
  vesting curve is identical to a linear schedule that begins at the cliff.
- During the cliff the beneficiary can still submit a claim, but the vested
  quantity is 0 and the remainder rule keeps everything locked; not a security
  issue.
- Off-chain code (and the UI) must present it as a cliff using the datum dates;
  nothing on chain distinguishes it from a delayed start.
- If a real cliff (e.g. a claim blocked, or a partial unlock event) is ever
  required, this needs a new validator — out of MVP scope.

## Alternatives considered

- **Custom validator with an explicit `cliff` field.** Correct but new on-chain
  logic and tests; rejected for scope and security.
- **Two-step lock (nothing then lock again).** Two UTxOs, worse UX, no benefit.

## References

- `spec/vesting.md`
- `contracts_library/vesting/linear.ak` (`vested_quantity`)
