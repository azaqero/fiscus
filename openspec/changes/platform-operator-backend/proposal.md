# Proposal: Platform Operator Backend

## Intent

Fiscus has no backend — tenants are JSON records driven by a CLI. We need a
platform service where a **Platform Operator** provisions and manages
organization tenants (seed Owner, generate/manage deployments, full lifecycle),
and **non-technical users** operate by human names via a contact directory,
without touching chain or CLI.

## Scope

### In Scope
- **CIP-30 wallet auth**; multiple operator accounts (super-admin, support) from
  a wallet allowlist.
- **Tenant lifecycle**: create, provision (deployment + prepared onboarding tx),
  edit non-financial config, suspend, archive after on-chain close.
- **Two-phase onboarding**: operator prepares, **Owner signs** the mint; no
  tenant keys server-side.
- Seed Owner once; the Owner self-manages roles after.
- **Roles in a relational DB** (off-chain source of truth) + audit log; guards
  from `spec/roles.md`.
- Per-tenant **contact directory** (name, email, entity, department, role hint,
  addresses); full PII only **Owner + Payroll**.
- Document **hybrid** (DB → on-chain mirror) as future in README/ADR.

### Out of Scope
- On-chain role enforcement; frontend login/UI (Change B); reports (Change C);
  payment/validator changes.

## Capabilities

### New Capabilities
- `platform-operator`: accounts, CIP-30 auth, tenant lifecycle.
- `tenant-registry`: deployment records + metadata lifecycle.
- `rbac`: role model, assignment, audit, guards.
- `address-directory`: per-tenant contact directory.

### Modified Capabilities
None.

## Approach

Add an HTTP service alongside `off-chain/`, reusing `api.ts` and `deployment`
modules. A relational DB (SQLite dev / Postgres-compatible) stores operators,
tenants, roles, audit, and directory; deployment JSON stays git-tracked and
DB-indexed. Operator auth verifies a CIP-30 signature against the allowlist;
guards enforce `spec/roles.md`.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `off-chain/` (new server) | New | HTTP API + auth + guards |
| `off-chain/src/` | Modified | Reuse api/deployment/onboard |
| DB schema | New | operators, tenants, roles, audit, directory |
| `deployments/` + docs | Modified | Indexed lifecycle metadata; hybrid ADR |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Operator needs tenant keys | Med | Two-phase; no keys server-side |
| PII exposure | Med | Isolation; full contact Owner+Payroll |
| Destructive archive | Low | Soft-delete; archive after close |

## Rollback Plan

Additive, feature-flagged service; no validator or existing-flow change.
Reversible DB migrations; deployments are git-tracked, so revert restores state.
No new on-chain mutation beyond prepared onboarding transactions.

## Success Criteria

- [ ] Operator logs in by wallet and is authorized by role.
- [ ] Operator creates tenant, seeds Owner, generates deployment, edits metadata.
- [ ] Suspend/archive works; archive gated on on-chain close.
- [ ] Directory CRUD by name with PII restricted; guards enforce `spec/roles.md`.
- [ ] README/ADR documents the hybrid future option.
