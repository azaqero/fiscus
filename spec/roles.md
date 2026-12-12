# Roles and permissions

## Purpose

This document defines the **real-world roles** that operate a fiscus
deployment, what each one may do, and what each one may see in the UI. It is
written from the perspective of an organization that manages money — a
foundation, a DAO, a startup paying a team — not from the perspective of the
validators. The code must implement this model; if the two disagree, one of
them is wrong.

The model is organized around the **verbs of money**:

1. **Fund** — put money in.
2. **Authorize** — approve that it leaves.
3. **Execute** — move it.
4. **Receive** — get paid.
5. **Verify** — check what happened.

Each verb has a different responsible party. Separating them is the whole point
of the product; a spreadsheet cannot enforce it.

## Two layers

- **Platform layer (off-chain).** The vendor that runs the product. It
  provisions and manages customer instances. It never touches customer funds.
- **Organization layer (on-chain).** A customer (a *tenant*) is an organization.
  People inside it hold the roles below and sign on-chain transactions.

A **tenant is not a role**: it is the organization / deployment instance (for
example, "Cardano Foundation"). Its people hold roles.

## Roles

| Role | Who it is in the real world | Can | Must not |
|---|---|---|---|
| **Platform Operator** | The fiscus team / SaaS provider | Create, provision and deprecate tenants; support. | Touch customer funds. |
| **Organization Owner** (Tenant Admin) | Board, CFO, founder, or DAO governance | Create the treasury; set the rules (who signs, spending limits, recipient allowlist); assign roles; close the treasury. | Execute payments on its own (unless it is also a Signer). |
| **Approver / Signer** | Directors, officers, finance committee | Authorize a disbursement by signing; form the M-of-N quorum. | Fund or withdraw unilaterally. |
| **Treasurer / Payer** | Accounting, finance manager, treasurer | Prepare and execute payments: run payroll, build the disbursement batch, submit it with the collected signatures. | Self-approve. Without quorum nothing leaves. |
| **Payroll / Programs Manager** | HR / People Ops, grants program manager | Manage the beneficiary registry and create/edit streams (amount, schedule, cliff) **within the Owner's rules**. | Approve, execute, move money, or change governance/allowlist. |
| **Funder / Depositor** | Investor, grantor, parent company, donor | Put money into the treasury. | Decide how it is spent (unless also Owner/Signer). |
| **Beneficiary / Payee** | Employee, contractor, grantee, vendor | Claim the vested/owed amount; see their own streams only. | See or touch anyone else's money. |
| **Auditor / Viewer** | External auditor, investor due diligence, regulator, board observer | Read-only access to the full disbursement trail and every receipt. | Move a single cent. |

`Investor` is **not** a separate role: an investor is a **Funder + Auditor**
(funds the treasury and gets read-only visibility). If they also sit on the
board, they additionally get **Signer**.

## Separation of duties

These invariants are what justify the model:

1. **The funder is not the spender.** An investor does not decide spends.
2. **The preparer is not the approver.** The Payroll Manager / Treasurer cannot
   unilaterally authorize a payment (no paying themselves).
3. **The approver is not (only) the executor.** The board authorizes; treasury
   executes.
4. **The auditor touches nothing.** Read and receipts only.
5. **One person may hold several roles**, but the system must never let a single
   person satisfy the approval quorum for a payment they prepared.

## Capability matrix

`edit` = full action · `read` = read-only · `own` = only their own records ·
`—` = no access.

| Capability | Operator | Owner | Signer | Payroll | Treasurer | Funder | Beneficiary | Auditor |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| Provision / deprecate tenants | edit | — | — | — | — | — | — | — |
| Configure governance (signers, limits, allowlist) | — | edit | read | read | read | — | — | read |
| Assign roles | read | edit | — | — | — | — | — | — |
| Close treasury | — | edit | — | — | — | — | — | — |
| Beneficiary registry & streams | — | edit | read | edit | read | read | own | read |
| Prepare disbursement | — | — | — | — | edit | — | — | — |
| Approve disbursement | — | edit\* | edit | — | — | — | — | — |
| Fund treasury | — | edit\*\* | — | — | read | edit | — | — |
| Claim / receive | — | — | — | — | — | — | edit | — |
| Full disbursement trail & receipts | support | read | read | read | read | read | own | read |
| Billing, plan & invoices | edit | read | — | — | read | — | — | read |

