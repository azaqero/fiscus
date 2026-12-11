# Proposal: Wallet Login + Role UI

## Intent

Today the frontend identifies a wallet and infers one of four roles locally.
Real organizations need users to log in by proving wallet ownership, then see
only what their assigned role allows, for the tenant they belong to.
Non-technical users must reach the product without touching chain concepts.

## Scope

### In Scope
- **Wallet login**: CIP-30 connect + sign a nonce; backend session; reconnect on
  reload.
- **Only landing + login** for unauthenticated users.
- **Organization selector** when a wallet belongs to multiple tenants.
- Roles fetched per tenant from the **Change A backend** (DB is source of truth).
- **Role-based landing dashboard** + route guards: render only screens allowed
  by the `spec/roles.md` UI matrix.
- Replaces the ad-hoc four-role detection with the eight-role model.

### Out of Scope
- Backend auth/RBAC internals (Change A); reports (Change C); payment logic;
  operator console UI.

## Capabilities

### New Capabilities
- `wallet-session`: connect, sign nonce, session, organization selection.
- `role-views`: per-role dashboards, route guards, UI visibility.

### Modified Capabilities
None.

## Approach

Next.js app; MeshJS `BrowserWallet` for connect and `signData`; a session token
from the backend; an auth context loads user, tenant, and roles; a role→route
map renders dashboards per `spec/roles.md`; a visibility helper hides
disallowed screens (hidden, not disabled).

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `frontend/app` | Modified | Auth-gated routing |
| `frontend/components` | Modified | Role dashboards, org selector |
| `frontend/lib/api.ts` | New | Platform API client |
| `frontend/lib/auth` | New | Session context, route guards |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Wallet signature UX | Med | Clear prompt + fallback message |
| Multi-tenant confusion | Med | Explicit org selector + active-org indicator |
| Stale/invalid session | Low | Re-auth on 401 |
| Role drift vs backend | Low | Single source: backend roles |

## Rollback Plan

Feature-flag the new auth/routing; keep the current `ProductApp` reachable. No
chain or DB mutation. Reverting commits restores the prior UI.

## Success Criteria

- [ ] User logs in by signing a nonce; session persists across reload.
- [ ] Unauthenticated users see only landing + login.
- [ ] Multi-tenant users pick an org before entering.
- [ ] Each role lands on its dashboard and sees only allowed screens.
- [ ] UI visibility matches `spec/roles.md`.
