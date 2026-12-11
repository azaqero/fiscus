# Design: Wallet Login + Role UI

## Technical Approach

Replace the single `ProductApp` role inference with a session-driven App Router
layout. A `SessionProvider` holds `{user, tenants, activeTenant, roles}` loaded
from the Change A backend. Route groups gate access: `(public)` for the landing
and login, `(app)` for authenticated screens guarded by role. Chain reads keep
using `lib/chain.ts`; the role catalog and capability/UI/report matrices come
from the shared `@fiscus/core` contract (single source); only identity and
navigation move to the backend.

## Architecture Decisions

| Decision | Alternatives | Choice / Rationale |
|----------|--------------|--------------------|
| Session transport | client token in memory; localStorage | **httpOnly cookie set by backend**, sent with `credentials: include`. XSS-safe. |
| Routing | one component with conditionals; role pages | **App Router route groups** `(public)` / `(app)` + per-route guard. Deep links work. |
| Role source | local key-hash inference (today) | **Backend `/me`** returns tenants + roles; no local inference. |
| Role contract | duplicate roles/matrices in frontend | **Import from `@fiscus/core`** (catalog + capability/UI/report matrices), never redefine. |
| Active tenant | URL param; implicit | **Session field** `activeTenant`, switched via org selector. |
| Visibility | disable controls; render all | **Hidden screens** per `@fiscus/core` matrix (guard + nav filter). |
| Landing (multi-role) | one role's dashboard; priority pick | **Consolidated home**: single role → its dashboard; multiple roles → `/app` home composing one section per role, nav shows the union. |
| Account switch | reconnect wallet | **Sign out / sign in**, clearing session and active tenant. |

## Data Flow

```
Login:  BrowserWallet.connect ─▶ POST /auth/nonce ─▶ signData ─▶ POST /auth/login
                                                              │ (httpOnly cookie)
SessionProvider ─▶ GET /me ─▶ { tenants, roles, activeTenant }
        │
        ├─▶ OrgSelector (if tenants > 1) ─▶ POST /session/tenant
        └─▶ landingPath(roles) ─▶ (app) guard ─▶ consolidated home | single dashboard
Chain reads (unchanged): lib/chain.ts ─▶ provider
```

## Data Model (client)

```ts
type Role =
  | "owner" | "signer" | "payroll" | "treasurer"
  | "funder" | "beneficiary" | "auditor"; // imported from @fiscus/core

type Session = {
  userKeyHash: string;
  tenants: { id: string; name: string }[];
  activeTenant: string | null;
  roles: Role[];            // for activeTenant
};

type ScreenKey =
  | "settings" | "treasury" | "payroll" | "streams"
  | "payments" | "approvals" | "funding" | "my-payments" | "receipts";

// Multi-role consolidation:
landingPath(roles): string        // single role → its screen; >1 → "/app"
sectionsFor(roles): ScreenKey[]   // ordered union of role sections
permissionFor(screen, roles): "edit" | "read" | null // highest wins
```

## File Changes

| File | Action | Description |
|------|--------|-------------|
| `frontend/lib/api.ts` | Create | Backend client (`/auth/*`, `/me`, `/session/tenant`) |
| `frontend/lib/auth/session.tsx` | Create | `SessionProvider` + `useSession` |
| `frontend/lib/auth/roles.ts` | Create | thin helpers over `@fiscus/core` role matrices (no duplication) |
| `frontend/components/Login.tsx` | Create | Connect + sign nonce flow |
| `frontend/components/OrgSelector.tsx` | Create | Tenant switcher |
| `frontend/app/page.tsx` | Modify | Public landing + login when no session |
| `frontend/app/(app)/layout.tsx` | Create | Auth + role guard, nav filter |
| `frontend/app/(app)/page.tsx` | Create | Consolidated multi-role home |
| `frontend/app/(app)/[screen]/page.tsx` | Create | Role dashboards |
| `frontend/components/ProductApp.tsx` | Modify | Remove role inference; keep chain widgets |

## Interfaces / Contracts

- `POST /auth/nonce` → `{ nonce }`; `POST /auth/login` → sets cookie, `{ ok }`.
- `GET /me` → `Session`; `POST /session/tenant { id }` → `{ activeTenant }`.
- `canSee(roles, screen)` returns true if any role in the matrix grants it;
  multiple roles union, highest permission wins.
- `landingPath(roles)`: one role → its dashboard path; multiple → `/app`.
- `sectionsFor(roles)`: ordered union of role sections rendered by the home.
- `permissionFor(screen, roles)`: `edit` if any role grants edit, else `read`,
  else `null`.

## Testing Strategy

| Layer | What | Approach |
|-------|------|----------|
| Unit | role→route map, `canSee`, union of roles, multi-role consolidation | Vitest (new; frontend has none) |
| Component | Login flow, guard redirect | Vitest + React Testing Library |
| Integration | Session load + org switch against mocked API | Vitest + MSW |
| E2E | Full login → dashboard | Deferred (no Playwright yet) |

## Migration / Rollout

Feature-flag the new routing (`NEXT_PUBLIC_ROLE_UI=1`). Keep `ProductApp`
reachable behind the flag until parity. No chain or DB mutation. Revert commits
restore the prior single-component UI.

## Open Questions

- [ ] Confirm Change A's final auth endpoints (`/auth/nonce`, `/auth/login`,
      `/me`, `/session/tenant`) before wiring the client.
- [ ] Add Vitest + React Testing Library (no frontend test runner today).
- [ ] Confirm cookie vs bearer for Next.js server/client boundary.