`edit\*` = only if the Owner is also a Signer. `edit\*\*` = Owner may top up its
own treasury; the Funder role is the general deposit path.

## UI visibility by role

Each role sees a curated set of screens. A screen the role cannot use is not
rendered (not merely disabled). Read-only screens show data with no action
controls.

`✏` = editable · `👁` = read-only · `◐` = own records only · `—` = hidden.

| Screen | Operator | Owner | Signer | Payroll | Treasurer | Funder | Beneficiary | Auditor |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| **Platform console** (create/deprecate tenants) | ✏ | — | — | — | — | — | — | — |
| **Organization settings** (governance, roles, allowlist, close) | 👁 | ✏ | 👁 | 👁 | 👁 | — | — | 👁 |
| **Treasury overview** (balance, period-cap usage, policy summary) | — | 👁 | 👁 | 👁 | 👁 | 👁 | — | 👁 |
| **Beneficiaries & payroll registry** | — | ✏ | 👁 | ✏ | 👁 | 👁 | — | 👁 |
| **Streams** (create/edit salary & grant terms) | — | 👁 | — | ✏ | 👁 | — | ◐ | 👁 |
| **Payments / disbursements** (prepare & execute) | — | 👁 | 👁 | — | ✏ | — | — | 👁 |
| **Approvals queue** (sign pending disbursements) | — | ✏\* | ✏ | — | — | — | — | — |
| **Funding** (deposit into treasury) | — | ✏\*\* | — | — | 👁 | ✏ | — | — |
| **My payments** (self-service claim) | — | — | — | — | — | — | ✏ | — |
| **Receipts / audit trail** | — | 👁 | 👁 | 👁 | 👁 | 👁 | ◐ | 👁 |
| **Reports** (payroll, grants, budget, cashflow, audit; CSV + PDF) | — | 👁 | 👁 | 👁 | 👁 | 👁 | — | 👁 |
| **Billing** (plan, usage, invoices) | ✏ | 👁 | — | — | 👁 | — | — | 👁 |

`✏\*` = only if the Owner is also a Signer. `✏\*\*` = top-up of its own treasury.

Notes:

- The **Operator** never sees a customer's treasury, only the platform console.
- The **Beneficiary** only ever sees their own payments; nothing else is rendered.
- The **Auditor** sees every read-only screen needed to verify, and no action
  control anywhere.
- The **Payroll Manager** and **Treasurer** see each other's areas read-only,
  which supports handoff without granting write access.

## Role combination rules

1. Roles are **additive**: assigning a role never removes another.
2. **Separation of duties is enforced at assignment.** A key cannot hold the
   approver role (`signer`) together with a preparer or executor role
   (`treasurer` or `payroll`): approving what it prepares or executes is refused
   (`segregation_of_duties`). Other combinations stay additive and allowed — e.g.
   Payroll + Treasurer (neither approves), Owner + Signer, Funder + Auditor. A
   payment still needs the Signer quorum on chain.
3. **Only the Owner (or the Operator while provisioning) assigns roles.** No
   self-assignment.
4. When several roles apply to one screen, the UI shows the **union** of the
   accessible screens and the **highest** permission per screen (edit over read).
5. **No single-approver treasury.** Provisioning requires `threshold >= 2`; a
   1-of-N treasury is refused (`threshold_too_low`). This keeps the Signer
   quorum meaningful when roles are combined.
6. **Platform and tenant roles never mix.** The `operator` role is not assignable
   from a tenant, and a key that acts as an operator cannot receive a tenant
   role.

## Provisioning

- The **Platform Operator** creates the tenant and seeds the initial **Owner**.
- The **Owner** then assigns the remaining roles (Signers, Treasurer, Payroll
  Manager, Funder, Beneficiary, Auditor) for that organization.
- All role assignments and governance changes are auditable (who changed what,
  when) and, where on-chain, require the Owner's signature.

## Open questions

- Whether a first-class **Investor** persona is surfaced in the UI as a
  convenience preset over `Funder + Auditor`, or kept as two separate grants.
- Whether role assignment itself is on-chain (signed by the Owner) or off-chain
  configuration in the deployment record.
