// Real chain source for the reporting cache.
//
// Wires `ChainSource` (platform/src/cache.ts) to the browser-safe reads in
// `@fiscus/core`: a tenant's deployment record selects the treasury/auditor
// addresses, and a Mesh provider (Yaci devnet or Demeter Blockfrost) answers
// the address reads. Two on-chain artifacts become cache events:
//
//   - auditor receipts: every outflow mints one, so they are the audit trail;
//   - vesting streams: the funded amount that left the treasury, scoped to the
//     tenant by the funding tx (the vesting script is global/unparameterised).
//
// Reads only; nothing here signs or submits.

import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  claimCategory,
  createProvider,
  demeterUrl,
  fetchAuditorReceipts,
  fetchVestingStreams,
  lovelaceOf,
  vestingAddressFor,
  walletAddressFor,
  type ChainProvider,
  type Deployment,
  type ProviderConfig,
  type ReceiptView,
  type TxInfoLike,
  type TxInfoProvider,
  type VestingStream,
} from "@fiscus/core";
import { eq } from "drizzle-orm";

import type { ChainEvent, ChainSource } from "./cache.js";
import type { PlatformDb } from "./db/client.js";
import { tenants } from "./db/schema.js";

/** Typed failure so HTTP handlers can map to a status instead of a 500. */
export class ChainSourceError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 501 | 502 = 400,
  ) {
    super(message);
  }
}

const moduleDir = dirname(fileURLToPath(import.meta.url));
/** `platform/src` and `platform/dist` both resolve to the repo root (fiscus/). */
const repoRoot = resolve(moduleDir, "../..");

let envLoaded = false;

/**
 * Load the shared `.env` seam (`fiscus/.env`) plus platform-local overrides,
 * without overriding variables already in `process.env`. Same contract as the
 * off-chain component: a local devnet (INDEXER_URL) wins over Demeter.
 */
export function loadChainEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  for (const file of [
    join(repoRoot, ".env"),
    join(repoRoot, ".env.local"),
    join(moduleDir, "..", ".env.local"),
  ]) {
    if (!existsSync(file)) continue;
    try {
      process.loadEnvFile(file);
    } catch {
      // A malformed env file must not take the service down.
    }
  }
}

/**
 * Build the provider described by the environment. Returns null when neither a
 * devnet URL nor a Demeter key is configured (the cache then stays read-only).
 */
export function providerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ChainProvider | null {
  const indexerUrl = (env.INDEXER_URL ?? "").trim();
  let config: ProviderConfig;
  if (indexerUrl) {
    const adminUrl = (env.YACI_ADMIN_URL ?? "").trim();
    config = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else {
    const apiKey = (env.DEMETER_API_KEY ?? "").trim();
    if (!apiKey) return null;
    const network = (env.CARDANO_NETWORK ?? "preprod").trim();
    config = { kind: "blockfrost", url: demeterUrl(network, apiKey) };
  }
  return createProvider(config);
}

/** Directory holding per-tenant deployment records. */
export function deploymentsDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PLATFORM_DEPLOYMENTS_DIR ?? env.FISCUS_DEPLOYMENTS_DIR;
  return override ? resolve(override) : join(repoRoot, "deployments");
}

export function readDeployment(path: string): Deployment | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as Deployment;
  } catch {
    return null;
  }
}

/**
 * Resolve a tenant's deployment record: the DB `deployment_path` when set
 * (absolute, or relative to the repo root), else `<deployments>/<tenant>.json`.
 */
export async function deploymentForTenant(
  db: PlatformDb,
  tenantId: string,
): Promise<Deployment | null> {
  const [row] = await db
    .select({ name: tenants.name, deploymentPath: tenants.deploymentPath })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!row) return null;

  const candidates: string[] = [];
  if (row.deploymentPath) {
    candidates.push(
      isAbsolute(row.deploymentPath)
        ? row.deploymentPath
        : resolve(repoRoot, row.deploymentPath),
      join(deploymentsDir(), row.deploymentPath),
    );
  }
  candidates.push(join(deploymentsDir(), `${row.name}.json`));

  for (const path of candidates) {
    const deployment = readDeployment(path);
    if (deployment) return deployment;
  }
  return null;
}

