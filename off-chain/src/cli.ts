// Fiscus CLI: onboarding and operations.
//
//   npx tsx src/cli.ts init <tenant> [flags]   create a deployment record
//   npx tsx src/cli.ts status <tenant>         print the deployment and next step
//   npx tsx src/cli.ts onboard <tenant> [--dry-run]
//   npx tsx src/cli.ts deposit <tenant> <ada>
//   npx tsx src/cli.ts pay <tenant> <address> <ada> [--category c] [--signer mnemonic]...
//   npx tsx src/cli.ts lock <tenant> <ada> [--beneficiary ...] [--category c] [--signer mnemonic]...
//   npx tsx src/cli.ts claim <tenant> <txhash#ix> [--category c]
//   npx tsx src/cli.ts cancel <tenant> <txhash#ix>
//   npx tsx src/cli.ts update-allowlist <tenant> <addr1,addr2,...> [--signer mnemonic]...
//   npx tsx src/cli.ts update-cap <tenant> <ada> <interval-min> [--signer mnemonic]...
//   npx tsx src/cli.ts config-propose <tenant> --members ... [--threshold n]
//   npx tsx src/cli.ts config-apply <tenant> --members ... [--threshold n]
//   npx tsx src/cli.ts reonboard <tenant> [--as new-tenant]
//   npx tsx src/cli.ts keys                    generate three throwaway keys
//
// Parameters default to the demo values (50 ADA cap, 5-minute periods,
// categories payroll/grant/contractor/recovery/bonus). Secrets never live in
// the deployment file: the mnemonic stays in .env.local.

import { deserializeDatum, resolvePaymentKeyHash, type UTxO } from "@meshsdk/core";
import { generateMnemonic } from "@meshsdk/common";
import { MeshWallet } from "@meshsdk/wallet";
import {
  completeStep,
  loadDeployment,
  newDeployment,
  nextStep,
  saveDeployment,
  type Deployment,
  type NetworkName,
  type TenantParameters,
} from "./deployment.js";
import { createWalletFromEnv, loadEnv } from "./node.js";
import { onboard, onboardContext, printDryRun, type OnboardContext } from "./onboard.js";
import {
  applyWalletConfig,
  cancelStream,
  claimStream,
  deposit,
  fundStreamFromTreasury,
  pay,
  proposeWalletConfig,
  updateTreasury,
} from "./operations.js";
import { adaStreamDatum, decodeVestingDatum, vestingAddressFor } from "./vesting.js";
import { withInlineDatum } from "./spendState.js";
import type { VestingDatum } from "@contracts-library/meshjs";

const DEFAULT_CATEGORIES = ["payroll", "grant", "contractor", "recovery", "bonus"];
const ADA = 1_000_000;

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function flags(args: string[], name: string): string[] | undefined {
  const value = flag(args, name);
  return value ? value.split(",").map((v) => v.trim()).filter(Boolean) : undefined;
}

async function payerIdentity(): Promise<{ keyHash: string; address: string }> {
  const env = loadEnv();
  if (!env.ok) throw new Error(`Missing configuration: ${env.missing.join(", ")}`);
  const { wallet } = await createWalletFromEnv(env.env);
  const address = await wallet.getChangeAddress();
  return { keyHash: resolvePaymentKeyHash(address), address };
}

async function init(args: string[]): Promise<void> {
  const tenant = args[0];
  if (!tenant) throw new Error("Usage: init <tenant> [flags]");

  const identity = await payerIdentity();
  const members = flags(args, "members") ?? [identity.keyHash];
  const threshold = Number(flag(args, "threshold") ?? Math.min(2, members.length));
  if (threshold < 1 || threshold > members.length) {
    throw new Error(`Invalid threshold ${threshold} for ${members.length} members`);
  }
  const auditorAddress = flag(args, "auditor-address") ?? identity.address;
  const network = (flag(args, "network") ?? "preprod") as NetworkName;
  const vestingAddress = vestingAddressFor(network === "mainnet" ? 1 : 0);

  const parameters: TenantParameters = {
    capLovelace: Number(flag(args, "cap-ada") ?? 50) * ADA,
    intervalMs: Number(flag(args, "interval-min") ?? 5) * 60_000,
    members,
    threshold,
    // The auditor receives every receipt's min-UTxO and a vesting stream is
    // funded by a treasury payout to the vesting script; both are real treasury
    // outflows, and the allowlist constrains every non-wallet output, so both
    // must be allowlisted. Include them in the default so a fresh tenant can
    // pay and fund streams from the treasury.
    allowlist: flags(args, "allowlist") ?? [identity.address, auditorAddress, vestingAddress],
    admin: flag(args, "admin") ?? identity.keyHash,
    auditor: flag(args, "auditor") ?? identity.keyHash,
    auditorAddress,
    categories: flags(args, "categories") ?? DEFAULT_CATEGORIES,
    applyDelayMs: Number(flag(args, "apply-delay-ms") ?? 0),
  };

  const deployment = newDeployment(tenant, network, parameters);
  saveDeployment(deployment);
  console.log(`Wrote deployment for "${tenant}" (${network}).`);
  printDryRun(deployment);
}

