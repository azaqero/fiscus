// Treasury: a contracts-library smart wallet (one-shot NFT) with an M-of-N
// floor from typed Settings and two delegated spender scripts — a per-period
// ADA cap and a recipient allowlist. See spec/treasury.md and ADR-0004.
//
// Browser-safe: no filesystem access. Node-only wiring (wallet/provider) stays
// in node.ts.

import {
  applyParamsToScript,
  deserializeDatum,
  guard,
  mConStr0,
  output,
  resolveScriptHash,
  type Asset,
  type PartEntry,
  type PlutusScript,
  type UTxO,
} from "@meshsdk/core";
import {
  applyParts,
  fullRecipientAllowListScript,
  launchParts,
  lovelaceSpendingPeriodLimitScript,
  paramsToData,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  settingsScriptAddress,
  settingsScript,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  walletCloseParts,
  walletConfigToData,
  walletDatumToData,
  walletDepositParts,
  walletMintParts,
  walletParamsToData,
  walletSpendParts,
  vestingScript,
  walletUpdatePermissionsParts,
  withdrawalScriptAddress,
  type SettingsDatum,
  type SettingsParams,
  type WalletConfig,
  type WalletDatum,
  type WalletParams,
} from "@contracts-library/meshjs";
import { receiptParts, type ReceiptParams } from "./receipt.js";
import { toMeshData } from "./spendState.js";
import type { Deployment } from "./types.js";

/** Credential shape shared by the library's types (`key` / `script`). */
export interface CredentialLike {
  kind: "key" | "script";
  hash: string;
}

export function networkIdOf(deployment: Deployment): 0 | 1 {
  return deployment.network === "mainnet" ? 1 : 0;
}

export { SETTINGS_TOKEN_NAME };

// ----------------------------- scripts ---------------------------------------

export function settingsScriptFor(deployment: Deployment): PlutusScript {
  const settings = deployment.scripts.settings;
  if (!settings) throw new Error("Deployment has no settings instance yet");
  const params: SettingsParams = {
    seedUtxo: {
      txHash: settings.seed.txHash,
      outputIndex: settings.seed.outputIndex,
    },
    proposeAuth: { kind: "key", hash: deployment.parameters.admin as never },
    applyAuth: { kind: "key", hash: deployment.parameters.admin as never },
    applyDelay: deployment.parameters.applyDelayMs,
    settingsTokenName: settings.tokenName,
  };
  if (settingsCodeOverride) {
    return {
      code: applyParamsToScript(settingsCodeOverride, paramsToData(params), "Mesh"),
      version: "V3",
    };
  }
  // The reference `settings` validator (permissive `validate_datum`). The
  // typed fork (`settings_typed`) only accepts `Constr(0, [_])`, but a smart
  // wallet's `WalletConfig` is `Constr(0, [members, threshold])` — two fields
  // — so the typed fork rejects it (the mint fails with `datum_ok ? False`).
  // The library's smart-wallet guide pairs the wallet with the reference
  // settings validator for exactly this reason.
  return settingsScript(params);
}

export function settingsAddressFor(deployment: Deployment): string {
  return settingsScriptAddress(settingsScriptFor(deployment), networkIdOf(deployment));
}

export function walletParamsFor(deployment: Deployment): WalletParams {
  const wallet = deployment.scripts.wallet;
  const settings = deployment.scripts.settings;
  if (!wallet) throw new Error("Deployment has no wallet seed yet");
  if (!settings) throw new Error("Deployment has no settings instance yet");
  return {
    seedUtxo: { txHash: wallet.seed.txHash, outputIndex: wallet.seed.outputIndex },
    settingsPolicy: settings.policyId,
    settingsTokenName: settings.tokenName,
    walletTokenName: wallet.tokenName,
    admin: { kind: "key", hash: deployment.parameters.admin },
  };
}

/**
 * Optional override of the raw (unparameterized) smart-wallet validator code.
 *
 * The contracts-library blueprint ships compiled with traces disabled, so a
 * failing `Mint[0]` tells you nothing. Pointing this at a copy rebuilt with
 * `aiken build -t verbose` makes the node surface the failing `expect`/trace
 * message. Debug-only: it changes the policy id, so use it on a throwaway
 * devnet, never against a recorded deployment.
 */
