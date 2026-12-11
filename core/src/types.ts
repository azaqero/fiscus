// Pure types for per-tenant deployment records. No filesystem, no secrets —
// safe to import from any runtime (browser, backend, CLI).

export type NetworkName = "preview" | "preprod" | "mainnet";

export type OnboardingStep = "settings" | "wallet" | "spenders" | "receipt" | "done";

export const ONBOARDING_STEPS: OnboardingStep[] = [
  "settings",
  "wallet",
  "spenders",
  "receipt",
  "done",
];

export interface OutRef {
  txHash: string;
  outputIndex: number;
}

/** Everything a tenant chooses. These values become script parameters. */
export interface TenantParameters {
  /** Monthly (per-period) lovelace cap. */
  capLovelace: number;
  /** Period length in POSIX ms (30 days in production, minutes in the demo). */
  intervalMs: number;
  /** Payment key hashes of the M-of-N floor. */
  members: string[];
  /** m in M-of-N. */
  threshold: number;
  /** Recipient allowlist, as bech32 payout addresses. */
  allowlist: string[];
  /** Payment key hash that owns the treasury (admin credential). */
  admin: string;
  /** Payment key hash that receives every receipt (policy parameter). */
  auditor: string;
  /** Bech32 address of that same auditor (receipt output destination). */
  auditorAddress: string;
  /** Receipt categories the tenant accepts (payroll, grant, ...). */
  categories: string[];
  /** Settings apply delay in ms (0 for demos). */
  applyDelayMs: number;
}

export interface DeploymentScripts {
  settings?: {
    seed: OutRef;
    policyId: string;
    tokenName: string;
  };
  wallet?: {
    seed: OutRef;
    tokenName: string;
    scriptHash: string;
    address: string;
  };
  spenders?: {
    periodLimit: { scriptHash: string; address: string };
    allowlist: { scriptHash: string; address: string };
  };
  receipt?: {
    policyId: string;
    scriptHash: string;
  };
}

export interface Deployment {
  version: 1;
  tenant: string;
  network: NetworkName;
  parameters: TenantParameters;
  scripts: DeploymentScripts;
  /** Steps already completed (a step may derive data without submitting a tx). */
  completed: OnboardingStep[];
  /** Transaction hash recorded for each step that submitted one. */
  txs: Partial<Record<OnboardingStep, string>>;
}
