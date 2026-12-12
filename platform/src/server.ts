import { fileURLToPath } from "node:url";

import { paymentKeyHashOf, verifyWalletSignature } from "@fiscus/core";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import { createNonceStore } from "./auth/nonce.js";
import { AuthError, AuthService } from "./auth/service.js";
import { createSessionStore } from "./auth/session.js";
import { type ChainSource, refreshFromSource } from "./cache.js";
import {
  assignSubscription,
  BillingError,
  billingSummary,
  closePeriod,
  createPlan,
  listPlans,
  recordPayment,
  runDunning,
  verifyInvoice,
} from "./billingRepo.js";
import {
  ChainSourceError,
  createChainSource,
  deploymentForTenant,
  loadChainEnv,
  providerFromEnv,
} from "./chainSource.js";
import { loadConfig } from "./config.js";
import { applyMigrations, createDb, createPool } from "./db/client.js";
import {
  addAddress,
  createPerson,
  DirectoryError,
  listPeople,
  resolveAddress,
  serializePerson,
  updatePerson,
} from "./directory.js";
import { calendarMonthPeriod } from "./billing.js";
import { toCsv } from "./export.js";
import { resolveTwap } from "./twap.js";
import { toPdf } from "./pdf.js";
import { prepareProvision, ProvisionError, submitProvision, type ProvisionParameters } from "./provision.js";
import { requireCapability } from "./rbac.js";
import { assignRole, listRoles, revokeRole, RoleError } from "./rolesAdmin.js";
import { reportInput } from "./reportInput.js";
import {
  addSignature,
  canCancelProposal,
  cancelProposal,
  createProposal,
  getProposal,
  listProposals,
  PROPOSAL_KINDS,
  ProposalError,
  submitProposal,
} from "./proposals.js";
import { findOperator, rolesForKey, tenantMembershipsForKey, writeAudit } from "./repo.js";
import {
  allowedReports,
  buildReport,
  canAccessReport,
  REPORT_TYPES,
  type ReportType,
} from "./reports.js";
import {
  archiveTenant,
  createTenant,
  getTenant,
  listTenants,
  suspendTenant,
  TenantError,
  unsuspendTenant,
  updateTenantName,
} from "./tenants.js";

const config = loadConfig();
const pool = createPool(config.dbUrl);
const db = createDb(pool);
const MIGRATIONS_DIR = fileURLToPath(new URL("./db/migrations", import.meta.url));

const auth = new AuthService(
  {
    verify: verifyWalletSignature,
    resolveKeyHash: paymentKeyHashOf,
    lookupOperator: (k) => findOperator(db, k),
    lookupRoles: (k) => rolesForKey(db, k),
    audit: (e) => writeAudit(db, e),
    operatorAllowlist: config.operatorAllowlist,
  },
  { nonces: createNonceStore(), sessions: createSessionStore() },
);

const app = new Hono();
const SESSION_COOKIE = "fiscus_session";

app.use(
  "*",
  cors({
    origin: process.env.PLATFORM_CORS_ORIGIN ?? "http://localhost:3000",
    credentials: true,
  }),
);

// A dunning tenant may log in only to view/pay invoices (payment portal).
app.use("*", async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? auth.session(token) : null;
  if (session?.billingOnly) {
    const method = c.req.method;
    const path = c.req.path;
    const allowed =
      (method === "GET" && (path === "/me" || path === "/health")) ||
      (method === "POST" && path === "/auth/logout") ||
      path === "/auth/nonce" ||
      (method === "GET" && /^\/tenants\/[^/]+\/billing$/.test(path));
    if (!allowed) return c.json({ error: "billing_only" }, 403);
  }
  await next();
});

function sessionOf(c: Parameters<typeof getCookie>[0]) {
  const token = getCookie(c, SESSION_COOKIE);
  return token ? auth.session(token) : null;
}

