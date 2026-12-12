// Two-phase onboarding: the operator prepares an UNSIGNED transaction, the
// Owner signs it with a CIP-30 wallet, and the service submits the signed
// bytes. No tenant key ever reaches the server.
//
// The owner address supplied at prepare time must hash to the tenant's owner
// key hash, so the operator cannot substitute its own wallet. The transaction
// is paid by (and its change returns to) the Owner, which also enforces the
// signature on chain.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  ONBOARDING_STEPS,
  buildUnsignedTx,
  networkIdOf,
  paymentKeyHashOf,
  receiptParamsFor,
  receiptPolicyId,
  SETTINGS_TOKEN_NAME,
  settingsAddressFor,
  settingsLaunchParts,
  settingsPolicyIdFor,
  spenderDeploymentScripts,
  walletAddressFor,
  walletMintPartsForOnboarding,
  walletScriptHashFor,
  type ChainProvider,
  type Deployment,
  type NetworkName,
  type OnboardingStep,
  type TenantParameters,
} from "@fiscus/core";
import { eq } from "drizzle-orm";

import { deploymentForTenant, deploymentsDir } from "./chainSource.js";
import type { PlatformDb } from "./db/client.js";
import { tenants, type TenantRow } from "./db/schema.js";
import { writeAudit } from "./repo.js";

export class ProvisionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 502 = 400,
  ) {
    super(message);
  }
}

export interface ProvisionParameters {
  capLovelace?: number;
  intervalMs?: number;
  members?: string[];
  threshold?: number;
  auditor?: string;
  auditorAddress?: string;
  categories?: string[];
  allowlist?: string[];
  applyDelayMs?: number;
}

const DEFAULT_CATEGORIES = ["payroll", "grant", "contractor", "recovery", "bonus"];

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

/** Tenant parameters for a brand-new deployment; the Owner is always admin. */
export function buildTenantParameters(
  tenant: TenantRow,
  ownerAddress: string,
  input: ProvisionParameters = {},
): TenantParameters {
  const owner = tenant.ownerKeyHash;
  const members = input.members?.length ? input.members : [owner];
  const threshold = input.threshold ?? Math.min(2, members.length);
  const auditorAddress = input.auditorAddress ?? ownerAddress;
  const parameters: TenantParameters = {
    capLovelace: input.capLovelace ?? 50_000_000,
    intervalMs: input.intervalMs ?? 300_000,
    members,
    threshold,
    allowlist: unique(input.allowlist?.length ? input.allowlist : [auditorAddress, ownerAddress]),
    admin: owner,
    auditor: input.auditor ?? owner,
    auditorAddress,
    categories: input.categories?.length ? input.categories : DEFAULT_CATEGORIES,
    applyDelayMs: input.applyDelayMs ?? 0,
  };
  validateParameters(parameters, tenant, ownerAddress);
  return parameters;
}

function validateParameters(
  parameters: TenantParameters,
  tenant: TenantRow,
  ownerAddress: string,
): void {
  if (paymentKeyHashOf(ownerAddress) !== tenant.ownerKeyHash) {
    throw new ProvisionError("owner_address_mismatch", 400);
  }
  if (parameters.admin !== tenant.ownerKeyHash) {
    throw new ProvisionError("admin_must_be_owner", 400);
  }
  if (!parameters.members.includes(tenant.ownerKeyHash)) {
    throw new ProvisionError("owner_must_be_member", 400);
  }
  if (parameters.threshold < 1 || parameters.threshold > parameters.members.length) {
    throw new ProvisionError("invalid_threshold", 400);
  }
  // Segregation of duties: never a single-approver treasury.
  if (parameters.threshold < 2) {
    throw new ProvisionError("threshold_too_low", 400);
  }
  if (!parameters.auditorAddress) throw new ProvisionError("missing_auditor_address", 400);
  if (!/^addr(_test)?1/.test(parameters.auditorAddress)) {
    throw new ProvisionError("invalid_auditor_address", 400);
  }
  if (!parameters.auditorAddress.startsWith(tenant.network === "mainnet" ? "addr1" : "addr_test1")) {
    throw new ProvisionError("auditor_network_mismatch", 400);
  }
  if (!paymentKeyHashOf(ownerAddress)) throw new ProvisionError("invalid_owner_address", 400);
}

