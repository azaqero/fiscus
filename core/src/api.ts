// Shared, browser-safe API for the CLI and the frontend.
//
// This is the single place where "what Fiscus reads" and "what transaction
// parts Fiscus builds" live. The CLI (Node, MeshWallet) and the frontend
// (browser, CIP-30 BrowserWallet) both call these functions; only the signing
// and submission adapter differs. Keeping it here, instead of duplicating it in
// `frontend/lib/chain.ts` and `operations.ts`, is why a behaviour fix lands in
// one place.
//
// Browser-safe: no filesystem, no secrets. It only decodes chain data and
// assembles Mesh parts.

import {
  AppWallet,
  deserializeDatum,
  type Asset,
  type UTxO,
} from "@meshsdk/core";
import type { VestingDatum } from "@contracts-library/meshjs";

import type { Deployment } from "./types.js";
import { receiptParts } from "./receipt.js";
import {
  decodeWalletDatum,
  lovelaceOf,
  toMeshData,
  withInlineDatum,
} from "./spendState.js";
import {
  depositParts,
  receiptParamsFor,
  settingsAddressFor,
  walletAddressFor,
  walletScriptHashFor,
} from "./treasury.js";
import {
  claimStreamParts,
  decodeVestingDatum,
  remainingLovelace,
  vestedLovelace,
  vestingAddressFor,
} from "./vesting.js";

/** Minimal provider shape shared by Blockfrost, Yaci and Mesh providers. */
export interface AddressUtxoProvider {
  fetchAddressUTxOs(address: string): Promise<UTxO[]>;
}

/**
 * The subset of a Mesh `TransactionInfo` the cache needs to periodize events
 * (slot + block time) and to derive the real treasury outflow of a spend (the
 * tx inputs/outputs). Structural on purpose: `BlockfrostProvider` and
 * `YaciProvider` both satisfy it.
 */
export interface TxInfoLike {
  slot?: string | number | null;
  /** POSIX time; providers differ on seconds vs milliseconds, callers normalize. */
  blockTime?: number | null;
  inputs?: Array<{ output: { address: string } }>;
  outputs?: Array<{
    output: { address: string; amount: Array<{ unit: string; quantity: string }> };
  }>;
}

/**
 * An address provider that can also read a transaction. `fetchTxInfo` is
 * optional so a read-only cache stays usable with a UTxO-only provider (then
 * events are not enriched).
 */
export interface TxInfoProvider extends AddressUtxoProvider {
  fetchTxInfo?(hash: string): Promise<TxInfoLike>;
}

export interface VestingStream {
  utxo: UTxO;
  datum: VestingDatum;
  vested: bigint;
  claimable: bigint;
  remaining: bigint;
}

export interface ReceiptView {
  txHash: string;
  outputIndex: number;
  lovelace: bigint;
  category: string | null;
}

export interface PeriodUsage {
  spent: bigint;
  cap: bigint;
  /** POSIX ms when the current period ends (the cap resets then). */
  resetAt: number;
}

const unitOf = (policyId: string, tokenName: string) => policyId + tokenName;