function require(
  c: Parameters<typeof getCookie>[0],
  capability: Parameters<typeof requireCapability>[1],
) {
  const session = sessionOf(c);
  if (!session) return { error: true as const, status: 401 as const };
  if (!requireCapability(session.roles, capability)) return { error: true as const, status: 403 as const };
  return { error: false as const, session };
}

/**
 * Platform lifecycle routes are for the vendor operator only. Requiring the
 * operator kind (not just the capability) is defense in depth against a tenant
 * role that happens to grant a platform capability.
 */
function requireOperator(
  c: Parameters<typeof getCookie>[0],
  capability: Parameters<typeof requireCapability>[1],
) {
  const session = sessionOf(c);
  if (!session) return { error: true as const, status: 401 as const };
  if (session.kind !== "operator") return { error: true as const, status: 403 as const };
  if (!requireCapability(session.roles, capability)) return { error: true as const, status: 403 as const };
  return { error: false as const, session };
}

function handle(error: unknown) {
  if (
    error instanceof TenantError ||
    error instanceof DirectoryError ||
    error instanceof RoleError ||
    error instanceof ProposalError ||
    error instanceof BillingError
  ) {
    return { error: error.message, status: error.status };
  }
  throw error;
}

app.get("/health", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 503);
  }
});

app.post("/auth/nonce", (c) => c.json(auth.issueChallenge()));

app.post("/auth/login", async (c) => {
  const body = await c.req.json<{
    nonce: string;
    signature: { key: string; signature: string };
    address?: string;
  }>();
  try {
    const session = await auth.login(body);
    // Suspended/archived tenants cannot log in. A dunning tenant may log in but
    // only reaches the billing/payment portal (billingOnly).
    let billingOnly = false;
    if (session.kind === "user" && session.activeTenant) {
      const tenant = await getTenant(db, session.activeTenant);
      if (!tenant || tenant.status === "suspended" || tenant.status === "archived") {
        auth.logout(session.token);
        return c.json({ error: `tenant_${tenant?.status ?? "not_found"}` }, 403);
      }
      if (tenant.status === "dunning") {
        billingOnly = true;
        auth.setBillingOnly(session.token, true);
      }
    }
    setCookie(c, SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
    });
    return c.json({
      kind: session.kind,
      roles: session.roles,
      activeTenant: session.activeTenant,
      billingOnly,
    });
  } catch (error) {
    if (error instanceof AuthError) return c.json({ error: error.message }, error.status);
    throw error;
  }
});

app.post("/auth/logout", (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) auth.logout(token);
  deleteCookie(c, SESSION_COOKIE);
  return c.json({ ok: true });
});

app.get("/me", async (c) => {
  const session = sessionOf(c);
  if (!session) return c.json({ error: "unauthenticated" }, 401);
  const tenants =
    session.kind === "user" ? await tenantMembershipsForKey(db, session.keyHash) : [];
  return c.json({
    keyHash: session.keyHash,
    kind: session.kind,
    roles: session.roles,
    activeTenant: session.activeTenant,
    billingOnly: session.billingOnly ?? false,
    tenants,
  });
});

app.post("/session/tenant", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? auth.session(token) : null;
  if (!session || !token) return c.json({ error: "unauthenticated" }, 401);
  const body = await c.req.json<{ id: string }>();
  const memberships = await tenantMembershipsForKey(db, session.keyHash);
  const membership = memberships.find((m) => m.id === body.id);
  if (!membership) return c.json({ error: "forbidden" }, 403);
  const tenant = await getTenant(db, membership.id);
  if (!tenant || tenant.status === "suspended" || tenant.status === "archived") {
    return c.json({ error: `tenant_${tenant?.status ?? "not_found"}` }, 403);
  }
  const updated = auth.setTenant(token, membership.id, membership.roles as never);
  if (!updated) return c.json({ error: "unauthenticated" }, 401);
  const billingOnly = tenant.status === "dunning";
  auth.setBillingOnly(token, billingOnly);
  return c.json({ activeTenant: updated.activeTenant, roles: updated.roles, billingOnly });
});