function newDeployment(
  tenant: TenantRow,
  parameters: TenantParameters,
): Deployment {
  return {
    version: 1,
    tenant: tenant.name,
    network: tenant.network as NetworkName,
    parameters,
    scripts: {},
    completed: [],
    txs: {},
  };
}

function deploymentFile(name: string): string {
  return join(deploymentsDir(), `${name}.json`);
}

function saveDeployment(deployment: Deployment): void {
  const file = deploymentFile(deployment.tenant);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(deployment, null, 2)}\n`);
}

function complete(deployment: Deployment, step: OnboardingStep, txHash?: string): void {
  if (!deployment.completed.includes(step)) deployment.completed.push(step);
  if (txHash) deployment.txs[step] = txHash;
}

function canRun(deployment: Deployment, step: OnboardingStep): boolean {
  const index = ONBOARDING_STEPS.indexOf(step);
  return (
    index >= 0 &&
    ONBOARDING_STEPS.slice(0, index).every((predecessor) =>
      deployment.completed.includes(predecessor),
    )
  );
}

/** Derive and record the steps that need no signature (spenders, receipt). */
function deriveReadySteps(deployment: Deployment): boolean {
  let changed = false;
  for (const step of ONBOARDING_STEPS) {
    if (deployment.completed.includes(step) || !canRun(deployment, step)) continue;
    if (step === "spenders") {
      deployment.scripts.spenders = spenderDeploymentScripts(deployment);
      complete(deployment, "spenders");
      changed = true;
    } else if (step === "receipt") {
      const policyId = receiptPolicyId(receiptParamsFor(deployment));
      deployment.scripts.receipt = { policyId, scriptHash: policyId };
      complete(deployment, "receipt");
      changed = true;
    }
  }
  return changed;
}

function nextTransactionStep(deployment: Deployment): OnboardingStep | null {
  for (const step of ["settings", "wallet"] as const) {
    if (!deployment.completed.includes(step)) {
      if (!canRun(deployment, step)) {
        throw new ProvisionError(`cannot_run_${step}`, 409);
      }
      return step;
    }
  }
  return null;
}

async function ownerSeed(provider: ChainProvider, ownerAddress: string) {
  const utxos = await provider.fetchAddressUTxOs(ownerAddress);
  if (utxos.length === 0) throw new ProvisionError("owner_address_has_no_utxos", 400);
  return utxos[0]!;
}

export interface PreparedOnboarding {
  step: OnboardingStep | null;
  unsignedTx: string | null;
  txHash: string | null;
  completed: OnboardingStep[];
  next: OnboardingStep | null;
}

async function prepareNext(
  provider: ChainProvider,
  deployment: Deployment,
  ownerAddress: string,
): Promise<PreparedOnboarding> {
  deriveReadySteps(deployment);
  const step = nextTransactionStep(deployment);
  if (!step) {
    await markDoneIfPresent(provider, deployment);
    saveDeployment(deployment);
    return {
      step: null,
      unsignedTx: null,
      txHash: null,
      completed: deployment.completed,
      next: null,
    };
  }

  const seed = await ownerSeed(provider, ownerAddress);
  let parts;
  if (step === "settings") {
    deployment.scripts.settings = {
      seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
      tokenName: SETTINGS_TOKEN_NAME,
      policyId: "",
    };
    deployment.scripts.settings.policyId = settingsPolicyIdFor(deployment);
    parts = {
      parts: settingsLaunchParts(deployment, seed),
      payerAddress: ownerAddress,
      target: settingsAddressFor(deployment),
    };
  } else {
    deployment.scripts.wallet = {
      seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
      tokenName: Buffer.from(`fiscus-${deployment.tenant}`).toString("hex"),
      scriptHash: "",
      address: "",
    };
    deployment.scripts.wallet.scriptHash = walletScriptHashFor(deployment);
    deployment.scripts.wallet.address = walletAddressFor(deployment);
    parts = {
      parts: walletMintPartsForOnboarding(deployment, seed),
      payerAddress: ownerAddress,
      target: walletAddressFor(deployment),
    };
  }
  // Persist the seed/derived scripts before building; a retry recomputes them.
  saveDeployment(deployment);

  const built = await buildUnsignedTx(parts.parts, {
    network: deployment.network,
    provider,
    payer: parts.payerAddress,
  });
  return {
    step,
    unsignedTx: built.tx,
    txHash: built.txHash,
    completed: deployment.completed,
    next: step,
  };
}

async function markDoneIfPresent(
  provider: ChainProvider,
  deployment: Deployment,
): Promise<void> {
  if (deployment.completed.includes("done")) return;
  if (!deployment.scripts.wallet) return;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const utxos = await provider.fetchAddressUTxOs(walletAddressFor(deployment));
    if (utxos.length > 0) {
      complete(deployment, "done");
      saveDeployment(deployment);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

export interface PrepareInput {
  tenantId: string;
  actor: string;
  ownerAddress: string;
  parameters?: ProvisionParameters;
}

export interface SubmitInput {
  tenantId: string;
  actor: string;
  step: OnboardingStep;
  tx: string;
}

/** Resolve (or create) the tenant deployment record. */
export async function deploymentForProvision(
  db: PlatformDb,
  tenant: TenantRow,
  ownerAddress: string,
  parameters?: ProvisionParameters,
): Promise<Deployment> {
  const existing = await deploymentForTenant(db, tenant.id);
  if (existing) return existing;

  const record = newDeployment(
    tenant,
    buildTenantParameters(tenant, ownerAddress, parameters),
  );
  saveDeployment(record);
  const deploymentPath = `${tenant.name}.json`;
  await db
    .update(tenants)
    .set({ deploymentPath })
    .where(eq(tenants.id, tenant.id));
  await writeAudit(db, {
    tenantId: tenant.id,
    actor: "system",
    action: "tenant.deployment.record",
    target: tenant.name,
  });
  return record;
}

export async function prepareProvision(
  db: PlatformDb,
  provider: ChainProvider,
  input: PrepareInput,
): Promise<PreparedOnboarding> {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);
  if (!tenant) throw new ProvisionError("not_found", 404);
  if (tenant.status !== "active") throw new ProvisionError("tenant_not_active", 409);

  const deployment = await deploymentForProvision(
    db,
    tenant,
    input.ownerAddress,
    input.parameters,
  );
  if (deployment.parameters.admin !== tenant.ownerKeyHash) {
    throw new ProvisionError("admin_must_be_owner", 400);
  }
  const prepared = await prepareNext(provider, deployment, input.ownerAddress);
  await writeAudit(db, {
    tenantId: tenant.id,
    actor: input.actor,
    action: "tenant.provision.prepare",
    target: prepared.step ?? "done",
  });
  return prepared;
}

export async function submitProvision(
  db: PlatformDb,
  provider: ChainProvider,
  input: SubmitInput,
): Promise<PreparedOnboarding> {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);
  if (!tenant) throw new ProvisionError("not_found", 404);
  const deployment = await deploymentForTenant(db, tenant.id);
  if (!deployment) throw new ProvisionError("deployment_not_found", 404);

  const expected = nextTransactionStep(deployment);
  if (expected !== input.step) {
    throw new ProvisionError(`expected_step_${expected ?? "none"}`, 409);
  }
  if (!input.tx.trim()) throw new ProvisionError("missing_signed_tx", 400);

  let txHash: string;
  try {
    txHash = await provider.submitTx(input.tx);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    throw new ProvisionError(`submit_failed: ${reason}`, 502);
  }

  complete(deployment, input.step, txHash);
  deriveReadySteps(deployment);
  saveDeployment(deployment);

  if (input.step === "wallet") {
    await markDoneIfPresent(provider, deployment);
  }

  await writeAudit(db, {
    tenantId: tenant.id,
    actor: input.actor,
    action: "tenant.provision.submit",
    target: input.step,
  });

  return {
    step: input.step,
    unsignedTx: null,
    txHash,
    completed: deployment.completed,
    next: nextTransactionStep(deployment),
  };
}