function hexToText(hex: string): string {
  try {
    const bytes = new Uint8Array(hex.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
    return new TextDecoder().decode(bytes);
  } catch {
    return hex;
  }
}

export function formatAda(lovelace: bigint | number | string): string {
  const value = BigInt(lovelace);
  const whole = value / 1_000_000n;
  const frac = (value % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${whole}.${frac} ADA`;
}

/**
 * Derive a per-invoice payment address from a billing mnemonic (CIP-1852,
 * account 0, the given key index). Receive-only: the platform derives the
 * address to watch and never signs with it.
 */
export async function deriveBillingAddress(
  words: string[],
  networkId: 0 | 1,
  index: number,
): Promise<string> {
  const wallet = new AppWallet({ networkId, key: { type: "mnemonic", words } });
  await wallet.init();
  return wallet.getPaymentAddress(0, index);
}

// ------------------------------- reads ---------------------------------------

/** The treasury wallet UTxO (holding the treasury NFT), datum attached. */
export async function fetchTreasuryUtxo(
  provider: AddressUtxoProvider,
  deployment: Deployment,
): Promise<UTxO | null> {
  const wallet = deployment.scripts.wallet;
  if (!wallet) return null;
  const unit = unitOf(walletScriptHashFor(deployment), wallet.tokenName);
  const utxos = await provider.fetchAddressUTxOs(walletAddressFor(deployment));
  const match = utxos.find((u) =>
    u.output.amount.some((a) => a.unit === unit && a.quantity !== "0"),
  );
  return match ? withInlineDatum(match) : null;
}

/**
 * The live settings UTxO: find it by address and settings token. The deployment
 * seed is not a reliable locator — onboarding updates spend it and leave the
 * record pointing at a stale output.
 */
export async function fetchSettingsUtxo(
  provider: AddressUtxoProvider,
  deployment: Deployment,
): Promise<UTxO | null> {
  const settings = deployment.scripts.settings;
  if (!settings) return null;
  const unit = unitOf(settings.policyId, settings.tokenName);
  const utxos = await provider.fetchAddressUTxOs(settingsAddressFor(deployment));
  return (
    utxos.find((utxo) =>
      utxo.output.amount.some((asset) => asset.unit === unit && asset.quantity !== "0"),
    ) ?? null
  );
}

export async function fetchTreasuryBalance(
  provider: AddressUtxoProvider,
  address: string,
): Promise<Asset[]> {
  const utxos = await provider.fetchAddressUTxOs(address);
  const total: Record<string, bigint> = {};
  for (const u of utxos)
    for (const a of u.output.amount)
      total[a.unit] = (total[a.unit] ?? 0n) + BigInt(a.quantity);
  return Object.entries(total).map(([unit, qty]) => ({
    unit,
    quantity: qty.toString(),
  }));
}

/**
 * Streams at the shared vesting address. With `keyHash`, only streams whose
 * beneficiary is that key are returned; without it, every stream is returned
 * (the vesting script is unparameterised, so callers must scope by tenant).
 */
export async function fetchVestingStreams(
  provider: AddressUtxoProvider,
  deployment: Deployment,
  keyHash?: string,
): Promise<VestingStream[]> {
  const networkId = deployment.network === "mainnet" ? 1 : 0;
  const address = vestingAddressFor(networkId);
  const utxos = await provider.fetchAddressUTxOs(address);
  const now = Date.now();
  const streams: VestingStream[] = [];
  for (const u of utxos) {
    const raw = u.output.plutusData;
    if (!raw) continue;
    let datum: VestingDatum;
    try {
      datum = decodeVestingDatum(deserializeDatum(raw));
    } catch {
      continue;
    }
    const beneficiary = datum.beneficiary as unknown as { kind: string; hash: string };
    if (keyHash && (beneficiary.kind !== "key" || beneficiary.hash !== keyHash)) continue;
    const vested = vestedLovelace(datum, now);
    const remaining = remainingLovelace(datum, now);
    const total = lovelaceOf(u);
    const claimable = total > remaining ? total - remaining : 0n;
    streams.push({ utxo: u, datum, vested, claimable, remaining });
  }
  return streams;
}

/** Receipt outputs sitting at the auditor address (forced by the policy). */
export async function fetchAuditorReceipts(
  provider: AddressUtxoProvider,
  deployment: Deployment,
): Promise<ReceiptView[]> {
  const receipt = deployment.scripts.receipt;
  const auditor = deployment.parameters.auditorAddress;
  if (!receipt || !auditor) return [];
  const utxos = await provider.fetchAddressUTxOs(auditor);
  const views: ReceiptView[] = [];
  for (const u of utxos) {
    const hasReceipt = u.output.amount.some(
      (a) => a.unit.startsWith(receipt.policyId) && a.quantity !== "0",
    );
    if (!hasReceipt) continue;
    let category: string | null = null;
    const raw = u.output.plutusData;
    if (raw) {
      try {
        const data = deserializeDatum(raw) as {
          constructor?: number;
          fields?: Array<{ bytes?: string }>;
        };
        const first = data.fields?.[0];
        if (first && typeof first.bytes === "string") {
          category = hexToText(first.bytes);
        }
      } catch {
        // receipt without a decodable inline datum; still list the tx
      }
    }
    views.push({
      txHash: u.input.txHash,
      outputIndex: u.input.outputIndex,
      lovelace: lovelaceOf(u),
      category,
    });
  }
  return views;
}

/**
 * Read the period-cap spender state from the treasury datum: how much lovelace
 * has left the treasury in the current period, against the configured cap.
 */
export function readPeriodUsage(
  utxo: UTxO,
  deployment: Deployment,
  now: number,
): PeriodUsage {
  const interval = deployment.parameters.intervalMs;
  const cap = BigInt(deployment.parameters.capLovelace);
  const end = (Math.floor(now / interval) + 1) * interval;
  const scriptHash = deployment.scripts.spenders?.periodLimit.scriptHash;
  const raw = utxo.output.plutusData;
  let spent = 0n;
  if (raw && scriptHash) {
    try {
      const data = deserializeDatum(raw) as {
        fields?: Array<{
          map?: Array<{
            k?: { bytes?: string };
            v?: { fields?: Array<{ int?: unknown }> };
          }>;
        }>;
      };
      const spenders = data.fields?.[0]?.map;
      const entry = spenders?.find((e) => e.k?.bytes === scriptHash);
      const fields = entry?.v?.fields;
      if (fields && fields.length === 2) {
        const period = Number(fields[0]?.int ?? 0);
        const acc = BigInt((fields[1]?.int as string | number | bigint | undefined) ?? 0);
        spent = period === end ? acc : 0n;
      }
    } catch {
      spent = 0n;
    }
  }
  return { spent, cap, resetAt: end };
}

// ------------------------------- actions -------------------------------------

/** Build the deposit transaction parts for a treasury deposit. */
export function buildDepositParts(
  deployment: Deployment,
  walletUtxo: UTxO,
  amountLovelace: bigint,
) {
  const raw = walletUtxo.output.plutusData;
  if (!raw) throw new Error("The treasury UTxO has no inline datum");
  const decoded = decodeWalletDatum(deserializeDatum(raw));
  return depositParts({
    deployment: deployment as never,
    walletUtxo,
    deposit: [{ unit: "lovelace", quantity: amountLovelace.toString() }],
    datum: {
      spenders: decoded.spenders.map((s) => ({
        scriptHash: s.scriptHash,
        data: toMeshData(s.data) as never,
      })),
      depositors: decoded.depositors.map((s) => ({
        scriptHash: s.scriptHash,
        data: toMeshData(s.data) as never,
      })),
    },
  });
}

/**
 * Accounting category for a claim receipt. Per the spec, salary streams are
 * ADA (payroll) and grant streams are a native asset (grant). Fall back to the
 * deployment's first allowed category if the derived one is not configured.
 */
export function claimCategory(deployment: Deployment, datum: VestingDatum): string {
  const hasAda = datum.vesting.some((v) => v.policyId === "" && v.assetName === "");
  const preferred = hasAda ? "payroll" : "grant";
  const allowed = deployment.parameters.categories;
  if (allowed.includes(preferred)) return preferred;
  return allowed[0] ?? preferred;
}

export interface BuildClaimOptions {
  /** Override the derived category. */
  category?: string;
  /** POSIX ms lower validity bound; defaults to five seconds ago. */
  validFrom?: number;
}

/**
 * Build the claim transaction parts for a vesting stream, including the
 * disbursement receipt. ADR-0002/0007: a claim does not count toward the
 * treasury cap (the money already left at funding) but MUST mint a receipt.
 */
export function buildClaimParts(
  deployment: Deployment,
  stream: Pick<VestingStream, "utxo" | "datum">,
  options: BuildClaimOptions = {},
) {
  const claim = claimStreamParts({
    vestingUtxo: stream.utxo,
    datum: stream.datum,
    validFrom: options.validFrom ?? Date.now() - 5_000,
  });
  const receipt = receiptParts({
    params: receiptParamsFor(deployment as never),
    category: options.category ?? claimCategory(deployment, stream.datum),
    auditorAddress: deployment.parameters.auditorAddress,
  });
  return [...claim, ...receipt];
}


