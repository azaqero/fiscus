// Thin helpers over the shared @fiscus/core role contract. No role/matrix is
// redefined here.

import {
  canSee,
  hasCapability,
  landingScreen,
  permissionFor,
  sectionsFor,
  type Capability,
  type Permission,
  type Role,
  type ScreenKey,
} from "@fiscus/core";

export {
  canSee,
  hasCapability,
  permissionFor,
  sectionsFor,
  type Capability,
  type Permission,
  type Role,
  type ScreenKey,
};

export function screenPath(screen: ScreenKey): string {
  return `/app/${screen}`;
}

/**
 * Presentation layer for the role contract: human labels and a navigation
 * grouping. The core `SCREENS` list is an implementation detail — it must never
 * reach the UI as a raw, capitalised slug (see spec/roles.md for the matrix).
 */
export type ScreenGroup = "Treasury" | "Payroll" | "Records" | "Workspace";

export interface ScreenMeta {
  label: string;
  group: ScreenGroup;
  /** Verb for the overview card's call to action. */
  verb: string;
  oneLiner: string;
}

export const SCREEN_META: Record<ScreenKey, ScreenMeta> = {
  "platform-console": {
    label: "Platform console",
    group: "Workspace",
    verb: "Open console",
    oneLiner: "Tenant lifecycle, directory and reports for platform operators.",
  },
  settings: {
    label: "Policy",
    group: "Workspace",
    verb: "Review policy",
    oneLiner: "Threshold, period cap, categories, allowlist and apply delay.",
  },
  directory: {
    label: "Directory",
    group: "Payroll",
    verb: "Manage directory",
    oneLiner: "People and payment addresses used across payroll and approvals.",
  },
  treasury: {
    label: "Treasury",
    group: "Treasury",
    verb: "Open treasury",
    oneLiner: "Balance, signers and the period cap at a glance.",
  },
  funding: {
    label: "Funding",
    group: "Treasury",
    verb: "Fund treasury",
    oneLiner: "Deposit ADA into the policy-controlled treasury.",
  },
  approvals: {
    label: "Approvals",
    group: "Treasury",
    verb: "Collect signatures",
    oneLiner: "Payouts waiting for the required signatures.",
  },
  payroll: {
    label: "Payroll",
    group: "Payroll",
    verb: "Open payroll",
    oneLiner: "Vesting streams funded by this treasury.",
  },
  streams: {
    label: "Streams",
    group: "Payroll",
    verb: "Review streams",
    oneLiner: "Every stream in the workspace, with claimable balances.",
  },
  "my-payments": {
    label: "My payments",
    group: "Payroll",
    verb: "Claim",
    oneLiner: "Your vesting streams, claimable as they unlock.",
  },
  payments: {
    label: "Payments",
    group: "Records",
    verb: "Open payments",
    oneLiner: "Approved outflows and their on-chain receipts.",
  },
  receipts: {
    label: "Receipts",
    group: "Records",
    verb: "Verify receipts",
    oneLiner: "One verifiable receipt minted for every payout.",
  },
  reports: {
    label: "Reports",
    group: "Records",
    verb: "Open reports",
    oneLiner: "Payroll, grants, budget, cashflow and audit reports; CSV or PDF.",
  },
  billing: {
    label: "Billing",
    group: "Workspace",
    verb: "Review billing",
    oneLiner: "Plan, usage and invoices for this workspace.",
  },
};

const SCREEN_GROUP_ORDER: ScreenGroup[] = ["Treasury", "Payroll", "Records", "Workspace"];

/** Visible screens for a role set, chunked into at most three items per group. */
export function screenGroups(
  roles: Role[],
): { group: ScreenGroup; screens: ScreenKey[] }[] {
  const visible = sectionsFor(roles);
  return SCREEN_GROUP_ORDER.map((group) => ({
    group,
    screens: visible.filter((screen) => SCREEN_META[screen].group === group),
  })).filter((entry) => entry.screens.length > 0);
}

/** Single role → its dashboard; multiple roles → consolidated home. */
export function landingPath(roles: Role[]): string {
  const screen = landingScreen(roles);
  return screen ? screenPath(screen) : "/app";
}
