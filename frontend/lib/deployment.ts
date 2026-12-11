// Local mirror of the off-chain deployment record (off-chain/src/deployment.ts).
// The browser never imports node-only modules, so the shape is redeclared here.

export type NetworkName = "preview" | "preprod" | "mainnet";
export type OnboardingStep = "settings" | "wallet" | "spenders" | "receipt" | "done";

export interface OutRef {
  txHash: string;
  outputIndex: number;
}

export interface TenantParameters {
  capLovelace: number;
  intervalMs: number;
  members: string[];
  threshold: number;
  allowlist: string[];
  admin: string;
  auditor: string;
  auditorAddress: string;
  categories: string[];
  applyDelayMs: number;
}

export interface Deployment {
  version: 1;
  tenant: string;
  network: NetworkName;
  parameters: TenantParameters;
  scripts: {
    settings?: { seed: OutRef; policyId: string; tokenName: string };
    wallet?: { seed: OutRef; tokenName: string; scriptHash: string; address: string };
    spenders?: {
      periodLimit: { scriptHash: string; address: string };
      allowlist: { scriptHash: string; address: string };
    };
    receipt?: { policyId: string; scriptHash: string };
  };
  completed: OnboardingStep[];
  txs: Partial<Record<OnboardingStep, string>>;
}

export const TENANT = process.env.NEXT_PUBLIC_TENANT ?? "preprod";

/** Load a tenant deployment record from the bundled `public/deployments/` copy. */
export async function loadDeployment(
  tenant: string = TENANT,
): Promise<Deployment> {
  const res = await fetch(`/deployments/${tenant}.json`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(
      `No deployment record for tenant "${tenant}" (run \`just onboard\` first).`,
    );
  }
  return (await res.json()) as Deployment;
}
