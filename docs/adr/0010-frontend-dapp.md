# ADR-0010 — Frontend dApp: local-first Next.js (server), CIP-30 read + claim + deposit + demo runner

- Status: Accepted (demo runner retired — the frontend is the demo surface)
- Date: 2026-12-10
- Deciders: team (hackathon)

## Context

T4 adds a browser frontend so the product is visible beyond the CLI. The repo
already has a browser-safe core (`off-chain/src/index.ts`), a per-tenant
deployment record (`deployments/<tenant>.json`, ADR-0009) and a CLI that does
every operation (`deposit`, `pay`, `lock`, `claim`, `cancel`, `onboard`), plus
`just demo` (ephemeral Yaci devnet, three throwaway keys, full flow).

**How the hackathon judges** (kickoff transcript, 2026-12-10):

- Repo-based: an automated system forks the public repo at the deadline;
  only that commit is reviewed.
- Required: `just build` / `just test` green (incl. devnet e2e), validators on
  **preprod** with addresses/policy ids in the README, public repo, team +
  overview in the README, and an **example `.env` the judges fill with their own
  keys to try the deployment** ([20:43]).
- **A reproducible local frontend is required** ([19:51]): *"we want to have a
  way to reproduce the same exact website locally."*
- A **hosted** frontend is an optional extra ([19:10]), not judged.

Implications: the judged frontend is run **locally from the repo with the
judges' own keys**; there is no public-URL requirement. Because it runs locally,
the real 2-of-3 flow is available live (`just demo`). The team's shared host (no
SSH, no package installs) is therefore irrelevant — **we do not ship a hosted
build**.

Other constraints: no secrets in the browser (any mnemonic stays in
`.env.local`; the provider key is user-supplied per hackathon rule); multi-tenant
is a resolver, not a fork (ADR-0009); follow the AGENTS.md golden rules (own
`Justfile`, per-component `dev` not aggregated).

## Decision

Build a **Next.js (App Router) + TypeScript app** under `frontend/` that runs
**locally with its Node server**. There is **no static export and no hosted
build**; the judged surface is `just frontend` on the judge's machine.

### Integration

- **Client for chain interaction**: wallet + provider run in the browser. Reuse
  `claimParts` / `depositParts` from `fiscus-off-chain`; do not duplicate
  transaction building.
- **Provider is user-supplied** (hackathon rule): a "provider settings" panel
  takes base URL + key (Demeter/Blockfrost-compatible, or the local devnet URL)
  and stores it in `localStorage`; `NEXT_PUBLIC_*` are only defaults. Nothing
  secret is committed.
- **Tenant** resolved from a bundled `deployments/<tenant>.json`, selected by
  `NEXT_PUBLIC_TENANT` (default `demo`), copied into `public/deployments/` at
  dev/build.
- **Server routes are local-only** by nature (they need the repo, Node, and a
  local devnet). They are the reason we keep a Node runtime instead of a static
  build.

### Two surfaces: product (`/`) and operator console (`/console`)

- `/` is the **product surface**, role-aware and brand-first (FISCUS). After a
  wallet connects, the app derives the viewer's role from their payment key hash:
  `auditor` if it equals the configured auditor (key hash or address); else
  `treasury` if it is a member/admin; else `beneficiary` if a vesting stream names
  it; else `visitor` (public read + deposit). The layout adapts: treasury signers
  see the position + signers + funding; auditors see the outflow ledger as the
  focus; beneficiaries see their streams with progress and a Claim action.
- `/console` keeps the raw operator console (provider/wallet debug, deposit/claim,
  auditor list, and the real `just demo` runner). It is linked from the product
  footer so the judge can still trigger the live 2-of-3 demo.
- The period-cap usage shown in the product header is read from the treasury
  datum's period-limit spender state (`SpendingPeriodState`), i.e. the real spent
  lovelace for the current bucket, not a client guess.

### MVP scope

1. **Connect** a CIP-30 wallet (Eternl/any) via Mesh's browser wallet
   (`BrowserWallet` / `CardanoBrowserWallet`), client-only.