// ----------------------------- event mapping ---------------------------------

/** POSIX ms from a provider `blockTime` that may be seconds or milliseconds. */
function blockTimeIso(blockTime: number | null | undefined): string | null {
  if (typeof blockTime !== "number" || !Number.isFinite(blockTime) || blockTime <= 0) {
    return null;
  }
  const ms = blockTime > 1e12 ? blockTime : blockTime * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function slotOf(info: TxInfoLike | null | undefined): number | null {
  if (!info || info.slot === undefined || info.slot === null) return null;
  const slot = Number(info.slot);
  return Number.isFinite(slot) ? slot : null;
}

function treasuryAddress(deployment: Deployment): string | null {
  if (!deployment.scripts.wallet) return null;
  try {
    return walletAddressFor(deployment);
  } catch {
    // Missing blueprint/params in a degraded environment: treat as unknown.
    return null;
  }
}

function outputHasReceipt(
  output: { amount: Array<{ unit: string; quantity: string }> },
  policyId: string | undefined,
): boolean {
  if (!policyId) return false;
  return output.amount.some((a) => a.unit.startsWith(policyId) && a.quantity !== "0");
}

/**
 * Real treasury outflow (lovelace) of a spend transaction. Returns `"0"` when
 * the tx spends no treasury UTxO (a claim/cancel — never counts, ADR-0007) and
 * `null` when it cannot be derived. Treasury change and receipt outputs are
 * excluded, so the result is the value that actually left the treasury.
 */
export function outflowLovelaceWith(
  treasury: string | null,
  receiptPolicy: string | undefined,
  info: TxInfoLike | null | undefined,
): string | null {
  if (!info || !treasury) return null;
  const hasTreasuryInput = (info.inputs ?? []).some(
    (input) => input.output.address === treasury,
  );
  if (!hasTreasuryInput) return "0";
  let total = 0n;
  for (const out of info.outputs ?? []) {
    if (out.output.address === treasury) continue;
    if (outputHasReceipt(out.output, receiptPolicy)) continue;
    const lovelace = out.output.amount.find((a) => a.unit === "lovelace");
    if (lovelace) total += BigInt(lovelace.quantity);
  }
  return total.toString();
}

export function outflowLovelace(
  info: TxInfoLike | null | undefined,
  deployment: Deployment,
): string | null {
  return outflowLovelaceWith(
    treasuryAddress(deployment),
    deployment.scripts.receipt?.policyId,
    info,
  );
}

/** One `receipt` event per auditor receipt (the outflow's audit trail). */
export function eventsFromReceipts(
  receipts: ReceiptView[],
  deployment: Deployment,
  txInfo?: Map<string, TxInfoLike | null>,
): ChainEvent[] {
  return receipts.map((receipt) => {
    const info = txInfo?.get(receipt.txHash) ?? null;
    return {
      txHash: receipt.txHash,
      outputIndex: receipt.outputIndex,
      kind: "receipt",
      address: deployment.parameters.auditorAddress ?? null,
      category: receipt.category,
      amount: receipt.lovelace.toString(),
      outflowAmount: outflowLovelace(info, deployment),
      assetUnit: "lovelace",
      slot: slotOf(info),
      blockTime: blockTimeIso(info?.blockTime),
    };
  });
}

/**
 * One `stream` event per funded stream. Streams are scoped by `fundingTxs`:
 * only streams whose tx also minted a receipt for this tenant (i.e. left this
 * tenant's treasury) are included, because the vesting address is global.
 */
export function eventsFromStreams(
  streams: VestingStream[],
  deployment: Deployment,
  fundingTxs: Set<string>,
  txInfo?: Map<string, TxInfoLike | null>,
): ChainEvent[] {
  const address = vestingAddressFor(deployment.network === "mainnet" ? 1 : 0);
  const events: ChainEvent[] = [];
  for (const stream of streams) {
    const { txHash, outputIndex } = stream.utxo.input;
    if (!fundingTxs.has(txHash)) continue;
    // The cache's identity is (tx, output), so a stream is one event even when
    // it bundles several assets: prefer the native asset (grants), else ADA.
    const native = stream.utxo.output.amount.find(
      (asset) => asset.unit !== "lovelace" && asset.quantity !== "0",
    );
    const amount = native ? native.quantity : lovelaceOf(stream.utxo).toString();
    const info = txInfo?.get(txHash) ?? null;
    events.push({
      txHash,
      outputIndex,
      kind: "stream",
      address,
      category: claimCategory(deployment, stream.datum),
      amount,
      // The funded stream amount is the value that left the treasury.
      outflowAmount: amount,
      assetUnit: native ? native.unit : "lovelace",
      slot: slotOf(info),
      blockTime: blockTimeIso(info?.blockTime),
    });
  }
  return events;
}

/** Read receipts and streams for a deployment and map them to cache events. */
export async function fetchChainEvents(
  provider: TxInfoProvider,
  deployment: Deployment,
): Promise<ChainEvent[]> {
  const [receipts, streams] = await Promise.all([
    fetchAuditorReceipts(provider, deployment),
    fetchVestingStreams(provider, deployment),
  ]);
  const fundingTxs = new Set(receipts.map((r) => r.txHash));
  // Only this tenant's streams matter; the vesting address is global.
  const ownedStreams = streams.filter((s) => fundingTxs.has(s.utxo.input.txHash));

  const txInfo = new Map<string, TxInfoLike | null>();
  if (provider.fetchTxInfo) {
    const hashes = new Set<string>([
      ...receipts.map((r) => r.txHash),
      ...ownedStreams.map((s) => s.utxo.input.txHash),
    ]);
    await Promise.all(
      [...hashes].map(async (hash) => {
        try {
          txInfo.set(hash, await provider.fetchTxInfo!(hash));
        } catch {
          // A missing tx must not take the whole refresh down; leave it null.
          txInfo.set(hash, null);
        }
      }),
    );
  }

  return [
    ...eventsFromReceipts(receipts, deployment, txInfo),
    ...eventsFromStreams(streams, deployment, fundingTxs, txInfo),
  ];
}

export interface CreateChainSourceOptions {
  db: PlatformDb;
  /** Injected provider (tests). Omit to resolve one from the environment. */
  provider?: TxInfoProvider | null;
  env?: NodeJS.ProcessEnv;
}

/**
 * A real `ChainSource` for the reports cache, or null when no chain provider
 * is configured. Deployment records are resolved per tenant on each read.
 */
export function createChainSource(
  options: CreateChainSourceOptions,
): ChainSource | null {
  let provider: TxInfoProvider | null;
  let env: NodeJS.ProcessEnv;
  if (options.provider !== undefined) {
    provider = options.provider;
    env = options.env ?? process.env;
  } else {
    env = options.env ?? process.env;
    if (options.env === undefined) loadChainEnv();
    provider = providerFromEnv(env);
  }
  if (!provider) return null;

  return {
    async fetchEvents(tenantId: string): Promise<ChainEvent[]> {
      const deployment = await deploymentForTenant(options.db, tenantId);
      if (!deployment) {
        throw new ChainSourceError("deployment_not_found", 404);
      }
      try {
        return await fetchChainEvents(provider, deployment);
      } catch (error) {
        if (error instanceof ChainSourceError) throw error;
        const reason = error instanceof Error ? error.message : "unknown error";
        throw new ChainSourceError(`chain_read_failed: ${reason}`, 502);
      }
    },
  };
}