function status(args: string[]): void {
  const tenant = args[0];
  if (!tenant) throw new Error("Usage: status <tenant>");
  const deployment = loadDeployment(tenant);
  if (!deployment) throw new Error(`No deployment "${tenant}"`);
  console.log(`Tenant: ${deployment.tenant} (${deployment.network})`);
  console.log(`  completed: ${deployment.completed.join(", ") || "(none)"}`);
  console.log(`  next step: ${nextStep(deployment) ?? "done"}`);
  for (const [step, txHash] of Object.entries(deployment.txs)) {
    console.log(`  ${step}: ${txHash}`);
  }
  printDryRun(deployment);
}

// ----------------------------- operations ------------------------------------

/** Collect every value following a repeated flag, e.g. `--signer a --signer b`. */
function multiFlag(args: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}` && args[i + 1] !== undefined) out.push(args[++i]!);
  }
  return out;
}

/** Parse "12.5" ADA into lovelace. */
function lovelaceFrom(ada: string): bigint {
  const value = Number(ada);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Invalid ADA amount: ${ada}`);
  return BigInt(Math.round(value * ADA));
}

function networkIdOf(ctx: OnboardContext): 0 | 1 {
  return ctx.deployment.network === "mainnet" ? 1 : 0;
}

function signerWallet(mnemonic: string, networkId: 0 | 1): MeshWallet {
  return new MeshWallet({
    networkId,
    key: { type: "mnemonic", words: mnemonic.trim().split(/\s+/) },
  });
}

/** A key hash from either a payment key hash or a bech32 address. */
function keyHashOf(raw: string): string {
  return raw.startsWith("addr") ? resolvePaymentKeyHash(raw) : raw;
}

async function tenantContext(tenant: string | undefined): Promise<OnboardContext> {
  if (!tenant) throw new Error("Missing <tenant>");
  const deployment = loadDeployment(tenant);
  if (!deployment) throw new Error(`No deployment "${tenant}"`);
  return onboardContext(deployment);
}

async function depositCmd(args: string[]): Promise<void> {
  const [tenant, ada] = args;
  if (!tenant || !ada) throw new Error("Usage: deposit <tenant> <ada>");
  const ctx = await tenantContext(tenant);
  const tx = await deposit(ctx, lovelaceFrom(ada));
  console.log(`deposit: ${tx}`);
}

async function payCmd(args: string[]): Promise<void> {
  const [tenant, address, ada] = args;
  if (!tenant || !address || !ada) {
    throw new Error("Usage: pay <tenant> <address> <ada> [--category c] [--signer mnemonic]...");
  }
  const ctx = await tenantContext(tenant);
  const category = flag(args, "category") ?? "payroll";
  const extra = multiFlag(args, "signer").map((m) => signerWallet(m, networkIdOf(ctx)));
  const tx = await pay(ctx, {
    payoutAddress: address,
    lovelace: lovelaceFrom(ada),
    category,
    signers: [ctx.wallet, ...extra],
  });
  console.log(`pay: ${tx}`);
}

