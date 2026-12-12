// Treasury and vesting operations used by the CLI and the demo: deposit, pay
// (with the receipt in the same transaction), lock a stream, claim it.
//
// Node-only: submits transactions with the wallet from .env.local.

import {
  deserializeDatum,
  resolvePaymentKeyHash,
  type Asset,
  type MeshWallet,
  type PlutusScript,
  type TxBuilder,
  type UTxO,
} from "@meshsdk/core";
import { saveDeployment, type Deployment } from "./deployment.js";
import type { OnboardContext } from "./onboard.js";
import {
  applyWalletConfigParts,
  proposeWalletConfigParts,
  settingsAddressFor,
  spendParts,
  spenderScriptsFor,
  walletAddressFor,
  walletCloseParts,
  walletScriptFor,
  walletScriptHashFor,
  walletUpdatePermissionsParts,
} from "./treasury.js";
import {
  decodeWalletDatum,
  nextSpendDatum,
  lovelaceOf,
  toMeshData,
  withInlineDatum,
} from "./spendState.js";
import { cancelStreamParts, vestingAddressFor } from "./vesting.js";
import {
  assertLockValue,
  assertValidBundle,
  spendingPeriodStateToData,
  vestingDatumToData,
  withdrawalScriptAddress,
  type VestingDatum,
  type WalletConfig,
} from "@contracts-library/meshjs";
import { receiptParts } from "./receipt.js";
import { receiptParamsFor } from "./treasury.js";
import { buildClaimParts, buildDepositParts, fetchSettingsUtxo } from "./api.js";

function unitOf(policyId: string, assetName: string): string {
  return policyId + assetName;
}

async function findUtxoWith(
  ctx: OnboardContext,
  address: string,
  unit: string,
): Promise<UTxO> {
  const utxos = await ctx.provider.fetchAddressUTxOs(address);
  const match = utxos.find((u) =>
    u.output.amount.some((a) => a.unit === unit && a.quantity !== "0"),
  );
  if (!match) {
    throw new Error(`No UTxO holding ${unit} at ${address}`);
  }
  return match;
}

export async function settingsUtxo(ctx: OnboardContext): Promise<UTxO> {
  const settings = ctx.deployment.scripts.settings;
  if (!settings) throw new Error("Deployment has no settings");
  const utxo = await fetchSettingsUtxo(ctx.provider, ctx.deployment);
  if (!utxo) throw new Error("settings UTxO not found");
  return utxo;
}

export async function walletUtxo(ctx: OnboardContext): Promise<UTxO> {
  const wallet = ctx.deployment.scripts.wallet;
  if (!wallet) throw new Error("Deployment has no wallet");
  return withInlineDatum(
    await findUtxoWith(
      ctx,
      walletAddressFor(ctx.deployment),
      unitOf(walletScriptHashFor(ctx.deployment), wallet.tokenName),
    ),
  );
}

async function submitBuilt(built: {
  submit(): Promise<unknown>;
}): Promise<void> {
  try {
    await built.submit();
  } catch (error) {
    if (process.env.FISCUS_TRACE_ANY) {
      const { inspect } = await import("node:util");
      console.error(inspect(error, { depth: 12, colors: false }));
    }
    throw error;
  }
}

async function submit(
  ctx: OnboardContext,
  parts: Parameters<TxBuilder["build"]>[0],
  signers: MeshWallet[],
  waitAt?: string,
): Promise<string> {
  const built = await ctx.builder.build(parts, { payer: ctx.wallet });
  await built.sign({ signers });
  await submitBuilt(built);
  const { waitForTx } = await import("./node.js");
  await waitForTx(ctx.provider, built.txHash, waitAt);
  return built.txHash;
}

/** Deposit lovelace into the treasury (spenders preserved). */
export async function deposit(
  ctx: OnboardContext,
  lovelace: bigint,
): Promise<string> {
  const utxo = await walletUtxo(ctx);
  // Shared with the frontend: same deposit builder, one implementation.
  const parts = buildDepositParts(ctx.deployment, utxo, lovelace);
  return submit(ctx, parts, [ctx.wallet], walletAddressFor(ctx.deployment));
}

