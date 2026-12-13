# fiscus

**A treasury that cannot spend without leaving a receipt.**

Policy-controlled treasury outflows, vesting streams, and one on-chain
`disbursement_receipt` per movement of money — payouts, stream funding, claims
and recoveries included. Live on preprod, built on `contracts-library`; the only
custom validator is the receipt policy. See [`spec/`](spec/) for the protocol
specification and [`spec/roles.md`](spec/roles.md) for the role model.

> “Handing an allocator or auditor a policy-controlled disbursement trail by
> default.” — AlphaGrowth, the capability Cardano is missing.

**The 60-second difference**

- **One receipt per outflow, not per batch.** A payout, a stream funding, a
  beneficiary claim and a vesting recovery each mint their own receipt. A
  batch-level record hides individual claims; this trail does not.
- **The category and the auditor are in the policy id.** Not an app convention a
  payer can change; changing the auditor means deploying a new policy.
- **One accounting model for treasury and vesting.** The period cap bounds
  commitments (payouts and stream funding); a claim moves money already budgeted
  and is never counted twice (ADR-0007).
- **Small on-chain surface.** Treasury, vesting and settings are IOG
  `contracts-library` components; the novel logic is one policy an auditor can
  read in a sitting.

**Proof:** live preprod payout [`7241c37b…`](https://preprod.cardanoscan.io/transaction/7241c37b2eefd1d191d592767d931595545dbc81846ee800cae6bdca7d7232d8)
· one-signer and non-allowlisted payouts refused on preprod · 22 validator
checks · 10 off-chain + 39 frontend tests · `just frontend` in one command.

**Start here:** [run the app](#run-the-app-in-one-command) · [what you need](#before-you-run) · [preprod evidence](#live-on-preprod) · [how it differs](#how-this-differs-from-a-treasury-dashboard) · [security evidence](SECURITY.md)

## Team

Solo submission — Gustavo (`@azaqero` on GitHub), 18 years shipping and
operating production systems. Profile: [consultores-tic.com](https://consultores-tic.com).

**Pitch:** [`Fiscus-pitch.pdf`](Fiscus-pitch.pdf) · **Security:** [`SECURITY.md`](SECURITY.md)

## License

[Apache-2.0](LICENSE). The protocol and the receipt policy are open source.
Fiscus sells the hosted service, support and enterprise features, not the code.


## Live on Preprod

Deployed on the Cardano **preprod** testnet. Parameters: 2-of-3 signers, a
50 ADA cap per 5-minute period (a compressed demo bucket; the production
interval is 30 days), and a recipient allowlist.

| Role | Script address / policy ID |
|---|---|
| Treasury (smart wallet) | `addr_test1wqwqkndlra6uxuzs5fuj9msck9wzem773mhqzlp4qjnll2syeaxl2` |
| Treasury NFT policy | `1c0b4dbf1f75c37050a27922ee18b15c2cefde8eee017c3504a7ffaa` (asset name `fiscus-preprod`) |
| Period-limit spender (cap) | `stake_test17qcenmnduneyu77ujaxqucukk4u8ejzehealf4kpmzsyllslzl7sc` — hash `3199ee6de4f24e7bdc974c0e6396b5787cc859be7bf4d6c1d8a04ffe` |
| Allowlist spender | `stake_test17pwsw5drt0vcp4g3dk46k9aay8hm3qr3lgennz2xrg56yqcuuu5dt` — hash `5d0751a35bd980d5116dabab17bd21efb88071fa333989461a29a203` |
| Settings policy (typed `WalletConfig`) | `fbcc9e1ba1f301e9204f963d592e5aa5624c3ccfc9082d0adda778c1` |
| Disbursement receipt policy | `2d80c9a9b241dbda636021c39f0e662bdf1d18e5eeb22fb7c4995d24` |
| Vesting (global linear stream) | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` — spend validator, **no minting policy** (it mints nothing) |

Treasury parameters, signer key hashes, allowlist and the onboarding
transaction hashes are in [`deployments/preprod.json`](deployments/preprod.json).
Verify the deployment read-only against the chain with `just verify preprod`.

The treasury has run on preprod: a 2-signer payout landed
(tx `7241c37b2eef…`) and minted its receipt, while the same payout with one
signer and the same payout to a non-allowlisted address were refused by the
validators and never reached a block. Details in [`SECURITY.md`](SECURITY.md).

## Before you run

Requirements for the judged path:

- **Node 22+** (declared in every `package.json`; CI uses 22).
- **[`just`](https://just.systems)** on your PATH.
- **Aiken** (`aiken`) for `just build` / `just test`; CI pins `v1.1.24`.
- Optional: **`yaci-devkit`** (`npm i -g @bloxbean/yaci-devkit`) for `just demo`
  and the devnet e2e. Without it the devnet test skips cleanly.
- Optional: **PostgreSQL** — only for the operator backend (`platform/`). The
  protocol, the CLI, the dApp and `just test` do not need it.

| You want to… | Needs |
|---|---|
| build and test the protocol | Node, `just`, Aiken |
| run the dApp against preprod | Node, `just`; a Blockfrost-compatible provider URL, pasted in the UI |
| run the full flow and the attacks on a local devnet | the above + `yaci-devkit` |
| run the operator workspace, RBAC, billing, approvals | the platform backend + PostgreSQL |

## Run the app in one command

```bash
cp .env.example .env          # once; leave DEMETER_API_KEY blank if you use the UI
just frontend                 # installs, syncs the deployment record, serves
```

Open <http://localhost:3000>, connect a CIP-30 wallet (Lace or Eternl on
preprod) and paste a Blockfrost-compatible provider URL in the settings panel
(Demeter preprod works; the key is entered at runtime and never committed).
The app reads the tenant record from `deployments/preprod.json`, so it shows the
live preprod treasury without any extra configuration.

### Static export (optional)

For a host without Node or SSH, build the static app and upload `frontend/out/`:

```bash
just -f frontend/Justfile build-static
```

The public treasury page works with a runtime provider key. The operator
workspace (`/app`) still needs the platform backend and PostgreSQL; without it,
`/app` sends you to `/login` with an explanation. The judged path does not
depend on the hosted build.

The public page (`/`) is chain-only: rules, balance, streams, claims, deposits
and auditor receipts come from the chain. The operator workspace (`/app` —
approvals, billing, reports, directory, roles) is served by `platform/` and
needs PostgreSQL; without it, `/app` sends you to `/login`, which explains why.
The judged path does not depend on it.

## How this differs from a treasury dashboard

- **One receipt per outflow, not one per batch.** A treasury payout, a stream
  funding, a beneficiary claim and a vesting recovery each mint their own
  receipt. A batch-level record hides individual claims; here every movement of
  money is its own verifiable entry.
- **The label and the auditor are part of the policy id.** The category is
  enforced by the minting policy, and the receipt output must pay the configured
  auditor. Neither is an app convention that a payer can change; changing the
  auditor means deploying a new policy.
- **One accounting model for treasury and vesting.** The period cap bounds
  *commitments* (payouts and stream funding); a claim moves money already
  budgeted and is never counted twice. Vesting is not a separate tool bolted on:
  a stream funded by the treasury is a capped, receipted outflow (ADR-0007).
- **The only custom validator is the receipt.** Treasury, vesting and settings
  are IOG `contracts-library` components. Less new on-chain surface, and the
  novel logic is isolated in one policy an auditor can read in a sitting.

## Why now

Cardano's DeFi ecosystem audit (AlphaGrowth, baseline September 2026) scores the
*multisig, smart accounts and treasury tooling* category at **43.8/100** and
classifies the gap as a **missing capability**: demand exists, the capability
does not. The report's own wording is the brief:

> "Handing an allocator or auditor a policy-controlled disbursement trail by
> default."

Fiscus is that trail. See [References](#references).

## Architecture

```
fiscus/
├── Justfile                    # Task orchestration
├── AGENTS.md                   # Guidance for AI coding agents (CLAUDE.md imports it)
├── core/                       # @fiscus/core — shared browser-safe chain logic + role contract
├── on-chain/                   # Aiken — receipt validator + contracts-library (treasury/vesting)
├── off-chain/                  # MeshJS CLI — onboarding, treasury/vesting operations
├── frontend/                   # Next.js dApp (role-scoped UI)
├── devnet/                     # Yaci DevKit — local throwaway chain
├── blueprint/                  # CIP-57 Plutus blueprint (built from on-chain)
├── deployments/                # Per-tenant deployment records (JSON)
├── spec/                       # Protocol specification (plain Markdown)
├── openspec/                   # SDD change artifacts
└── README.md
```

## Quick Start

```bash
just build    # Build all components (on-chain first, so the blueprint exists)
just test     # Build the blueprint, then run every component's tests in order
just demo     # Ephemeral devnet: onboarding, payout + receipt, every attack
just clean    # Remove build artifacts
```

`just test` is green on a bare machine. The platform suite is the only part that
needs PostgreSQL, so it is opt-in through `PLATFORM_TEST_DB_URL`; without it the
aggregate prints `platform · tests skipped` and exits 0. To run it:

```bash
PLATFORM_TEST_DB_URL=postgres://fiscus:fiscus@localhost:5432/fiscus just test-platform
```

## Development

`build`, `test` and `clean` are the only aggregated targets. Long-running modes
(watch, persistent devnet) are per component: list them with
`just -f <dir>/Justfile --list` and run one directly, e.g.
`just -f devnet/Justfile dev`.

## Tests

| Suite | Command | Cases |
|---|---|---|
| Receipt validator (Aiken) | `just test-on-chain` | 22 checks |
| Cap accounting + deployment records | `just test-off-chain` | 10 |
| Frontend (typecheck + component tests) | `just test-frontend` | 39 |
| Platform (opt-in, needs PostgreSQL) | `PLATFORM_TEST_DB_URL=… just test-platform` | 122 |
| Devnet end-to-end | `just test-integration` / `just demo` | smoke + treasury integration (11 checks) |

## CI

`.github/workflows/ci.yml` runs on every push and pull request:

- **on-chain** — `aiken check` and `aiken build` with the pinned compiler
  (`v1.1.24`), then the blueprint is copied for the consumers.
- **core** — install and typecheck (`npm run typecheck`). The consumers rebuild it
  with `npm run build` so the generated blueprint module exists.
- **platform** — Postgres service, typecheck, the full test suite and `just e2e`
  (two-phase onboarding, role assignment, report exports).
- **frontend** — typecheck, vitest and `next build`.

Not in CI: the devnet/preprod integration run, which needs Yaci DevKit and funded
keys. Run it locally with `just test-integration` and `just demo`.

## On-chain: Aiken

The `on-chain/` directory contains the smart contract logic written in Aiken.

```bash
just build-on-chain
just test-on-chain
```

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

## contracts-library (beta)

The treasury (a `smart_wallet`) and the vesting streams reuse IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library): the
treasury enforces a 2-of-3 floor, a per-period ADA cap and a recipient
allowlist; vesting is the library's linear validator. Library validators ship
precompiled in `@contracts-library/meshjs` and are not in `blueprint/plutus.json`.
The project's own validator is the `disbursement_receipt` minting policy, built
from `on-chain/`. See [`spec/treasury.md`](spec/treasury.md),
[`spec/vesting.md`](spec/vesting.md) and [`spec/receipt.md`](spec/receipt.md).

The library is pre-release and not audited: keep the Aiken and npm package
versions pinned and bump them together.

## Shared API (CLI + frontend)

`core/src/api.ts` (published as `@fiscus/core`) is the browser-safe API: it
holds the reads (treasury UTxO, balance, vesting streams, auditor receipts,
period-cap usage) and the parts builders (deposit, claim + receipt) exactly
once. The CLI (`off-chain/src/operations.ts`), the frontend
(`frontend/lib/chain.ts`) and the platform backend all consume `@fiscus/core`;
only the signer/submitter differs (MeshWallet vs CIP-30 BrowserWallet). Admin
operations that need a secret stay Node-only in `off-chain/src/operations.ts`.

## Frontend auth (connect vs. sign-in)

The public page and the workspace use the wallet differently. **Connect** only
asks the extension for the address so the page can read the chain and sign
transactions; it creates no session and is lost on reload. **Sign in** additionally
signs a nonce (`signData`) so the platform backend can prove key ownership and
return your roles and tenant; `/app` is unreachable without it. The rule of thumb:
connect = local signing permission, sign in = authenticated workspace. The
masthead exposes one button that walks those states in place ("Connect wallet" →
"Enter workspace" → "Go to your workspace"). Full rationale and the rejected
alternatives: [ADR-0013](docs/adr/0013-wallet-connect-vs-sign-in.md).

## Platform backend (`platform/`)

A **Hono** service for the Platform Operator: tenant provisioning/lifecycle,
CIP-30 operator/user auth, RBAC guards (from the `@fiscus/core` role contract),
an on-chain `audit_log`, and a per-tenant contact directory with role-filtered
PII. It uses PostgreSQL (`PLATFORM_DB_URL`) and the shared `@fiscus/core`.

```bash
just -f platform/Justfile build
just -f platform/Justfile test
PLATFORM_BACKEND=1 PLATFORM_DB_URL=postgres://fiscus:fiscus@localhost:5432/fiscus \
  just -f platform/Justfile dev
```

Endpoints: `/auth/nonce`, `/auth/login`, `/auth/logout`, `/me`, `/tenants[...]`,
`/tenants/:id/roles`, `/tenants/:id/directory`, `/tenants/:id/reports[...]`.
Roles come from the DB, with an on-chain mirror documented as a future
(**hybrid**) option. **Two-phase onboarding** is implemented:

```bash
# 1. Operator prepares an unsigned tx (paid by the Owner's address)
POST /tenants/:id/provision  { "ownerAddress": "addr_test1…", "parameters": { … } }
# 2. Owner signs the returned `unsignedTx` with CIP-30 `signTx`
# 3. Operator submits the signed bytes
POST /tenants/:id/submit     { "step": "settings|wallet", "tx": "<signed CBOR>" }
```

Provisioning is resumable: it creates the git-tracked deployment record, derives
the signless steps (spenders, receipt), and advances one transaction step at a
time (`settings` → `wallet` → `done`). The Owner address must hash to the
tenant's owner key hash, and the Owner is forced to be the treasury admin and a
member, so the prepared tx needs their signature. No tenant key is stored
server-side.

Reports are cache-first. A `GET` on an empty cache lazily fills from the chain;
`POST /tenants/:id/reports/:type/refresh` forces a re-read. The chain source uses
the browser-safe reads in `@fiscus/core` with a Mesh provider resolved from the
shared `.env` seam: `INDEXER_URL` (local devnet) or `DEMETER_API_KEY` +
`CARDANO_NETWORK` (Demeter). Each tenant's deployment record is read from
`PLATFORM_DEPLOYMENTS_DIR` (or `deployments/`); auditor receipts become `receipt`
events and vesting streams funded by the tenant's treasury become `stream`
events. Without a provider the report endpoints stay read-only/cached and the
refresh endpoint returns `501`.

## Admin operations

```bash
just verify <tenant>                                   # read-only on-chain report
just update-allowlist <tenant> <addr1,addr2,...>       # admin UpdatePermissions
just update-cap <tenant> <ada> <interval-min>          # admin UpdatePermissions
just config-propose <tenant> --members h1,h2,... --threshold N
just config-apply <tenant> --members h1,h2,... --threshold N
just reonboard <tenant> --as <new-tenant>              # fresh treasury, same params
```

All updates are admin-only; add `--signer <mnemonic>` when the admin key is not
the operator wallet. `update-allowlist`/`update-cap` swap the delegated spender
scripts in place. `config-propose`/`config-apply` change the M-of-N floor through
the Settings contract (respecting `applyDelayMs`). `reonboard` creates a new
deployment record with the same parameters plus the vesting address in the
allowlist, then runs onboarding; point `NEXT_PUBLIC_TENANT` at the new tenant.
The admin, auditor, receipt policy and vesting script are compile-time
parameters: changing them requires a new deployment (re-onboard).

The CLI writes `deployments/<tenant>.json`; the frontend reads a generated copy
in `frontend/public/deployments/` (gitignored). After a CLI settings update while
the app is running, refresh that copy with `just sync-deployments` and reload.
Settings updates are CLI-only by design — see
[`docs/settings-and-deployment-record.md`](docs/settings-and-deployment-record.md)
for why the on-chain state and the deployment record must stay in sync.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

With a persistent devnet up (`just -f devnet/Justfile dev`), the off-chain
treasury integration test is collected too and runs the same onboarding, payout
and cap-rejection flow against it. Without a devnet it is not collected, so a
plain `just test` has no skipped test file.

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in [`.env`](.env) — which every component reads at runtime. This project targets **preprod** by default:

```bash
CARDANO_NETWORK=preprod
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks also require a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`) — set it alongside `CARDANO_NETWORK` in `.env`.

## References

- AlphaGrowth, *Cardano DeFi ecosystem audit* (baseline September 2026):
  [report](https://bafybeibw2hkvqy7bjb3j2rvirhexgf42prquwm4ci4qpcjk2zox7n3axpa.ipfs.inbrowser.link/)
- Cardano DevX Hackathon, rules and kickoff: <https://alwaystrue.io/hackathon>
- IOG `contracts-library`: <https://github.com/input-output-hk/contracts-library>
- `cardano-init`: <https://github.com/input-output-hk/cardano-init>
- Protocol specification: [`spec/`](spec/) · decisions: [`docs/adr/`](docs/adr/) ·
  security evidence: [`SECURITY.md`](SECURITY.md)