let walletCodeOverride: string | undefined;
let settingsCodeOverride: string | undefined;

/** Enable (or clear) the traced smart-wallet validator override. */
export function setWalletCodeOverride(code: string | undefined): void {
  walletCodeOverride = code;
}

/** Enable (or clear) the traced typed-settings validator override. */
export function setSettingsCodeOverride(code: string | undefined): void {
  settingsCodeOverride = code;
}

export function walletScriptFor(deployment: Deployment): PlutusScript {
  const params = walletParamsFor(deployment);
  if (walletCodeOverride) {
    return {
      code: applyParamsToScript(walletCodeOverride, walletParamsToData(params), "Mesh"),
      version: "V3",
    };
  }
  return smartWalletScript(params);
}

export function walletScriptHashFor(deployment: Deployment): string {
  return resolveScriptHash(walletScriptFor(deployment).code, "V3");
}

export function walletAddressFor(deployment: Deployment): string {
  return smartWalletScriptAddress(walletScriptFor(deployment), networkIdOf(deployment));
}

export interface SpenderScripts {
  periodLimit: PlutusScript;
  allowlist: PlutusScript;
  periodLimitHash: string;
  allowlistHash: string;
}

/** The two delegated spender scripts, bound to the wallet credential. */
export function spenderScriptsFor(deployment: Deployment): SpenderScripts {
  const wallet: CredentialLike = {
    kind: "script",
    hash: walletScriptHashFor(deployment),
  };
  const common = {
    wallet: wallet as never,
    walletTokenName: deployment.scripts.wallet!.tokenName,
  };
  const periodLimit = lovelaceSpendingPeriodLimitScript({
    ...common,
    interval: deployment.parameters.intervalMs,
    maxSpend: deployment.parameters.capLovelace,
  });
  const allowlist = fullRecipientAllowListScript({
    ...common,
    allowed: deployment.parameters.allowlist,
  });
  return {
    periodLimit,
    allowlist,
    periodLimitHash: resolveScriptHash(periodLimit.code, "V3"),
    allowlistHash: resolveScriptHash(allowlist.code, "V3"),
  };
}

/** Initial wallet datum: both spenders with their starting data. */
export function initialWalletDatum(deployment: Deployment): WalletDatum {
  const spenders = spenderScriptsFor(deployment);
  return {
    spenders: [
      {
        scriptHash: spenders.periodLimitHash,
        data: spendingPeriodStateToData({ period: 0, accSpend: 0 }),
      },
      {
        scriptHash: spenders.allowlistHash,
        // Stateless delegated scripts use the canonical marker `0` (integer),
        // not unit: see `stateless_data_valid` in the library.
        data: 0 as never,
      },
    ],
    depositors: [],
  };
}

export function walletConfig(deployment: Deployment): WalletConfig {
  return {
    members: deployment.parameters.members,
    threshold: deployment.parameters.threshold,
  };
}

// ----------------------------- mint/params -----------------------------------

/** Compile-time parameters of the receipt policy for this deployment. */
/** The delegated spender scripts with their on-chain addresses. */
export function spenderDeploymentScripts(deployment: Deployment): {
  periodLimit: { scriptHash: string; address: string };
  allowlist: { scriptHash: string; address: string };
} {
  const scripts = spenderScriptsFor(deployment);
  const networkId = networkIdOf(deployment);
  return {
    periodLimit: {
      scriptHash: scripts.periodLimitHash,
      address: withdrawalScriptAddress(scripts.periodLimit, networkId),
    },
    allowlist: {
      scriptHash: scripts.allowlistHash,
      address: withdrawalScriptAddress(scripts.allowlist, networkId),
    },
  };
}

/** Policy id of the Settings instance (seed + admin parameters). */
export function settingsPolicyIdFor(deployment: Deployment): string {
  return resolveScriptHash(settingsScriptFor(deployment).code, "V3");
}

export function receiptParamsFor(deployment: Deployment): ReceiptParams {
  return {
    treasuryScriptHash: walletScriptHashFor(deployment),
    vestingScriptHash: resolveScriptHash(vestingScript().code, "V3"),
    auditorKeyHash: deployment.parameters.auditor,
    categories: deployment.parameters.categories,
  };
}

