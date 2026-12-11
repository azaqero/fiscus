# ADR-0013 — Wallet connect and sign-in are separate steps

- Status: Accepted
- Date: 2026-12-11
- Deciders: team (hackathon)

## Context

The frontend has two surfaces with different requirements:

- **Public page (`/`, `ProductApp`)** is local-first: it reads the chain from a
  Blockfrost-compatible URL kept in `localStorage` and builds/signs transactions
  directly with a CIP-30 wallet. It must keep working with **no platform backend
  running**.
- **Workspace (`/app`)** is role-scoped. Roles and tenants come from the platform
  backend (ADR-0011) over an httpOnly session cookie, validated by
  `GET /me`, `/auth/nonce` and `/auth/login`.

Both surfaces call `BrowserWallet.enable(name)`, which made "connect wallet" and
"sign in" look like the same action. They are not: one grants local signing
permission, the other proves key ownership to a backend.

## Decision

1. **Connect** = `BrowserWallet.enable()` + `getChangeAddress()`. No signature,
   no network call to the platform. State lives in React memory and is lost on
   reload. It is only permission to ask the wallet to sign a transaction later.
2. **Sign in** = connect + `wallet.signData(address, nonce)` + `POST /auth/login`.
   The signature proves ownership of the key; the backend answers with the
   session, the role set and the active tenant. Without it, `/app` redirects to
   `/login`.
3. **Keep both mechanisms, unify the entry point.** `WalletAuthAction` is the
   single button, with three states: "Connect wallet" (not connected),
   "Enter workspace" (connected, no session — it chains `signData` + login in
   place and routes to the role screen), and "Go to your workspace" / link
   (signed in, via `WorkspaceLink`). The label must never claim a state the user
   is not in, and the second wallet prompt appears only when the user asks for
   the workspace.
4. **Never authorize by address alone.** An extension can report any address; only
   a signature proves the user controls the key.

## Consequences

- The public page remains usable with no backend and no signature prompt.
- The second prompt is deferred: read-only visitors never see it, and a connected
  visitor signs in without leaving the public page.
- Entering the workspace costs a second wallet prompt (enable, then sign message).
  This is the standard CIP-30 flow and is expected.
- Role-scoped UI is unreachable without a valid backend session.
- Two states exist in the browser (`connected`, `signed-in`) and the UI must
  derive every workspace call to action from the session, not from the wallet.

## Alternatives considered

- **A single "Connect" that also signs in.** Rejected: it breaks the public page
  when the platform backend is down and forces a signature prompt on read-only
  visitors.
- **Trust the address returned by `enable()` as authentication.** Rejected:
  spoofable; no proof of key ownership.
- **One button with two prompts, always in sequence.** Rejected for the public
  page (same reason as above); acceptable inside `/app`, where the session is
  already required.

## References

- `frontend/lib/api.ts` — httpOnly-cookie client, `/auth/nonce`, `/auth/login`.
- `frontend/components/ProductApp.tsx` — connect, chain reads, tx signing.
- `frontend/components/Login.tsx` — `signData` + login, then `landingPath`.
- `frontend/components/WorkspaceLink.tsx` — session-aware call to action.
- ADR-0011 — platform backend and CIP-30 auth.
