// Numbered, resumable onboarding for one tenant (ADR-0009).
//
// Steps: settings -> wallet -> spenders -> receipt -> done. Only `settings`
// and `wallet` submit transactions; `spenders` and `receipt` derive and record
// hashes; `done` verifies the treasury exists on chain. A step never runs
// before its predecessor, and a completed step is skipped on resume.
//
// Node-only: builds and submits transactions with the wallet from .env.local.

import { readFileSync } from "node:fs";

import {
  guard,
  resolveScriptHash,
  resolvePaymentKeyHash,
  stringToHex,
  TxBuilder,
  type MeshWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  SETTINGS_TOKEN_NAME,
  withdrawalScriptAddress,
} from "@contracts-library/meshjs";
import {
  createWalletFromEnv,
  loadEnv,
  resolveNetwork,
  topupOnDevnet,
  waitForTx,
  type ChainProvider,
  type ChainEnv,
} from "./node.js";
import {
  canRunStep,
  completeStep,
  loadDeployment,
  saveDeployment,
  type Deployment,
  type OnboardingStep,
} from "./deployment.js";
import {
  nextSpendDatum,
  lovelaceOf,
} from "./spendState.js";
import {
  receiptParamsFor,
  settingsAddressFor,
  settingsLaunchParts,
  settingsScriptFor,
  spenderScriptsFor,
  walletAddressFor,
  walletMintPartsFor,
  walletScriptHashFor,
  networkIdOf,
  setWalletCodeOverride,
  setSettingsCodeOverride,
} from "./treasury.js";
import { vestingAddressFor, vestingScriptHashFor } from "./vesting.js";
import { receiptPolicyId } from "./receipt.js";

export interface OnboardContext {
  deployment: Deployment;
  wallet: MeshWallet;
  provider: ChainProvider;
  builder: TxBuilder;
  env: ChainEnv;
}

/** Build the runtime context for an existing deployment. */
export async function onboardContext(deployment: Deployment): Promise<OnboardContext> {
  // Debug-only: when FISCUS_TRACE_* points at raw validator code rebuilt with
  // `aiken build -t verbose`, use it so a failing mint reports its traces.
  const tracedWallet = process.env.FISCUS_TRACE_WALLET;
  if (tracedWallet) {
    setWalletCodeOverride(readFileSync(tracedWallet, "utf-8").trim());
    console.warn(
      `⚠ using traced smart-wallet code from ${tracedWallet} — policy id differs; devnet only`,
    );
  } else {
    setWalletCodeOverride(undefined);
  }
  const tracedSettings = process.env.FISCUS_TRACE_SETTINGS;
  if (tracedSettings) {
    setSettingsCodeOverride(readFileSync(tracedSettings, "utf-8").trim());
    console.warn(
      `⚠ using traced settings code from ${tracedSettings} — policy id differs; devnet only`,
    );
  } else {
    setSettingsCodeOverride(undefined);
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(`Missing configuration: ${env.missing.join(", ")}`);
  }
  const { wallet, provider } = await createWalletFromEnv(env.env);
  const network = await resolveNetwork(env.env, provider);
  const builder = new TxBuilder({ network, provider });
  return { deployment, wallet, provider, builder, env: env.env };
}

async function firstUtxo(wallet: MeshWallet, provider: ChainProvider): Promise<UTxO> {
  // The wallet keeps its own UTxO set, which can lag behind the provider after
  // a faucet top-up on a local devnet. Fall back to the provider's view rather
  // than failing with an empty wallet while the chain already has funds.
  const utxos = await wallet.getUtxos();
  if (utxos && utxos.length > 0) return utxos[0]!;
  const address = await wallet.getChangeAddress();
  const fromProvider = await provider.fetchAddressUTxOs(address);
  if (fromProvider.length > 0) return fromProvider[0]!;
  throw new Error("The wallet has no UTxOs");
}

