// Shared role contract — the SINGLE source of truth for the real-world role
// model (see spec/roles.md). Imported by the API guards, the UI, and reports so
// they never drift. Browser-safe: no I/O.

export const ROLES = [
  "operator",
  "owner",
  "signer",
  "payroll",
  "treasurer",
  "funder",
  "beneficiary",
  "auditor",
] as const;
export type Role = (typeof ROLES)[number];

export const SCREENS = [
  "platform-console",
  "settings",
  "directory",
  "treasury",
  "payroll",
  "streams",
  "payments",
  "approvals",
  "funding",
  "my-payments",
  "receipts",
  "reports",
  "billing",
] as const;
export type ScreenKey = (typeof SCREENS)[number];

/** edit = full action, own = own records only, read = read-only. */
export type Permission = "edit" | "own" | "read";

type RolePermissions = Partial<Record<ScreenKey, Permission>>;

/** UI visibility per role (from the spec/roles.md UI matrix). */
export const UI_VISIBILITY: Record<Role, RolePermissions> = {
  operator: { "platform-console": "edit" },
  owner: {
    settings: "edit",
    directory: "edit",
    treasury: "read",
    payroll: "read",
    streams: "read",
    payments: "read",
    receipts: "read",
    reports: "read",
    billing: "read",
  },
  signer: {
    settings: "read",
    directory: "read",
    treasury: "read",
    payments: "read",
    approvals: "edit",
    receipts: "read",
    reports: "read",
  },
  payroll: {
    settings: "read",
    directory: "edit",
    treasury: "read",
    payroll: "edit",
    streams: "edit",
    receipts: "read",
    reports: "read",
  },
  treasurer: {
    settings: "read",
    directory: "read",
    treasury: "read",
    payroll: "read",
    streams: "read",
    payments: "edit",
    funding: "read",
    receipts: "read",
    reports: "read",
    billing: "read",
  },
  funder: {
    directory: "read",
    treasury: "read",
    funding: "edit",
    receipts: "read",
    reports: "read",
  },
  beneficiary: {
    streams: "own",
    "my-payments": "edit",
    receipts: "own",
  },
  auditor: {
    settings: "read",
    directory: "read",
    treasury: "read",
    payroll: "read",
    streams: "read",
    payments: "read",
    receipts: "read",
    reports: "read",
    billing: "read",
  },
};

const PERMISSION_RANK: Record<Permission, number> = { read: 1, own: 2, edit: 3 };

/** Highest permission a role set has on a screen, or null if none can see it. */
export function permissionFor(roles: Role[], screen: ScreenKey): Permission | null {
  let best: Permission | null = null;
  for (const role of roles) {
    const p = UI_VISIBILITY[role]?.[screen];
    if (p && (!best || PERMISSION_RANK[p] > PERMISSION_RANK[best])) best = p;
  }
  return best;
}

/** True if any of the roles can see the screen. */
export function canSee(roles: Role[], screen: ScreenKey): boolean {
  return permissionFor(roles, screen) !== null;
}

/** Ordered union of screens visible to a role set. */
export function sectionsFor(roles: Role[]): ScreenKey[] {
  return SCREENS.filter((screen) => canSee(roles, screen));
}

const ROLE_LANDING: Record<Role, ScreenKey> = {
  operator: "platform-console",
  owner: "settings",
  signer: "approvals",
  payroll: "payroll",
  treasurer: "payments",
  funder: "funding",
  beneficiary: "my-payments",
  auditor: "receipts",
};

/**
 * Landing screen for a role set. A single role lands on its dashboard; two or
 * more roles land on the consolidated home (null), which composes `sectionsFor`.
 */
export function landingScreen(roles: Role[]): ScreenKey | null {
  if (roles.length === 1) return ROLE_LANDING[roles[0]];
  return null;
}

// --- Backend capabilities (used by API guards) ----------------------------

export const CAPABILITIES = [
  "tenant:create",
  "tenant:update",
  "tenant:suspend",
  "tenant:archive",
  "operator:manage",
  "tenant:settings",
  "tenant:close",
  "role:assign",
  "directory:full",
  "directory:read",
  "payment:prepare",
  "payment:execute",
  "payment:approve",
  "payment:claim",
  "payroll:manage",
  "stream:manage",
  "treasury:fund",
  "report:read",
  "self:read",
  "billing:manage",
  "billing:read",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Capabilities granted by each role (additive across a user's roles). */
export const ROLE_CAPABILITIES: Record<Role, Capability[]> = {
  operator: [
    "tenant:create",
    "tenant:update",
    "tenant:suspend",
    "tenant:archive",
    "operator:manage",
    "billing:manage",
    "billing:read",
  ],
  owner: ["tenant:settings", "tenant:close", "role:assign", "directory:full", "report:read", "billing:read"],
  signer: ["payment:approve", "report:read"],
  payroll: ["payroll:manage", "stream:manage", "directory:full", "report:read"],
  treasurer: ["payment:prepare", "payment:execute", "report:read", "billing:read"],
  funder: ["treasury:fund", "report:read"],
  beneficiary: ["payment:claim", "self:read"],
  auditor: ["report:read", "billing:read"],
};

/** All capabilities for a role set (union). */
export function capabilitiesFor(roles: Role[]): Set<Capability> {
  const set = new Set<Capability>();
  for (const role of roles) for (const cap of ROLE_CAPABILITIES[role]) set.add(cap);
  return set;
}

export function hasCapability(roles: Role[], capability: Capability): boolean {
  return capabilitiesFor(roles).has(capability);
}

// --- Reports access -------------------------------------------------------

export const REPORT_TYPES = ["audit", "payroll", "budget", "grants", "cashflow"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Reports a role may see. "own" = only the user's own payment history. */
export const REPORT_ACCESS: Record<Role, ReportType[] | "all" | "own"> = {
  operator: [],
  owner: "all",
  signer: ["budget", "audit"],
  payroll: ["payroll", "grants"],
  treasurer: ["cashflow", "budget", "payroll"],
  funder: ["audit", "cashflow"],
  beneficiary: "own",
  auditor: ["audit"],
};

/** Reports visible to a role set (union; "all" wins; "own" flattened out). */
export function reportsFor(roles: Role[]): ReportType[] | "all" | "own" {
  const selected = new Set<ReportType>();
  let all = false;
  let own = false;
  for (const role of roles) {
    const access = REPORT_ACCESS[role];
    if (access === "all") all = true;
    else if (access === "own") own = true;
    else for (const r of access) selected.add(r);
  }
  if (all) return "all";
  if (selected.size > 0) return [...selected];
  return own ? "own" : [];
}