function decodeDatum(utxo: UTxO) {
  const raw = utxo.output.plutusData;
  if (!raw) throw new Error("The wallet UTxO has no inline datum");
  return { raw, data: deserializeDatum(raw) };
}

/** The treasury UTxO's current datum, as the raw decoded Data. */
function currentWalletDatum(utxo: UTxO): unknown {
  return decodeDatum(utxo).data;
}

export interface PayOptions {
  payoutAddress: string;
  lovelace: bigint;
  category: string;
  signers: MeshWallet[];
}

/**
 * Pay from the treasury with the receipt in the same transaction. The fee is
 * part of the net outflow, so it is iterated: build, read the real fee, rebuild
 * with the change reduced by it, until it stabilises.
 */
export async function pay(
  ctx: OnboardContext,
  options: PayOptions,
): Promise<string> {
  const deployment = ctx.deployment;
  const utxo = await walletUtxo(ctx);
  const settings = await settingsUtxo(ctx);
  const scripts = spenderScriptsFor(deployment);
  const inputLovelace = lovelaceOf(utxo);
  const now = Date.now();
  const interval = deployment.parameters.intervalMs;
  // The per-period cap requires both validity bounds inside one period bucket,
  // AND the transaction must be valid at submission time (the node rejects it
  // with OutsideValidityIntervalUTxO otherwise). So anchor the window to the
  // bucket that contains `now`: a slightly-past lower bound, the bucket's end
  // as the upper bound.
  const bucketStart = Math.floor(now / interval) * interval;
  const bucketEnd = bucketStart + interval;
  const validFrom = Math.max(bucketStart, now - 15_000);
  const validUntil = bucketEnd - 1;

  const signerHashes = await Promise.all(
    options.signers.map(async (wallet) =>
      resolvePaymentKeyHash(await wallet.getChangeAddress()),
    ),
  );

  let fee = 300_000n;
  let txHash = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const changeLovelace = inputLovelace - options.lovelace - fee;
    if (changeLovelace <= 0n) throw new Error("Not enough lovelace for payout + fee");
    const changeAmount = changeAssets(utxo, options.lovelace + fee);
    const datum = nextSpendDatum({
      currentDatum: currentWalletDatum(utxo),
      periodLimitScriptHash: scripts.periodLimitHash,
      spendLovelace: options.lovelace + fee,
      validFrom,
      intervalMs: interval,
    });
    const parts = spendParts({
      deployment,
      walletUtxo: utxo,
      settingsUtxo: settings,
      datum,
      payoutAddress: options.payoutAddress,
      payoutAmount: [{ unit: "lovelace", quantity: options.lovelace.toString() }],
      changeAmount,
      signers: signerHashes,
      validFrom,
      validUntil,
      category: options.category,
    });
    const built = await ctx.builder.build(parts, { payer: ctx.wallet });
    txHash = built.txHash;
    const realFee = BigInt(built.fee as unknown as string | number | bigint);
    if (realFee === fee) {
      await built.sign({ signers: options.signers });
      await submitBuilt(built);
      const { waitForTx } = await import("./node.js");
      await waitForTx(ctx.provider, built.txHash, options.payoutAddress);
      return built.txHash;
    }
    fee = realFee;
  }
  throw new Error(`Fee did not stabilise (last tx ${txHash})`);
}

/** The wallet continuation value: the input minus the ADA paid out. */
function changeAssets(utxo: UTxO, adaOut: bigint): Asset[] {
  const result: Asset[] = [];
  const inputLovelace = lovelaceOf(utxo);
  result.push({ unit: "lovelace", quantity: (inputLovelace - adaOut).toString() });
  for (const asset of utxo.output.amount) {
    if (asset.unit === "lovelace") continue;
    result.push({ unit: asset.unit, quantity: asset.quantity });
  }
  return result;
}

