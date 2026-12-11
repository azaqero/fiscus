# Protocol specification

This folder holds the **specification** of fiscus: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature. Add new ones next to the existing ones
  and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`treasury.md`](treasury.md): the treasury — a contracts-library smart wallet
  with a 2-of-3 floor, a monthly ADA cap and a recipient allowlist.
- [`vesting.md`](vesting.md): salary and grant streams on the contracts-library
  linear vesting validator (cliff modeled by `start_time`).
- [`receipt.md`](receipt.md): the project's own `disbursement_receipt` minting
  policy — the on-chain audit trail.
- [`roles.md`](roles.md): the real-world roles that operate a deployment, their
  capabilities, separation of duties, and UI visibility per role.
