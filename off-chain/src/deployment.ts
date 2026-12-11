// Per-tenant deployment records (filesystem side). Shared types and the
// onboarding step order now live in @fiscus/core; this module keeps only the
// Node-only read/write helpers.
//
// Node-only (uses the filesystem), imported by the CLI and the onboarding
// orchestrator, never by the browser bundle.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  ONBOARDING_STEPS,
  type Deployment,
  type NetworkName,
  type OnboardingStep,
  type TenantParameters,
} from "@fiscus/core";

export {
  ONBOARDING_STEPS,
  type Deployment,
  type DeploymentScripts,
  type NetworkName,
  type OnboardingStep,
  type OutRef,
  type TenantParameters,
} from "@fiscus/core";

/** Directory holding deployment records. Override with FISCUS_DEPLOYMENTS_DIR. */
export function deploymentsDir(): string {
  return process.env.FISCUS_DEPLOYMENTS_DIR
    ? resolve(process.env.FISCUS_DEPLOYMENTS_DIR)
    : resolve(process.cwd(), "..", "deployments");
}

export function deploymentPath(tenant: string): string {
  return resolve(deploymentsDir(), `${tenant}.json`);
}

export function loadDeployment(tenant: string): Deployment | null {
  const path = deploymentPath(tenant);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as Deployment;
}

export function saveDeployment(deployment: Deployment): void {
  const path = deploymentPath(deployment.tenant);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

/** The next step to run: the first one not yet completed. */
export function nextStep(deployment: Deployment): OnboardingStep | null {
  for (const step of ONBOARDING_STEPS) {
    if (!deployment.completed.includes(step)) return step;
  }
  return null;
}

/** True when `step` may run: every predecessor is completed. */
export function canRunStep(deployment: Deployment, step: OnboardingStep): boolean {
  const index = ONBOARDING_STEPS.indexOf(step);
  if (index < 0) return false;
  return ONBOARDING_STEPS.slice(0, index).every((s) =>
    deployment.completed.includes(s),
  );
}

/** Mark a step completed, optionally recording the transaction that did it. */
export function completeStep(
  deployment: Deployment,
  step: OnboardingStep,
  txHash?: string,
): void {
  if (!deployment.completed.includes(step)) deployment.completed.push(step);
  if (txHash) deployment.txs[step] = txHash;
}

/**
 * A brand-new deployment record with the given parameters. `done` is a
 * verification step, not a transaction: it is recorded only after the final
 * checks pass.
 */
export function newDeployment(
  tenant: string,
  network: NetworkName,
  parameters: TenantParameters,
): Deployment {
  return {
    version: 1,
    tenant,
    network,
    parameters,
    scripts: {},
    completed: [],
    txs: {},
  };
}