// ----------------------------- deploy ----------------------------------------

/** Settings launch: typed Settings holding the wallet's `WalletConfig`. */
export function settingsLaunchParts(deployment: Deployment, seedUtxo: UTxO): PartEntry[] {
  const script = settingsScriptFor(deployment);
  const datum: SettingsDatum = {
    current: walletConfigToData(walletConfig(deployment)),
    next: null,
    nextApply: null,
  };
  return launchParts({
    script,
    seedUtxo,
    datum,
    applyAuth: { kind: "key", hash: deployment.parameters.admin } as never,
    networkId: networkIdOf(deployment),
    minUtxoLovelace: 2_000_000n,
  });
}

/** Mint the wallet NFT and create the treasury UTxO with its initial datum. */
export function walletMintPartsFor(deployment: Deployment, seedUtxo: UTxO): PartEntry[] {
  const scripts = spenderScriptsFor(deployment);
  return walletMintParts({
    script: walletScriptFor(deployment),
    walletTokenName: deployment.scripts.wallet!.tokenName,
    seedUtxo,
    datum: initialWalletDatum(deployment),
    admin: { kind: "key", hash: deployment.parameters.admin } as never,
    registerScripts: [scripts.periodLimit, scripts.allowlist],
    networkId: networkIdOf(deployment),
  });
}

/**
 * Decode the on-chain Settings datum: `Constr 0 [current, Option<next>,
 * Option<next_apply>]`. `next`/`nextApply` are `null` when there is no pending
 * proposal.
 */
export function settingsDatumOf(utxo: UTxO): SettingsDatum {
  const raw = utxo.output.plutusData;
  if (!raw) throw new Error("The settings UTxO has no inline datum");
  const data = deserializeDatum(raw) as {
    fields?: Array<{ constructor?: number; fields?: Array<Record<string, unknown>> }>;
  };
  const [current, next, nextApply] = data.fields ?? [];
  const unwrap = (option: { constructor?: number | string; fields?: Array<Record<string, unknown>> } | undefined) =>
    Number(option?.constructor) === 0 ? (option?.fields?.[0] ?? null) : null;
  const nextValue = unwrap(next);
  const nextApplyValue = unwrap(nextApply);
  return {
    // The library's encoders expect Mesh Data (bigint ints, `alternative`),
    // not the raw indexer shape (string ints, `constructor`).
    current: toMeshData(current) as never,
    next: nextValue ? (toMeshData(nextValue) as never) : null,
    nextApply:
      nextApplyValue?.int !== undefined ? Number(nextApplyValue.int) : null,
  };
}

/** Change the M-of-N floor through the typed Settings (propose then apply). */
export function proposeWalletConfigParts(
  deployment: Deployment,
  settingsUtxo: UTxO,
  next: WalletConfig,
  from: number,
  ttlMs?: number,
): PartEntry[] {
  return proposeParts({
    script: settingsScriptFor(deployment),
    settingsUtxo,
    datum: settingsDatumOf(settingsUtxo),
    newValue: walletConfigToData(next),
    applyDelay: deployment.parameters.applyDelayMs,
    validFrom: from,
    ttlMs,
    proposeAuth: { kind: "key", hash: deployment.parameters.admin } as never,
  });
}

export function applyWalletConfigParts(
  deployment: Deployment,
  settingsUtxo: UTxO,
  newConfig: WalletConfig,
  from: number,
): PartEntry[] {
  const datum = settingsDatumOf(settingsUtxo);
  if (datum.next === null || datum.nextApply === null) {
    throw new Error("No pending Settings proposal to apply");
  }
  // The applied value is whatever the proposal stored; the caller's config is
  // only used to update the local record by the operation that calls this.
  void newConfig;
  return applyParts({
    script: settingsScriptFor(deployment),
    settingsUtxo,
    datum,
    validFrom: from,
    applyAuth: { kind: "key", hash: deployment.parameters.admin } as never,
  });
}

// ----------------------------- operations ------------------------------------