async function submit(
  builder: TxBuilder,
  wallet: MeshWallet,
  provider: ChainProvider,
  parts: Parameters<TxBuilder["build"]>[0],
  address?: string,
): Promise<string> {
  let built;
  try {
    built = await builder.build(parts, { payer: wallet });
  } catch (error) {
    if (process.env.FISCUS_TRACE_ANY) {
      // Debug-only: dump the full evaluation error, which carries the script
      // trace logs the short message hides (see FISCUS_TRACE_* overrides).
      const { inspect } = await import("node:util");
      console.error(inspect(error, { depth: 12, colors: false }));
    }
    throw error;
  }
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);
  return built.txHash;
}

/** Step 1: launch the typed Settings holding WalletConfig. */
export async function stepSettings(ctx: OnboardContext) {
  const { deployment, wallet, builder } = ctx;
  const seed = await firstUtxo(wallet, ctx.provider);
  deployment.scripts.settings = {
    seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
    tokenName: SETTINGS_TOKEN_NAME,
    policyId: "",
  };
  deployment.scripts.settings.policyId = resolveScriptHash(
    settingsScriptFor(deployment).code,
    "V3",
  );
  saveDeployment(deployment);
  const txHash = await submit(
    builder,
    wallet,
    ctx.provider,
    settingsLaunchParts(deployment, seed),
    settingsAddressFor(deployment),
  );
  completeStep(deployment, "settings", txHash);
  saveDeployment(deployment);
  return txHash;
}

/** Step 2: mint the treasury NFT (registers both spender scripts). */
export async function stepWallet(ctx: OnboardContext) {
  const { deployment, wallet, builder } = ctx;
  const seed = await firstUtxo(wallet, ctx.provider);
  deployment.scripts.wallet = {
    seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
    tokenName: stringToHex(`fiscus-${deployment.tenant}`),
    scriptHash: "",
    address: "",
  };
  deployment.scripts.wallet.scriptHash = walletScriptHashFor(deployment);
  deployment.scripts.wallet.address = walletAddressFor(deployment);
  saveDeployment(deployment);
  const parts = [
    ...walletMintPartsFor(deployment, seed),
    // The wallet's admin must sign the mint; declare it as a required signer.
    guard.pubKey({ keyHash: deployment.parameters.admin }),
  ];
  const txHash = await submit(
    builder,
    wallet,
    ctx.provider,
    parts,
    walletAddressFor(deployment),
  );
  completeStep(deployment, "wallet", txHash);
  saveDeployment(deployment);
  return txHash;
}

/** Step 3: derive and record the spender script hashes/addresses. */
export function stepSpenders(deployment: Deployment): void {
  const scripts = spenderScriptsFor(deployment);
  const networkId = networkIdOf(deployment);
  deployment.scripts.spenders = {
    periodLimit: {
      scriptHash: scripts.periodLimitHash,
      address: withdrawalScriptAddress(scripts.periodLimit, networkId),
    },
    allowlist: {
      scriptHash: scripts.allowlistHash,
      address: withdrawalScriptAddress(scripts.allowlist, networkId),
    },
  };
  completeStep(deployment, "spenders");
  saveDeployment(deployment);
}

/** Step 4: derive and record the receipt policy id. */
export function stepReceipt(deployment: Deployment): void {
  const params = receiptParamsFor(deployment);
  const policyId = receiptPolicyId(params);
  deployment.scripts.receipt = { policyId, scriptHash: policyId };
  completeStep(deployment, "receipt");
  saveDeployment(deployment);
}

/** Step 5: verify the treasury exists on chain. */
export async function stepDone(ctx: OnboardContext) {
  const { deployment, provider } = ctx;
  const utxos = await provider.fetchAddressUTxOs(walletAddressFor(deployment));
  if (utxos.length === 0) {
    throw new Error("The treasury address holds no UTxOs yet; mint step failed?");
  }
  completeStep(deployment, "done");
  saveDeployment(deployment);
}