async function lockCmd(args: string[]): Promise<void> {
  const [tenant, ada] = args;
  if (!tenant || !ada) {
    throw new Error(
      "Usage: lock <tenant> <ada> [--beneficiary hash|addr] [--locker hash|addr] [--start ms] [--end ms] [--recovery ms] [--category payroll] [--signer mnemonic]...",
    );
  }
  const ctx = await tenantContext(tenant);
  const payer = resolvePaymentKeyHash(await ctx.wallet.getChangeAddress());
  const beneficiary = keyHashOf(flag(args, "beneficiary") ?? payer);
  const locker = keyHashOf(flag(args, "locker") ?? payer);
  const startTime = Number(flag(args, "start") ?? Date.now());
  const endTime = Number(flag(args, "end") ?? startTime + 365 * 24 * 3600 * 1000);
  const recoveryTime = Number(flag(args, "recovery") ?? endTime + 30 * 24 * 3600 * 1000);
  const datum: VestingDatum = adaStreamDatum({
    beneficiary: { kind: "key", hash: beneficiary },
    locker: { kind: "key", hash: locker },
    totalLovelace: lovelaceFrom(ada),
    startTime,
    endTime,
    recoveryTime,
  });
  // The stream is funded by a treasury payout, not from the operator wallet:
  // it counts toward the cap and mints a receipt. Collect M-of-N signatures.
  const extra = multiFlag(args, "signer").map((m) => signerWallet(m, networkIdOf(ctx)));
  const category = flag(args, "category") ?? "payroll";
  const tx = await fundStreamFromTreasury(ctx, {
    datum,
    category,
    signers: [ctx.wallet, ...extra],
  });
  console.log(`fund: ${tx}`);
  console.log(`  funded from treasury; vesting address: ${vestingAddressFor(networkIdOf(ctx))}`);
}

async function streamFromRef(
  ctx: OnboardContext,
  ref: string | undefined,
): Promise<{ utxo: UTxO; datum: VestingDatum }> {
  const match = /^([0-9a-fA-F]{64})#(\d+)$/.exec(ref ?? "");
  if (!match) throw new Error("stream ref must be <txhash>#<index>");
  const utxos = await ctx.provider.fetchUTxOs(match[1]!);
  const index = Number(match[2]);
  const utxo = utxos.find((u) => u.input.outputIndex === index);
  if (!utxo) throw new Error(`No UTxO ${ref}`);
  if (!utxo.output.plutusData) throw new Error(`UTxO ${ref} has no inline datum`);
  const datum = decodeVestingDatum(deserializeDatum(utxo.output.plutusData));
  return { utxo: withInlineDatum(utxo), datum };
}

async function claimCmd(args: string[]): Promise<void> {
  const [tenant, ref] = args;
  if (!tenant || !ref) {
    throw new Error("Usage: claim <tenant> <txhash#ix> [--category c] [--valid-from ms]");
  }
  const ctx = await tenantContext(tenant);
  const { utxo, datum } = await streamFromRef(ctx, ref);
  const category = flag(args, "category") ?? "payroll";
  const validFrom = Number(flag(args, "valid-from") ?? Date.now() - 5_000);
  const tx = await claimStream(ctx, utxo, datum, category, validFrom);
  console.log(`claim: ${tx}`);
}

async function cancelCmd(args: string[]): Promise<void> {
  const [tenant, ref] = args;
  if (!tenant || !ref) {
    throw new Error("Usage: cancel <tenant> <txhash#ix> [--category c] [--valid-from ms]");
  }
  const ctx = await tenantContext(tenant);
  const { utxo, datum } = await streamFromRef(ctx, ref);
  const category = flag(args, "category") ?? "recovery";
  // Recovery is only valid at/after recoveryTime; anchor the lower bound there
  // so the transaction is valid once that moment is reached.
  const validFrom = Number(
    flag(args, "valid-from") ?? Math.max(Date.now() - 5_000, datum.recoveryTime),
  );
  const tx = await cancelStream(ctx, utxo, datum, validFrom, category);
  console.log(`cancel: ${tx}`);
}