/** The assets a stream bundle needs in its lock output (ADA floored to min-utxo). */
function streamAssets(datum: VestingDatum, minLovelace = 2_000_000n): Asset[] {
  const assets: Asset[] = datum.vesting.map((asset) => ({
    unit: asset.policyId === "" ? "lovelace" : asset.policyId + asset.assetName,
    quantity: asset.total.toString(),
  }));
  const ada = assets.find((asset) => asset.unit === "lovelace");
  if (!ada) assets.push({ unit: "lovelace", quantity: minLovelace.toString() });
  else if (BigInt(ada.quantity) < minLovelace) ada.quantity = minLovelace.toString();
  return assets;
}

/** The treasury continuation value after paying `outflow` (bundle + fee). */
function changeAfter(utxo: UTxO, outflow: Asset[]): Asset[] {
  const balance = new Map<string, bigint>();
  for (const asset of utxo.output.amount) {
    balance.set(asset.unit, BigInt(asset.quantity));
  }
  for (const asset of outflow) {
    const next = (balance.get(asset.unit) ?? 0n) - BigInt(asset.quantity);
    if (next < 0n) throw new Error(`Not enough ${asset.unit} in the treasury to fund the stream`);
    balance.set(asset.unit, next);
  }
  return [...balance.entries()]
    .filter(([, quantity]) => quantity > 0n)
    .map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));
}

export interface FundStreamOptions {
  datum: VestingDatum;
  /** Receipt category: `payroll` for an ADA salary, `grant` for a native grant. */
  category: string;
  /** Treasury member wallets signing the spend (M-of-N floor). */
  signers: MeshWallet[];
}

/**
 * Fund a vesting stream **from the treasury**: one treasury `Spend` whose
 * payout output is the vesting script with the stream's inline datum, plus the
 * disbursement receipt and the period-cap advance. Unlike the old
 * wallet-funded lock, this is a real treasury outflow, so it counts toward the
 * cap and mints a receipt (ADR-0007).
 *
 * The treasury's recipient allowlist must include the vesting address;
 * otherwise the allowlist spender rejects the spend.
 */
export async function fundStreamFromTreasury(
  ctx: OnboardContext,
  options: FundStreamOptions,
): Promise<string> {
  const deployment = ctx.deployment;
  const networkId = deploymentNetworkId(deployment);
  const vestingAddress = vestingAddressFor(networkId);
  if (!deployment.parameters.allowlist.includes(vestingAddress)) {
    throw new Error(
      `The vesting address ${vestingAddress} is not in the treasury allowlist. ` +
        `Onboard the tenant with it in \`parameters.allowlist\` to fund streams from the treasury.`,
    );
  }

  assertValidBundle(options.datum.vesting);
  const payout = streamAssets(options.datum);
  assertLockValue(options.datum, payout, { minLovelace: 2_000_000n });
  const payoutLovelace = BigInt(payout.find((asset) => asset.unit === "lovelace")!.quantity);

  const utxo = await walletUtxo(ctx);
  const settings = await settingsUtxo(ctx);
  const scripts = spenderScriptsFor(deployment);
  const now = Date.now();
  const interval = deployment.parameters.intervalMs;
  const bucketStart = Math.floor(now / interval) * interval;
  const bucketEnd = bucketStart + interval;
  const validFrom = Math.max(bucketStart, now - 15_000);
  const validUntil = bucketEnd - 1;
  const signerHashes = await Promise.all(
    options.signers.map(async (wallet) => resolvePaymentKeyHash(await wallet.getChangeAddress())),
  );

  let fee = 300_000n;
  let txHash = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const outflow: Asset[] = [
      ...payout.map((asset) => ({ ...asset })),
      { unit: "lovelace", quantity: fee.toString() },
    ];
    const changeAmount = changeAfter(utxo, outflow);
    const datum = nextSpendDatum({
      currentDatum: currentWalletDatum(utxo),
      periodLimitScriptHash: scripts.periodLimitHash,
      spendLovelace: payoutLovelace + fee,
      validFrom,
      intervalMs: interval,
    });
    const parts = spendParts({
      deployment,
      walletUtxo: utxo,
      settingsUtxo: settings,
      datum,
      payoutAddress: vestingAddress,
      payoutAmount: payout,
      payoutDatum: vestingDatumToData(options.datum),
      changeAmount,
      signers: signerHashes,
      validFrom,
      validUntil,
      category: options.category,
    });
    const built = await ctx.builder.build(parts, { payer: ctx.wallet });
    txHash = built.txHash;
    const realFee = BigInt(built.fee as unknown as string | number | bigint);
    if (realFee === fee) {
      await built.sign({ signers: options.signers });
      await submitBuilt(built);
      const { waitForTx } = await import("./node.js");
      await waitForTx(ctx.provider, built.txHash, vestingAddress);
      return built.txHash;
    }
    fee = realFee;
  }
  throw new Error(`Fee did not stabilise (last tx ${txHash})`);
}