// --- Tenant lifecycle (operator) ---

app.post("/tenants", async (c) => {
  const guard = requireOperator(c, "tenant:create");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const body = await c.req.json<{ name: string; network: string; ownerKeyHash: string }>();
  try {
    const tenant = await createTenant(db, { ...body, actor: guard.session.keyHash });
    return c.json(tenant, 201);
  } catch (error) {
    const h = handle(error);
    return c.json({ error: h.error }, h.status);
  }
});

app.get("/tenants", async (c) => {
  const session = sessionOf(c);
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.kind !== "operator") return c.json({ error: "forbidden" }, 403);
  const rows = await listTenants(db);
  const tenants = await Promise.all(
    rows.map(async (tenant) => {
      const deployment = await deploymentForTenant(db, tenant.id);
      return { ...tenant, provisioned: deployment ? deployment.completed.includes("done") : false };
    }),
  );
  return c.json(tenants);
});

app.get("/tenants/:id", async (c) => {
  const session = sessionOf(c);
  if (!session) return c.json({ error: "unauthorized" }, 401);
  const id = c.req.param("id");
  if (session.kind !== "operator" && session.activeTenant !== id) {
    return c.json({ error: "forbidden" }, 403);
  }
  const tenant = await getTenant(db, id);
  return tenant ? c.json(tenant) : c.json({ error: "not_found" }, 404);
});

app.patch("/tenants/:id", async (c) => {
  const guard = requireOperator(c, "tenant:update");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const body = await c.req.json<{ name: string }>();
  try {
    const tenant = await updateTenantName(db, {
      id: c.req.param("id"),
      name: body.name,
      actor: guard.session.keyHash,
    });
    return c.json(tenant);
  } catch (error) {
    const h = handle(error);
    return c.json({ error: h.error }, h.status);
  }
});

app.post("/tenants/:id/unsuspend", async (c) => {
  const guard = requireOperator(c, "tenant:suspend");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  try {
    return c.json(await unsuspendTenant(db, { id: c.req.param("id"), actor: guard.session.keyHash }));
  } catch (error) {
    const h = handle(error);
    return c.json({ error: h.error }, h.status);
  }
});

app.post("/tenants/:id/suspend", async (c) => {
  const guard = requireOperator(c, "tenant:suspend");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  try {
    return c.json(await suspendTenant(db, { id: c.req.param("id"), actor: guard.session.keyHash }));
  } catch (error) {
    const h = handle(error);
    return c.json({ error: h.error }, h.status);
  }
});

app.post("/tenants/:id/archive", async (c) => {
  const guard = requireOperator(c, "tenant:archive");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  try {
    return c.json(await archiveTenant(db, { id: c.req.param("id"), actor: guard.session.keyHash }));
  } catch (error) {
    const h = handle(error);
    return c.json({ error: h.error }, h.status);
  }
});

// --- Two-phase onboarding (operator prepares, Owner signs) ---

app.post("/tenants/:id/provision", async (c) => {
  const guard = requireOperator(c, "tenant:create");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  if (!provisionProvider) return c.json({ error: "chain_provider_not_configured" }, 501);
  const body = await c.req.json<{
    ownerAddress?: string;
    parameters?: ProvisionParameters;
  }>();
  if (!body.ownerAddress) return c.json({ error: "missing_owner_address" }, 400);
  try {
    const prepared = await prepareProvision(db, provisionProvider, {
      tenantId: c.req.param("id"),
      actor: guard.session.keyHash,
      ownerAddress: body.ownerAddress,
      parameters: body.parameters,
    });
    return c.json(prepared);
  } catch (error) {
    if (error instanceof ProvisionError) return c.json({ error: error.message }, error.status);
    throw error;
  }
});