/** Signers for an admin update: the operator wallet plus any `--signer`. */
function adminSigners(ctx: OnboardContext, args: string[]): MeshWallet[] {
  return [
    ctx.wallet,
    ...multiFlag(args, "signer").map((m) => signerWallet(m, networkIdOf(ctx))),
  ];
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

async function updateAllowlistCmd(args: string[]): Promise<void> {
  const [tenant, list] = args;
  if (!tenant || !list) {
    throw new Error(
      "Usage: update-allowlist <tenant> <addr1,addr2,...> [--signer mnemonic]...",
    );
  }
  const allowed = list.split(",").map((a) => a.trim()).filter(Boolean);
  if (allowed.length === 0) throw new Error("The allowlist cannot be empty");
  const ctx = await tenantContext(tenant);
  const tx = await updateTreasury(ctx, { allowlist: allowed, signers: adminSigners(ctx, args) });
  console.log(`update-allowlist: ${tx}`);
  console.log(`  allowlist: ${allowed.join(", ")}`);
}

async function updateCapCmd(args: string[]): Promise<void> {
  const [tenant, ada, minutes] = args;
  if (!tenant || !ada || !minutes) {
    throw new Error(
      "Usage: update-cap <tenant> <ada> <interval-minutes> [--signer mnemonic]...",
    );
  }
  const ctx = await tenantContext(tenant);
  const tx = await updateTreasury(ctx, {
    capLovelace: Math.round(Number(ada) * ADA),
    intervalMs: Math.round(Number(minutes) * 60_000),
    signers: adminSigners(ctx, args),
  });
  console.log(`update-cap: ${tx}`);
  console.log(`  cap: ${ada} ADA / ${minutes} min`);
}

function walletConfigFromFlags(args: string[]): { members: string[]; threshold: number } {
  const members = flags(args, "members") ?? [];
  const threshold = Number(flag(args, "threshold") ?? Math.min(2, members.length || 2));
  if (members.length === 0) throw new Error("Pass --members h1,h2,...");
  return { members, threshold };
}

async function proposeConfigCmd(args: string[]): Promise<void> {
  const [tenant] = args;
  if (!tenant) {
    throw new Error(
      "Usage: config-propose <tenant> --members h1,h2,... [--threshold 2] [--signer mnemonic]...",
    );
  }
  const { members, threshold } = walletConfigFromFlags(args);
  const ctx = await tenantContext(tenant);
  const validFrom = flag(args, "valid-from");
  const tx = await proposeWalletConfig(ctx, {
    members,
    threshold,
    signers: adminSigners(ctx, args),
    validFrom: validFrom ? Number(validFrom) : undefined,
  });
  console.log(`config-propose: ${tx}`);
  console.log(`  proposed: ${threshold}-of-${members.length}`);
}

async function applyConfigCmd(args: string[]): Promise<void> {
  const [tenant] = args;
  if (!tenant) {
    throw new Error(
      "Usage: config-apply <tenant> --members h1,h2,... [--threshold 2] [--valid-from ms] [--signer mnemonic]...",
    );
  }
  const { members, threshold } = walletConfigFromFlags(args);
  const ctx = await tenantContext(tenant);
  const validFrom = flag(args, "valid-from");
  const tx = await applyWalletConfig(ctx, {
    members,
    threshold,
    signers: adminSigners(ctx, args),
    validFrom: validFrom ? Number(validFrom) : undefined,
  });
  console.log(`config-apply: ${tx}`);
  console.log(`  active: ${threshold}-of-${members.length}`);
}

/**
 * Re-onboard a tenant as a new one (a fresh treasury/settings) with the same
 * parameters plus the vesting address in the allowlist, then run onboarding.
 * The old tenant is left untouched.
 */
async function reonboardCmd(args: string[]): Promise<void> {
  const tenant = args[0];
  if (!tenant) {
    throw new Error(
      "Usage: reonboard <tenant> [--as new-tenant] [--network preprod] [--members h1,h2,...] [--threshold 2] [--allowlist a1,a2] [--force]",
    );
  }
  const old = loadDeployment(tenant);
  if (!old) throw new Error(`No deployment "${tenant}"`);
  const newTenant = flag(args, "as") ?? `${tenant}-v2`;
  if (newTenant === tenant) {
    throw new Error("The new tenant must differ from the old one (use --as)");
  }
  if (loadDeployment(newTenant) && !args.includes("--force")) {
    throw new Error(`Deployment "${newTenant}" already exists; pass --force to overwrite`);
  }
  const network = (flag(args, "network") ?? old.network) as NetworkName;
  const vesting = vestingAddressFor(network === "mainnet" ? 1 : 0);
  const members = flags(args, "members") ?? old.parameters.members;
  const parameters: TenantParameters = {
    ...old.parameters,
    members,
    threshold: Number(flag(args, "threshold") ?? old.parameters.threshold),
    allowlist: unique([
      ...old.parameters.allowlist,
      vesting,
      ...(flags(args, "allowlist") ?? []),
    ]),
  };

  const identity = await payerIdentity();
  if (identity.keyHash !== parameters.admin) {
    throw new Error(
      `The current wallet (${identity.keyHash}) is not the admin (${parameters.admin}); ` +
        `re-onboarding must be signed by the admin key.`,
    );
  }

  saveDeployment(newDeployment(newTenant, network, parameters));
  console.log(`Re-onboarding "${tenant}" as "${newTenant}" (${network}) ...`);
  await onboard({ tenant: newTenant });
  const created = loadDeployment(newTenant);
  console.log(`re-onboarded: ${newTenant}`);
  console.log(`  treasury: ${created?.scripts.wallet?.address ?? "?"}`);
  console.log(`  receipt policy: ${created?.scripts.receipt?.policyId ?? "?"}`);
  console.log(`  frontend: NEXT_PUBLIC_TENANT=${newTenant}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case "init":
      await init(args);
      break;
    case "status":
      status(args);
      break;
    case "onboard": {
      const tenant = args[0];
      if (!tenant) throw new Error("Usage: onboard <tenant> [--dry-run]");
      await onboard({ tenant, dryRun: args.includes("--dry-run") });
      break;
    }
    case "deposit":
      await depositCmd(args);
      break;
    case "pay":
      await payCmd(args);
      break;
    case "lock":
      await lockCmd(args);
      break;
    case "claim":
      await claimCmd(args);
      break;
    case "cancel":
      await cancelCmd(args);
      break;
    case "update-allowlist":
      await updateAllowlistCmd(args);
      break;
    case "update-cap":
      await updateCapCmd(args);
      break;
    case "config-propose":
      await proposeConfigCmd(args);
      break;
    case "config-apply":
      await applyConfigCmd(args);
      break;
    case "reonboard":
      await reonboardCmd(args);
      break;
    case "keys": {
      const networkId = 0;
      const keys = [0, 1, 2].map(() => ({ mnemonic: generateMnemonic(256) }));
      for (const [index, key] of keys.entries()) {
        const wallet = new MeshWallet({
          networkId,
          key: { type: "mnemonic", words: key.mnemonic.split(/\s+/) },
        });
        const address = await wallet.getChangeAddress();
        console.log(`key ${index + 1}`);
        console.log(`  mnemonic: ${key.mnemonic}`);
        console.log(`  hash: ${resolvePaymentKeyHash(address)}`);
        console.log(`  address: ${address}`);
      }
      console.log("\nStore the mnemonics in off-chain/.env.local (gitignored).");
      break;
    }
    default:
      console.log(
        [
          "Fiscus CLI",
          "  init <tenant> [--network preprod] [--cap-ada 50] [--interval-min 5]",
          "               [--members h1,h2,h3] [--threshold 2] [--allowlist a1,a2]",
          "               [--admin hash] [--auditor hash] [--auditor-address addr]",
          "  status <tenant>",
          "  onboard <tenant> [--dry-run]",
          "  deposit <tenant> <ada>",
          "  pay <tenant> <address> <ada> [--category payroll] [--signer mnemonic]...",
          "  lock <tenant> <ada> [--beneficiary hash|addr] [--start ms] [--end ms] [--recovery ms]",
          "               [--category payroll] [--signer mnemonic]...   (funds from the treasury)",
          "  claim <tenant> <txhash#ix> [--category payroll] [--valid-from ms]",
          "  cancel <tenant> <txhash#ix> [--valid-from ms]",
          "  update-allowlist <tenant> <addr1,addr2,...> [--signer mnemonic]...",
          "  update-cap <tenant> <ada> <interval-min> [--signer mnemonic]...",
          "  config-propose <tenant> --members h1,h2,... [--threshold 2] [--signer mnemonic]...",
          "  config-apply <tenant> --members h1,h2,... [--threshold 2] [--signer mnemonic]...",
          "  reonboard <tenant> [--as new-tenant] [--network preprod] [--force]",
          "  keys",
        ].join("\n"),
      );
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