/** Decode the treasury datum into the library's `WalletDatum` shape. */
function walletDatumData(decoded: ReturnType<typeof decodeWalletDatum>) {
  return {
    spenders: decoded.spenders.map((entry) => ({
      scriptHash: entry.scriptHash,
      data: toMeshData(entry.data) as never,
    })),
    depositors: decoded.depositors.map((entry) => ({
      scriptHash: entry.scriptHash,
      data: toMeshData(entry.data) as never,
    })),
  };
}

async function requireAdmin(signers: MeshWallet[], admin: string): Promise<void> {
  const hashes = await Promise.all(
    signers.map(async (wallet) => resolvePaymentKeyHash(await wallet.getChangeAddress())),
  );
  if (!hashes.includes(admin)) {
    throw new Error(
      "The admin credential must sign this update; pass the admin wallet in `signers`.",
    );
  }
}

export interface UpdateTreasuryOptions {
  /** New recipient allowlist (bech32). Omit to keep the current one. */
  allowlist?: string[];
  /** New per-period lovelace cap. Omit to keep the current one. */
  capLovelace?: number;
  /** New period interval in ms. Omit to keep the current one. */
  intervalMs?: number;
  /** Admin wallet(s); the admin key must be among them. */
  signers: MeshWallet[];
}

/**
 * Update the treasury's delegated spenders **in place** with the wallet's
 * `UpdatePermissions` redeemer: the recipient allowlist and/or the period cap.
 * Registers the new spender scripts, unregisters the old ones, writes the new
 * wallet datum and saves the deployment record. Admin-only.
 */