export interface OnboardOptions {
  tenant: string;
  dryRun?: boolean;
}

/** Run every pending step in order. */
export async function onboard(options: OnboardOptions): Promise<Deployment> {
  const deployment = loadDeployment(options.tenant);
  if (!deployment) throw new Error(`No deployment record for "${options.tenant}"`);
  if (options.dryRun) {
    printDryRun(deployment);
    return deployment;
  }
  let ctx = await onboardContext(deployment);

  // A fresh local devnet starts with an empty wallet. Fund the onboarding
  // wallet from the faucet so `onboard` works without a manual top-up. On a
  // public network this is a no-op (the wallet must already be funded).
  if (ctx.env.provider.kind === "yaci") {
    const utxos = await ctx.wallet.getUtxos();
    if (!utxos || utxos.length === 0) {
      const address = await ctx.wallet.getChangeAddress();
      console.log("  · devnet wallet empty; topping up from the faucet");
      await topupOnDevnet(ctx.provider, address, "10000");
      // MeshWallet caches UTxOs for ~10 s and a faucet tx is not submitted by
      // this wallet, so wait on the provider, then rebuild the wallet so it
      // initializes from the funded address.
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const funded = await ctx.provider.fetchAddressUTxOs(address);
        if (funded.length > 0) break;
        await new Promise((r) => setTimeout(r, 2_000));
      }
      ctx = await onboardContext(deployment);
    }
  }

  const order: OnboardingStep[] = ["settings", "wallet", "spenders", "receipt", "done"];
  for (const step of order) {
    if (deployment.completed.includes(step)) continue;
    if (!canRunStep(deployment, step)) {
      throw new Error(`Cannot run "${step}" before its predecessors`);
    }
    switch (step) {
      case "settings":
        await stepSettings(ctx);
        break;
      case "wallet":
        await stepWallet(ctx);
        break;
      case "spenders":
        stepSpenders(deployment);
        break;
      case "receipt":
        stepReceipt(deployment);
        break;
      case "done":
        await stepDone(ctx);
        break;
    }
    console.log(`  ✓ ${step}`);
  }
  return deployment;
}

/** Print every hash/address the deployment will use, without sending anything. */
export function printDryRun(deployment: Deployment): void {
  const networkId = networkIdOf(deployment);
  console.log(`Tenant: ${deployment.tenant} (${deployment.network})`);
  console.log(`  cap: ${deployment.parameters.capLovelace} lovelace / ${deployment.parameters.intervalMs} ms`);
  console.log(`  floor: ${deployment.parameters.threshold}-of-${deployment.parameters.members.length}`);
  console.log(`  auditor: ${deployment.parameters.auditor}`);
  console.log(`  vesting script: ${vestingScriptHashFor()}`);
  console.log(`  vesting address: ${vestingAddressFor(networkId as 0 | 1)}`);
  if (deployment.scripts.settings) {
    console.log(`  settings policy: ${deployment.scripts.settings.policyId}`);
  }
  if (!deployment.scripts.wallet) {
    console.log("  treasury: pending (no wallet seed yet)");
    return;
  }
  console.log(`  treasury address: ${walletAddressFor(deployment)}`);
  console.log(`  treasury script hash: ${walletScriptHashFor(deployment)}`);
  const spenders = spenderScriptsFor(deployment);
  console.log(`  cap spender: ${spenders.periodLimitHash}`);
  console.log(`  allowlist spender: ${spenders.allowlistHash}`);
  console.log(`  receipt policy: ${receiptPolicyId(receiptParamsFor(deployment))}`);
}

/** Presence check used by `status`. */
export function deploymentReady(deployment: Deployment): boolean {
  return deployment.completed.includes("done");
}

// Re-exported so the CLI and demo can use one entry point.
export { loadDeployment, saveDeployment, nextSpendDatum, lovelaceOf, resolvePaymentKeyHash };