2. **Treasury view**: address, balance, treasury NFT, spender policy ids and
   receipt policy id from the deployment record.
3. **Vesting streams for the connected wallet**: query the global vesting
   address, decode datums, keep streams whose `beneficiary` is the connected
   key, show *vested / claimable now / remaining*, and a one-click **Claim**
   (single-signer).
4. **Deposit**: single-signer funding of the treasury via the same
   `depositParts` the CLI uses.
5. **Auditor view**: receipts whose output payment credential is the configured
   auditor address, with tx hash and category.
6. **2-of-3 / full-flow demo runner (real, local).** A `POST /api/demo` server
   route spawns the same script as `just demo` and **streams its output** (SSE
   or chunked) to a UI panel. The judge clicks "Ejecutar demo" and watches the
   actual run: settings → wallet → spenders → receipt → deposit → pay with
   receipt → over-cap rejection → vesting claim. Throwaway keys, real tx hashes,
   real rejection. The CLI (`just demo`) remains available for those who prefer
   the terminal. No fabricated data.
7. **Out of scope**: driving a 2-of-3 treasury payment from two browser wallets
   in one session (multi-wallet coordination / off-chain state). It stays in the
   demo runner / CLI, which run locally.

## Consequences

- The judged surface is reproducible locally with the judges' own keys, meeting
  the stated requirement; no hosting dependency.
- The 2-of-3/flow panel is backed by a **real local `just demo` run**, streamed
  from a server route — not simulated and not fake hashes.
- **Provider key is safe by construction**: entered by the user at runtime or via
  env default; never committed.
- Chain rules (cap, allowlist, 2-of-3, receipt destination) are enforced
  **on-chain**; the browser needs no server to authorize anything. The server is
  used only to spawn the local demo process.
- **Local-only server routes** must not be exposed to a remote deployment as-is
  (they spawn local processes). This is acceptable because we do not ship a
  hosted build; if that changes, these routes move behind auth/sandboxing.
- `frontend/` gets its own `Justfile` (`build`/`test`/`clean`); the root `just
  build`/`just test` include the frontend typecheck/demo-script check so "green"
  stays honest. `just frontend` runs the local dev server (per-component `dev`,
  not aggregated).
- **Stack justification**: Next.js is what the team already uses and it gives a
  Node runtime for the local demo route. Vite + a separate tiny server would
  work but adds a second process; Next keeps one. Static export is not used.
- Multi-tenant: the deployment record is the single source of truth; a bad
  record shows the wrong tenant's read-only data (ADR-0009 caveat); signing is
  gated by the beneficiary/admin key.

## Alternatives considered

- **Static export + optional hosted build.** Dropped: the judged path is local,
  the team's host cannot run a Node build/server, and static export forbids the
  local demo route. No value for judging.
- **Simulated 2-of-3 (fake hashes).** Rejected: the real `just demo` runs
  locally, so a simulation would be dishonest.
- **Vite + a separate demo server.** Works, but two processes and no framework
  advantage over Next, which the team already knows.
- **Full interactive dApp (2-of-3 from two browser wallets in one session).**
  Deferred: needs two wallets + off-chain coordination (propose → approve). The
  demo runner/CLI proves the flow locally.
- **Read-only dashboard (no signing).** Rejected: loses the claim + deposit
  product moments, both single-signer and safe.
- **Per-tenant build.** Rejected per ADR-0009.

## References

- `docs/adr/0009-multi-tenant-deployments.md`
- `docs/adr/0002-disbursement-receipts.md`
- `off-chain/src/index.ts`, `off-chain/src/vesting.ts`, `off-chain/src/treasury.ts`
- `docs/internal/decisiones-abiertas.md` (demo strategy B1/B2/B3)
- Kickoff transcript `00 - pre-kickoff/02 - TRANSCRIPT.txt` ([19:10], [19:51],
  [20:43])
- Mesh browser wallet docs (CIP-30 `enable`, plan/payer/signer)