export async function updateTreasury(
  ctx: OnboardContext,
  options: UpdateTreasuryOptions,
): Promise<string> {
  const deployment = ctx.deployment;
  if (!deployment.scripts.spenders) {
    throw new Error("The deployment has no spender scripts; onboard the treasury first.");
  }
  if (!options.allowlist && options.capLovelace === undefined && options.intervalMs === undefined) {
    throw new Error("Nothing to update: pass an allowlist, a cap or an interval.");
  }
  await requireAdmin(options.signers, deployment.parameters.admin);

  const currentScripts = spenderScriptsFor(deployment);
  const nextParameters = {
    ...deployment.parameters,
    ...(options.allowlist ? { allowlist: options.allowlist } : {}),
    ...(options.capLovelace !== undefined ? { capLovelace: options.capLovelace } : {}),
    ...(options.intervalMs !== undefined ? { intervalMs: options.intervalMs } : {}),
  };
  const nextDeployment: Deployment = { ...deployment, parameters: nextParameters };
  const nextScripts = spenderScriptsFor(nextDeployment);

  const utxo = await walletUtxo(ctx);
  const current = walletDatumData(decodeWalletDatum(decodeDatum(utxo).data));
  const capChanged = options.capLovelace !== undefined || options.intervalMs !== undefined;

  const register: PlutusScript[] = [];
  const deregister: PlutusScript[] = [];
  let foundPeriod = false;
  let foundAllow = false;

  // Replace entries in place so the datum keeps its on-chain order.
  const spenders = current.spenders.map((entry) => {
    if (entry.scriptHash === currentScripts.periodLimitHash) {
      foundPeriod = true;
      if (!capChanged) return entry;
      register.push(nextScripts.periodLimit);
      deregister.push(currentScripts.periodLimit);
      return {
        scriptHash: nextScripts.periodLimitHash,
        data: spendingPeriodStateToData({ period: 0, accSpend: 0 }) as never,
      };
    }
    if (entry.scriptHash === currentScripts.allowlistHash) {
      foundAllow = true;
      if (!options.allowlist) return entry;
      register.push(nextScripts.allowlist);
      deregister.push(currentScripts.allowlist);
      return { scriptHash: nextScripts.allowlistHash, data: 0 as never };
    }
    return entry;
  });
  if (capChanged && !foundPeriod) {
    throw new Error("Period-limit spender not found in the treasury datum");
  }
  if (options.allowlist && !foundAllow) {
    throw new Error("Allowlist spender not found in the treasury datum");
  }

  const parts = walletUpdatePermissionsParts({
    script: walletScriptFor(deployment),
    walletUtxo: utxo,
    newDatum: { spenders, depositors: current.depositors } as never,
    admin: { kind: "key", hash: deployment.parameters.admin } as never,
    registerScripts: register.length > 0 ? register : undefined,
    deregisterScripts: deregister.length > 0 ? deregister : undefined,
  });
  const txHash = await submit(ctx, parts, options.signers, walletAddressFor(deployment));

  const networkId = deploymentNetworkId(deployment);
  Object.assign(deployment, {
    parameters: nextParameters,
    scripts: {
      ...deployment.scripts,
      spenders: {
        periodLimit: capChanged
          ? {
              scriptHash: nextScripts.periodLimitHash,
              address: withdrawalScriptAddress(nextScripts.periodLimit, networkId),
            }
          : deployment.scripts.spenders.periodLimit,
        allowlist: options.allowlist
          ? {
              scriptHash: nextScripts.allowlistHash,
              address: withdrawalScriptAddress(nextScripts.allowlist, networkId),
            }
          : deployment.scripts.spenders.allowlist,
      },
    },
  } satisfies Partial<Deployment>);
  saveDeployment(deployment);
  return txHash;
}

export interface CloseTreasuryOptions {
  /** Must include the admin wallet; the on-chain Close requires the admin credential. */
  signers: MeshWallet[];
}

/**
 * Close the treasury: spend the wallet UTxO with `Close`, burn the NFT and send
 * the balance to the admin. Admin-only on chain; irreversible. The payer must be
 * the admin wallet because the change (the treasury balance) returns there.
 */
export async function closeTreasury(
  ctx: OnboardContext,
  options: CloseTreasuryOptions,
): Promise<string> {
  const deployment = ctx.deployment;
  const wallet = deployment.scripts.wallet;
  if (!wallet) throw new Error("The deployment has no treasury instance to close.");
  await requireAdmin(options.signers, deployment.parameters.admin);

  const payerHash = resolvePaymentKeyHash(await ctx.wallet.getChangeAddress());
  if (payerHash !== deployment.parameters.admin) {
    throw new Error("Close must be paid by the admin wallet (the balance returns to it).");
  }

  const address = walletAddressFor(deployment);
  const utxos = await ctx.provider.fetchAddressUTxOs(address);
  if (utxos.length === 0) throw new Error("No treasury UTxO found (already closed?).");

  // Some indexers (Yaci Store) report both a datum hash and an inline datum on
  // the same UTxO, and the reported hash does not always match the inline
  // bytes. The inline datum is authoritative for a script spend: drop the stale
  // hash so Mesh recomputes it instead of refusing the input.
  const found = utxos[0]!;
  const walletUtxo = found.output.plutusData
    ? { ...found, output: { ...found.output, dataHash: undefined } }
    : found;

  // Close deregisters any delegated withdrawal scripts the wallet minted, or
  // the certificate set is incomplete and the spend fails in the validator.
  const spenders = spenderScriptsFor(deployment);
  const parts = walletCloseParts({
    script: walletScriptFor(deployment),
    walletTokenName: wallet.tokenName,
    walletUtxo,
    deregisterScripts: [spenders.periodLimit, spenders.allowlist],
    admin: { kind: "key", hash: deployment.parameters.admin } as never,
  });
  return submit(ctx, parts, options.signers);
}

