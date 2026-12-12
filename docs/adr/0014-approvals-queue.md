# ADR-0014 — Approvals queue for M-of-N treasury transactions

- Status: Accepted (backend implemented; approvals panel pending)
- Date: 2026-12-11
- Deciders: team (hackathon)

## Context

Treasury outflows, stream funding and policy updates all spend from a
multisignature treasury with an M-of-N floor. Today only the CLI can do them:
it holds the signer wallets, builds the transaction, signs with each and
submits. In the browser each signer has their own CIP-30 wallet, so the
signatures must be collected over time instead of in one process.

The parts builders already live in `@fiscus/core` (`spendParts`,
`lockStreamParts`, `proposeWalletConfigParts`, `applyWalletConfigParts`) and
`core/src/tx.ts` exposes `buildUnsignedTx` for prepare/submit flows. Only the
coordination state is missing.

## Decision

1. **A proposal is a row.** It stores the unsigned transaction CBOR, its hash,
   the tenant, the kind (`payment | stream | policy`), the required signature
   count, an expiry and the creator. The unsigned transaction is immutable.
2. **One signature per treasury member.** Each signer returns a partially
   signed transaction. The server parses it, extracts the Vkey witnesses, and
   accepts only a witness whose key hash equals the authenticated session key
   hash. Storing anything else is a way to forge attribution.
3. **The threshold comes from the deployment**, not from the request. The
   requester may propose a higher threshold, never a lower one than
   `parameters.threshold`.
4. **Submit once ready.** When the number of distinct witnesses reaches the
   threshold, the coordinator merges them onto the unsigned transaction
   (`addVKeyWitnessesToTransaction`) and submits through the configured chain
   provider. Without a provider the proposal stays `ready` and the submit
   endpoint returns 501.
5. **Expiry is enforced.** An expired proposal cannot gain signatures and is
   reported as `expired`.

### API

```
GET    /tenants/:id/proposals
POST   /tenants/:id/proposals          { kind, description, unsignedTx, txHash, required, expiresAt }
GET    /tenants/:id/proposals/:pid
DELETE /tenants/:id/proposals/:pid     (pending only)
POST   /tenants/:id/proposals/:pid/signatures   { signedTx }   (phase 2)
POST   /tenants/:id/proposals/:pid/submit                      (phase 2)
```

Creation is guarded by the capability the kind needs (`payment:prepare`,
`stream:manage`, `tenant:settings`); signing by `payment:approve`.

## Consequences

- The browser can propose, list and sign without the backend ever holding a key.
- Multi-signature UX becomes asynchronous: a proposal can wait hours between
  signatures, so the UI must show progress and expiry clearly.
- A proposal is not a queue of intent only: its bytes are fixed, so a signer
  knows exactly what they approve.
- Phase 2 needs a transaction fixture to test witness extraction and merging.
  That test is the gate before the submit path is enabled.

## Phases

1. **Implemented:** schema, migration, create/list/get/cancel, validation,
   capability guards, audit, tests.
2. **Implemented:** signature ingestion (body-hash binding, witness attribution
   by session key hash, dedupe), threshold transition to `ready`, merge and
   submit. Covered with a real devnet transaction fixture
   (`off-chain/test/fixtures/signed-tx.json`).
3. **Pending:** the approvals panel in the frontend (sign, poll, badge).

## Alternatives considered

- **Server-held signer keys.** Rejected: the platform must never hold treasury
  keys.
- **`signData` only over the tx hash.** Rejected: it proves intent but cannot
  produce a transaction witness, so the backend would still need a signature it
  cannot create.
- **Trust the client's signed transaction without checking the witness.** Rejected:
  attribution would be forgeable.

## References

- `platform/src/proposals.ts`, `platform/src/db/migrations/0001_proposals.sql`.
- `core/src/tx.ts` (`buildUnsignedTx`), `core/src/treasury.ts` (`spendParts`).
- ADR-0013 (wallet connect vs sign-in), ADR-0011 (platform backend).
