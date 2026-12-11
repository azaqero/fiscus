# Tasks: Wallet Login + Role UI

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | ~800–1,100 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | PR1 foundation → PR2 login → PR3 routing+views → PR4 integration → PR5 tests |
| Delivery strategy | ask-on-risk |
| Chain strategy | stacked-to-main (reuse) |

Decision needed before apply: No
Chained PRs recommended: Yes
Chain strategy: stacked-to-main
400-line budget risk: High

### Suggested Work Units

| Unit | Goal | Likely PR | Notes |
|------|------|-----------|-------|
| 1 | API client + roles lib + session + Vitest setup | PR 1 | base `main` |
| 2 | Login (nonce sign) + org selector | PR 2 | base PR 1 |
| 3 | Route guard + consolidated home + dashboards | PR 3 | base PR 2 |
| 4 | ProductApp integration + nav filter | PR 4 | base PR 3 |
| 5 | Tests | PR 5 | base PR 4 |

## Phase 1: Foundation (test-first)

- [ ] 1.1 Add Vitest + React Testing Library + jsdom to `frontend`
- [ ] 1.2 RED: tests for `landingPath` / `sectionsFor` / `permissionFor`
- [x] 1.3 Create `frontend/lib/auth/roles.ts` (helpers over `@fiscus/core` role matrices)
- [x] 1.4 Create `frontend/lib/api.ts` (auth / me / session client)
- [x] 1.5 Create `frontend/lib/auth/session.tsx` (`SessionProvider`)

## Phase 2: Login + Session (test-first)

- [ ] 2.1 RED: login signs nonce, invalid signature rejected, 401 re-auth
- [x] 2.2 Create `frontend/components/Login.tsx` (connect + `signData`)
- [x] 2.3 Create `frontend/components/OrgSelector.tsx` (multi-tenant)
- [ ] 2.4 Wire session persistence + sign-out

## Phase 3: Routing + Views

- [x] 3.1 Create `frontend/app/(app)/layout.tsx` guard + nav filter
- [x] 3.2 Create `frontend/app/(app)/page.tsx` consolidated home
- [x] 3.3 Create `frontend/app/(app)/[screen]/page.tsx` role dashboards
- [ ] 3.4 Modify `frontend/app/page.tsx` landing + login wall
- [ ] 3.5 Route guards redirect forbidden screens to `landingPath`

## Phase 4: Integration

- [x] 4.1 Move chain widgets from `ProductApp.tsx` into role screens — new `components/ScreenView.tsx` + `useChainSnapshot`; `ProductApp` still renders at `/` (see 3.4/4.2)
- [ ] 4.2 Remove the local four-role inference
- [x] 4.3 Verify union nav + highest permission per screen

## Phase 5: Tests + Docs

- [ ] 5.1 Component tests: login, guard redirect, org switch
- [ ] 5.2 Integration (MSW): session load, multi-role consolidated home
- [ ] 5.3 Update README / roles note on UI behavior