export interface WalletConfigOptions {
  members: string[];
  threshold: number;
  /** Admin wallet(s); the admin key must be among them. */
  signers: MeshWallet[];
  /** POSIX ms lower validity bound; defaults to five seconds ago. */
  validFrom?: number;
  /** Propose validity window in ms (default 30 s; `next_apply` is its end). */
  ttlMs?: number;
}

function nextConfig(options: WalletConfigOptions): WalletConfig {
  if (options.threshold < 1 || options.threshold > options.members.length) {
    throw new Error(`Invalid threshold ${options.threshold} for ${options.members.length} members`);
  }
  return { members: options.members, threshold: options.threshold };
}

/** Propose a new M-of-N `WalletConfig` through the Settings (admin-only). */
export async function proposeWalletConfig(
  ctx: OnboardContext,
  options: WalletConfigOptions,
): Promise<string> {
  await requireAdmin(options.signers, ctx.deployment.parameters.admin);
  const settings = await settingsUtxo(ctx);
  const parts = proposeWalletConfigParts(
    ctx.deployment,
    settings,
    nextConfig(options),
    options.validFrom ?? Date.now() - 5_000,
    options.ttlMs,
  );
  return submit(ctx, parts, options.signers, settingsAddressFor(ctx.deployment));
}

/** Apply the proposed `WalletConfig` after the delay (admin-only). */
export async function applyWalletConfig(
  ctx: OnboardContext,
  options: WalletConfigOptions,
): Promise<string> {
  await requireAdmin(options.signers, ctx.deployment.parameters.admin);
  const settings = await settingsUtxo(ctx);
  const config = nextConfig(options);
  const parts = applyWalletConfigParts(
    ctx.deployment,
    settings,
    config,
    options.validFrom ?? Date.now() - 5_000,
  );
  const txHash = await submit(ctx, parts, options.signers, settingsAddressFor(ctx.deployment));
  ctx.deployment.parameters.members = config.members;
  ctx.deployment.parameters.threshold = config.threshold;
  saveDeployment(ctx.deployment);
  return txHash;
}

function deploymentNetworkId(deployment: Deployment): 0 | 1 {
  return deployment.network === "mainnet" ? 1 : 0;
}

/** Claim a stream (beneficiary = payer), with the receipt in the same tx. */
export async function claimStream(
  ctx: OnboardContext,
  vestingUtxo: UTxO,
  datum: VestingDatum,
  category: string,
  validFrom: number,
): Promise<string> {
  // Shared with the frontend: claim + receipt are composed in one place.
  const parts = buildClaimParts(
    ctx.deployment,
    { utxo: vestingUtxo, datum },
    { category, validFrom },
  );
  return submit(ctx, parts, [ctx.wallet]);
}

/** Cancel a stream after recoveryTime (mints a `recovery` receipt). */
export async function cancelStream(
  ctx: OnboardContext,
  vestingUtxo: UTxO,
  datum: VestingDatum,
  validFrom: number,
  category = "recovery",
): Promise<string> {
  const cancel = cancelStreamParts({ vestingUtxo, datum, validFrom });
  const receipt = receiptParts({
    params: receiptParamsFor(ctx.deployment),
    category,
    auditorAddress: ctx.deployment.parameters.auditorAddress,
  });
  return submit(ctx, [...cancel, ...receipt], [ctx.wallet]);
}