app.post("/tenants/:id/submit", async (c) => {
  const guard = requireOperator(c, "tenant:create");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  if (!provisionProvider) return c.json({ error: "chain_provider_not_configured" }, 501);
  const body = await c.req.json<{ step?: string; tx?: string }>();
  if (!body.step || !body.tx) return c.json({ error: "missing_signed_tx" }, 400);
  try {
    const result = await submitProvision(db, provisionProvider, {
      tenantId: c.req.param("id"),
      actor: guard.session.keyHash,
      step: body.step as never,
      tx: body.tx,
    });
    return c.json(result);
  } catch (error) {
    if (error instanceof ProvisionError) return c.json({ error: error.message }, error.status);
    throw error;
  }
});

// --- Approvals queue (M-of-N proposals) ---

app.post("/tenants/:id/proposals/:proposalId/signatures", async (c) => {
  const guard = require(c, "payment:approve");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{ signedTx?: string }>();
  if (!body.signedTx) return c.json({ error: "missing_signed_tx" }, 400);
  try {
    const proposal = await addSignature(db, {
      tenantId: id,
      id: c.req.param("proposalId"),
      signerKeyHash: guard.session.keyHash,
      signedTx: body.signedTx,
    });

    // Auto-submit when the last signature lands, but only for a role that may
    // execute. A failure keeps the proposal ready for a manual retry.
    let submitted: { txHash: string } | null = null;
    let submitError: string | null = null;
    if (
      proposal.status === "ready" &&
      provisionProvider &&
      requireCapability(guard.session.roles, "payment:execute")
    ) {
      try {
        submitted = await submitProposal(db, provisionProvider, {
          tenantId: id,
          id: proposal.id,
          actor: guard.session.keyHash,
        });
      } catch (error) {
        submitError = error instanceof ProposalError ? error.message : "submit_failed";
      }
    }

    return c.json({ ...proposal, submitted, submitError });
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.post("/tenants/:id/proposals/:proposalId/submit", async (c) => {
  const guard = require(c, "payment:execute");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  if (!provisionProvider) return c.json({ error: "chain_provider_not_configured" }, 501);
  try {
    const result = await submitProposal(db, provisionProvider, {
      tenantId: id,
      id: c.req.param("proposalId"),
      actor: guard.session.keyHash,
    });
    return c.json(result);
  } catch (error) {
    if (error instanceof ProposalError) {
      const failure = handle(error);
      return c.json({ error: failure.error }, failure.status);
    }
    return c.json({ error: "submit_failed" }, 502);
  }
});

// --- Role assignment (Owner; the only supported way to grant a role) ---

const PROPOSAL_CAPABILITY: Record<string, Parameters<typeof requireCapability>[1]> = {
  payment: "payment:prepare",
  stream: "stream:manage",
  policy: "tenant:settings",
};

function canSeeProposals(roles: Parameters<typeof requireCapability>[0]): boolean {
  return (
    requireCapability(roles, "payment:prepare") ||
    requireCapability(roles, "payment:approve") ||
    requireCapability(roles, "stream:manage") ||
    requireCapability(roles, "tenant:settings")
  );
}

app.get("/tenants/:id/proposals", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  if (!canSeeProposals(session.roles)) return c.json({ error: "forbidden" }, 403);
  return c.json(await listProposals(db, id, session.keyHash));
});

app.get("/tenants/:id/proposals/:proposalId", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  if (!canSeeProposals(session.roles)) return c.json({ error: "forbidden" }, 403);
  const proposal = await getProposal(db, id, c.req.param("proposalId"), session.keyHash);
  if (!proposal) return c.json({ error: "not_found" }, 404);
  return c.json(proposal);
});

app.post("/tenants/:id/proposals", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{
    kind?: string;
    description?: string;
    unsignedTx?: string;
    txHash?: string;
    required?: number;
    expiresAt?: string;
  }>();
  if (!body.kind || !PROPOSAL_KINDS.includes(body.kind as never)) {
    return c.json({ error: "invalid_kind" }, 400);
  }
  const capability = PROPOSAL_CAPABILITY[body.kind];
  if (!requireCapability(session.roles, capability)) {
    return c.json({ error: "forbidden" }, 403);
  }
  try {
    const proposal = await createProposal(db, {
      tenantId: id,
      actor: session.keyHash,
      kind: body.kind,
      description: body.description ?? "",
      unsignedTx: body.unsignedTx ?? "",
      txHash: body.txHash ?? "",
      required: body.required ?? 0,
      expiresAt: body.expiresAt ?? "",
    }, { approvalTtlMs: config.approvalTtlMs });
    return c.json(proposal, 201);
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.delete("/tenants/:id/proposals/:proposalId", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  if (!canSeeProposals(session.roles)) return c.json({ error: "forbidden" }, 403);
  const proposal = await getProposal(db, id, c.req.param("proposalId"), session.keyHash);
  if (!proposal) return c.json({ error: "not_found" }, 404);
  if (!canCancelProposal(session.roles, session.keyHash, proposal.createdBy)) {
    return c.json({ error: "forbidden" }, 403);
  }
  try {
    await cancelProposal(db, {
      tenantId: id,
      id: c.req.param("proposalId"),
      actor: session.keyHash,
    });
    return c.json({ ok: true });
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

// --- Role assignment (Owner; the only supported way to grant a role) ---

app.get("/tenants/:id/roles", async (c) => {
  const guard = require(c, "role:assign");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  try {
    return c.json(await listRoles(db, id));
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.post("/tenants/:id/roles", async (c) => {
  const guard = require(c, "role:assign");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{ keyHash?: string; role?: string }>();
  if (!body.keyHash || !body.role) return c.json({ error: "missing_key_hash_or_role" }, 400);
  try {
    const assignment = await assignRole(db, {
      tenantId: id,
      actor: guard.session.keyHash,
      keyHash: body.keyHash,
      role: body.role,
      operatorAllowlist: config.operatorAllowlist,
    });
    return c.json(assignment, assignment.created ? 201 : 200);
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.delete("/tenants/:id/roles/:keyHash/:role", async (c) => {
  const guard = require(c, "role:assign");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  try {
    return c.json(
      await revokeRole(db, {
        tenantId: id,
        actor: guard.session.keyHash,
        keyHash: c.req.param("keyHash"),
        role: c.req.param("role"),
      }),
    );
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

// --- Contact directory (tenant members; PII filtered by role) ---

app.get("/tenants/:id/directory", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const people = await listPeople(db, id, c.req.query("q"));
  return c.json(people.map((p) => serializePerson(p, session.roles)));
});

app.get("/tenants/:id/directory/resolve", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const address = c.req.query("address") ?? "";
  return c.json(await resolveAddress(db, id, address));
});

app.post("/tenants/:id/directory", async (c) => {
  const guard = require(c, "directory:full");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{
    displayName: string;
    email?: string;
    entity?: string;
    department?: string;
    roleHint?: string;
    addresses?: { address: string; network?: string; label?: string }[];
  }>();
  try {
    const person = await createPerson(db, {
      tenantId: id,
      actor: guard.session.keyHash,
      ...body,
    });
    return c.json(serializePerson(person, guard.session.roles), 201);
  } catch (error) {
    const h = handle(error);
    return c.json({ error: h.error }, h.status);
  }
});

app.patch("/tenants/:id/directory/:personId", async (c) => {
  const guard = require(c, "directory:full");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{
    displayName?: string;
    email?: string | null;
    entity?: string | null;
    department?: string | null;
    roleHint?: string | null;
  }>();
  try {
    const person = await updatePerson(db, {
      tenantId: id,
      id: c.req.param("personId"),
      actor: guard.session.keyHash,
      ...body,
    });
    return c.json(serializePerson(person, guard.session.roles));
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.post("/tenants/:id/directory/:personId/addresses", async (c) => {
  const guard = require(c, "directory:full");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  if (guard.session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{ address: string; network?: string; label?: string }>();
  try {
    const person = await addAddress(db, {
      tenantId: id,
      personId: c.req.param("personId"),
      address: body.address,
      network: body.network,
      label: body.label,
      actor: guard.session.keyHash,
    });
    return c.json(serializePerson(person, guard.session.roles), 201);
  } catch (error) {
    const h = handle(error);
    return c.json({ error: h.error }, h.status);
  }
});

// --- Reports (cache-first; role-scoped) ---

let chainSource: ChainSource | null = null;
/** Wire a chain source before enabling refresh (uses @fiscus/core reads). */
export function setChainSource(source: ChainSource): void {
  chainSource = source;
}

// --- Billing: plans, subscriptions, usage snapshots and invoices ---

function canReadBilling(session: NonNullable<ReturnType<typeof sessionOf>>): boolean {
  return session.kind === "operator" || requireCapability(session.roles, "billing:read");
}

app.get("/plans", async (c) => {
  const guard = requireOperator(c, "billing:manage");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  return c.json(await listPlans(db));
});

app.post("/plans", async (c) => {
  const guard = requireOperator(c, "billing:manage");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const body = await c.req.json<{
    code?: string;
    name?: string;
    monthlyUsdCents?: number;
    bps?: number;
    volumeThresholdUsdCents?: number;
    custom?: boolean;
  }>();
  if (!body.code || !body.name) return c.json({ error: "missing_code_or_name" }, 400);
  try {
    const plan = await createPlan(db, {
      code: body.code,
      name: body.name,
      monthlyUsdCents: body.monthlyUsdCents,
      bps: body.bps,
      volumeThresholdUsdCents: body.volumeThresholdUsdCents,
      custom: body.custom,
      actor: guard.session.keyHash,
    });
    return c.json(plan, 201);
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.post("/tenants/:id/subscription", async (c) => {
  const guard = requireOperator(c, "billing:manage");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  const body = await c.req.json<{
    planCode?: string;
    planId?: string;
    periodStart?: string;
    periodEnd?: string;
  }>();
  if (!body.planCode && !body.planId) return c.json({ error: "missing_plan" }, 400);
  try {
    const subscription = await assignSubscription(db, {
      tenantId: id,
      planCode: body.planCode,
      planId: body.planId,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      actor: guard.session.keyHash,
    });
    return c.json(subscription, 201);
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.get("/tenants/:id/billing", async (c) => {
  const session = sessionOf(c);
  if (!session) return c.json({ error: "unauthorized" }, 401);
  const id = c.req.param("id");
  const allowed =
    session.kind === "operator" ||
    (session.activeTenant === id && canReadBilling(session));
  if (!allowed) return c.json({ error: "forbidden" }, 403);
  return c.json(await billingSummary(db, id));
});

app.post("/tenants/:id/billing/close", async (c) => {
  const guard = requireOperator(c, "billing:manage");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const id = c.req.param("id");
  const body = await c.req.json<{
    periodStart?: string;
    periodEnd?: string;
    twapUsdPerAda?: number;
    rateSource?: string;
  }>();
  const period =
    body.periodStart && body.periodEnd
      ? { start: body.periodStart, end: body.periodEnd }
      : calendarMonthPeriod();

  let twapUsdPerAda = body.twapUsdPerAda;
  let rateSource = body.rateSource?.trim();
  if (typeof twapUsdPerAda !== "number" || !(twapUsdPerAda > 0)) {
    try {
      const resolved = await resolveTwap(period);
      twapUsdPerAda = resolved.usdPerAda;
      rateSource = resolved.source;
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : "twap_unavailable" },
        502,
      );
    }
  }
  if (!rateSource) rateSource = "manual";

  try {
    const result = await closePeriod(db, {
      tenantId: id,
      period,
      twapUsdPerAda,
      rateSource,
      actor: guard.session.keyHash,
      billingMnemonic: config.billingMnemonic,
    });
    return c.json(result, result.created ? 201 : 200);
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.post("/tenants/:id/invoices/:invoiceId/verify", async (c) => {
  const guard = requireOperator(c, "billing:manage");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  if (!provisionProvider) return c.json({ error: "chain_provider_not_configured" }, 501);
  try {
    const result = await verifyInvoice(db, provisionProvider, c.req.param("invoiceId"));
    return c.json(result);
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

app.post("/billing/run-dunning", async (c) => {
  const guard = requireOperator(c, "billing:manage");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  return c.json(await runDunning(db));
});

app.post("/tenants/:id/invoices/:invoiceId/payments", async (c) => {
  const guard = requireOperator(c, "billing:manage");
  if (guard.error) return c.json({ error: "unauthorized" }, guard.status);
  const body = await c.req.json<{
    txHash?: string;
    outputIndex?: number;
    amount?: string;
    assetUnit?: string;
  }>();
  if (!body.txHash || body.outputIndex === undefined || !body.amount || !body.assetUnit) {
    return c.json({ error: "missing_payment" }, 400);
  }
  try {
    const invoice = await recordPayment(db, {
      invoiceId: c.req.param("invoiceId"),
      txHash: body.txHash,
      outputIndex: body.outputIndex,
      amount: body.amount,
      assetUnit: body.assetUnit,
    });
    return c.json(invoice);
  } catch (error) {
    const failure = handle(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

const configuredChainSource = createChainSource({ db });
if (configuredChainSource) setChainSource(configuredChainSource);
loadChainEnv();
const provisionProvider = providerFromEnv();


function isReportType(value: string): value is ReportType {
  return (REPORT_TYPES as readonly string[]).includes(value);
}

app.get("/tenants/:id/reports", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  return c.json({ allowed: allowedReports(session.roles) });
});

app.get("/tenants/:id/reports/:type", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const type = c.req.param("type");
  if (!isReportType(type) || !canAccessReport(session.roles, type)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const input = await reportInput(db, id, chainSource);
  return c.json(buildReport(type, input.events, input.asOf));
});

app.get("/tenants/:id/reports/:type/export", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  const type = c.req.param("type");
  if (!isReportType(type) || !canAccessReport(session.roles, type)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const { events, asOf: synced } = await reportInput(db, id, chainSource);
  const report = buildReport(type, events, synced);

  if (c.req.query("format") === "pdf") {
    const bytes = await toPdf(report);
    c.header("content-type", "application/pdf");
    c.header("content-disposition", `attachment; filename="${type}.pdf"`);
    return c.body(bytes as unknown as ArrayBuffer);
  }

  c.header("content-type", "text/csv; charset=utf-8");
  c.header("content-disposition", `attachment; filename="${type}.csv"`);
  return c.body(toCsv(report));
});

app.post("/tenants/:id/reports/:type/refresh", async (c) => {
  const session = sessionOf(c);
  const id = c.req.param("id");
  if (!session) return c.json({ error: "unauthorized" }, 401);
  if (session.activeTenant !== id) return c.json({ error: "forbidden" }, 403);
  if (!chainSource) return c.json({ error: "chain_source_not_configured" }, 501);
  try {
    const updated = await refreshFromSource(db, id, chainSource);
    return c.json({ updated });
  } catch (error) {
    if (error instanceof ChainSourceError) return c.json({ error: error.message }, error.status);
    throw error;
  }
});

// Provisioning (two-phase onboarding) lands later.

async function main(): Promise<void> {
  await applyMigrations(pool, MIGRATIONS_DIR);
  if (config.enabled) {
    serve({ fetch: app.fetch, port: config.port }, (info) => {
      console.log(`fiscus platform on :${info.port}`);
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

export { app, auth, config, db, pool };