export interface DepositOptions {
  deployment: Deployment;
  walletUtxo: UTxO;
  deposit: Asset[];
  /** Continuation datum; for deposits the spenders map is unchanged. */
  datum: WalletDatum;
}

export function depositParts(options: DepositOptions): PartEntry[] {
  const { deployment, walletUtxo, deposit, datum } = options;
  return walletDepositParts({
    script: walletScriptFor(deployment),
    walletUtxo,
    datum,
    deposit,
    depositorScripts: [],
  });
}

export interface SpendOptions {
  deployment: Deployment;
  walletUtxo: UTxO;
  /** Reference input holding the typed Settings (`WalletConfig`). */
  settingsUtxo: UTxO;
  /** Continuation datum with the advanced period state. */
  datum: WalletDatum;
  payoutAddress: string;
  payoutAmount: Asset[];
  changeAmount: Asset[];
  /** Member payment key hashes satisfying the floor. */
  signers: string[];
  /** POSIX ms bounds; both must fall inside one cap period. */
  validFrom: number;
  validUntil: number;
  /** Receipt category; when set, the same transaction mints the receipt. */
  category?: string;
  /**
   * Optional inline datum for the payout output. Used to fund a vesting
   * stream: the payout then lands on the vesting script with its
   * `VestingDatum` instead of a plain address.
   */
  payoutDatum?: unknown;
}

/**
 * A treasury payout: the M-of-N floor, both spender scripts, the continuation,
 * and — when a category is given — the disbursement receipt, all in one
 * transaction. The caller supplies the continuation datum (the advanced period
 * state); computing it is the CLI's job, because it needs the wallet UTxO's
 * current datum and the net outflow.
 */
export function spendParts(options: SpendOptions): PartEntry[] {
  const { deployment, category } = options;
  const scripts = spenderScriptsFor(deployment);
  // `walletSpendParts` builds a plain payout output. When a payout datum is
  // requested (funding a vesting stream), replace that output in place with an
  // inline-datum output at the same address and value.
  const parts = walletSpendParts({
    script: walletScriptFor(deployment),
    walletUtxo: options.walletUtxo,
    settingsUtxo: options.settingsUtxo,
    datum: options.datum,
    payoutAddress: options.payoutAddress,
    payoutAmount: options.payoutAmount,
    changeAmount: options.changeAmount,
    signers: options.signers,
    spenderScripts: [scripts.periodLimit, scripts.allowlist],
    validFrom: options.validFrom,
    validUntil: options.validUntil,
  });

  if (options.payoutDatum !== undefined) {
    const index = parts.findIndex((part) => {
      const entry = part as { kind?: string; output?: { address?: string } };
      return entry.kind === "output" && entry.output?.address === options.payoutAddress;
    });
    if (index === -1) {
      throw new Error("wallet spend parts have no payout output to attach the datum to");
    }
    parts[index] = output({
      address: options.payoutAddress,
      value: options.payoutAmount,
      datum: { type: "inline", data: options.payoutDatum as never },
    });
  }

  if (!category) return parts;

  if (!deployment.scripts.receipt) {
    throw new Error("Deployment has no receipt policy yet");
  }
  const receipt = receiptParts({
    params: {
      treasuryScriptHash: walletScriptHashFor(deployment),
      vestingScriptHash: resolveScriptHash(vestingScript().code, "V3"),
      auditorKeyHash: deployment.parameters.auditor,
      categories: deployment.parameters.categories,
    },
    category,
    auditorAddress: deployment.parameters.auditorAddress,
  });
  return [...parts, ...receipt];
}

export { walletUpdatePermissionsParts, walletCloseParts };
export { settingsAddressFor as settingsAddress, walletAddressFor as walletAddress };

/**
 * Onboarding mint parts for the treasury NFT: the wallet mint plus the admin's
 * required signature. Used by the two-phase provisioning flow, where the Owner
 * (the admin) signs the prepared transaction.
 */
export function walletMintPartsForOnboarding(
  deployment: Deployment,
  seedUtxo: UTxO,
): PartEntry[] {
  return [
    ...walletMintPartsFor(deployment, seedUtxo),
    guard.pubKey({ keyHash: deployment.parameters.admin }),
  ];
}
