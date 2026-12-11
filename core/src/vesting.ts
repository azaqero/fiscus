// Vesting streams: salary (linear ADA) and grants with a cliff, on the
// contracts-library linear vesting validator. The cliff is modelled by setting
// `startTime` to the cliff end (ADR-0003). See spec/vesting.md.
//
// Browser-safe: no filesystem access.

import { resolveScriptHash, type Asset, type PartEntry, type UTxO } from "@meshsdk/core";
import {
  cancelParts,
  claimParts,
  lockParts,
  requiredRemainder,
  vestedQuantity,
  vestingScript,
  vestingScriptAddress,
  type VestedAsset,
  type VestingDatum,
} from "@contracts-library/meshjs";

export interface VestingCredential {
  kind: "key" | "script";
  hash: string;
}

export interface StreamTerms {
  beneficiary: VestingCredential;
  locker: VestingCredential;
  /** Total lovelace vested over the schedule. */
  totalLovelace: bigint;
  /** POSIX ms: nothing vests before it (the cliff end, when there is a cliff). */
  startTime: number;
  /** POSIX ms: everything is vested at it. */
  endTime: number;
  /** POSIX ms: after it the locker may recover the remainder (> endTime). */
  recoveryTime: number;
}

/** The single, unparameterised vesting script (shared by every stream). */
export function vestingScriptFor() {
  return vestingScript();
}

export function vestingScriptHashFor(): string {
  return resolveScriptHash(vestingScript().code, "V3");
}

export function vestingAddressFor(networkId: 0 | 1): string {
  return vestingScriptAddress(networkId);
}

/** ADA is the bundle entry with empty policy id and asset name. */
export function adaStreamDatum(terms: StreamTerms): VestingDatum {
  const asset: VestedAsset = {
    policyId: "",
    assetName: "",
    total: terms.totalLovelace,
  };
  return {
    beneficiary: terms.beneficiary as never,
    locker: terms.locker as never,
    vesting: [asset],
    startTime: terms.startTime,
    endTime: terms.endTime,
    recoveryTime: terms.recoveryTime,
  };
}

/**
 * Salary stream: linear ADA from `start` to `end`. Recovery defaults to one
 * period after the end (the locker can reclaim what nobody claimed).
 */
export function salaryDatum(options: {
  beneficiary: VestingCredential;
  locker: VestingCredential;
  monthlyLovelace: bigint;
  months: number;
  startTime: number;
  recoveryGraceMs?: number;
}): VestingDatum {
  const endTime = options.startTime + options.months * 30 * 24 * 60 * 60 * 1000;
  return adaStreamDatum({
    beneficiary: options.beneficiary,
    locker: options.locker,
    totalLovelace: options.monthlyLovelace * BigInt(options.months),
    startTime: options.startTime,
    endTime,
    recoveryTime: endTime + (options.recoveryGraceMs ?? 30 * 24 * 60 * 60 * 1000),
  });
}

/**
 * Grant with a cliff: nothing vests during the cliff, then linear over
 * `durationMs`. Implemented as `startTime = cliffEnd` (ADR-0003).
 */
export function cliffGrantDatum(options: {
  beneficiary: VestingCredential;
  locker: VestingCredential;
  totalLovelace: bigint;
  cliffEnd: number;
  durationMs: number;
  recoveryGraceMs?: number;
}): VestingDatum {
  const endTime = options.cliffEnd + options.durationMs;
  return adaStreamDatum({
    beneficiary: options.beneficiary,
    locker: options.locker,
    totalLovelace: options.totalLovelace,
    startTime: options.cliffEnd,
    endTime,
    recoveryTime: endTime + (options.recoveryGraceMs ?? 30 * 24 * 60 * 60 * 1000),
  });
}

/** Lock a stream: send the bundle to the vesting script with an inline datum. */
export function lockStreamParts(options: {
  datum: VestingDatum;
  networkId: 0 | 1;
  minUtxoLovelace?: bigint;
  lockAssets?: Asset[];
}): PartEntry[] {
  return lockParts({
    datum: options.datum,
    networkId: options.networkId,
    minUtxoLovelace: options.minUtxoLovelace,
    lockAssets: options.lockAssets,
  });
}

export interface ClaimOptions {
  vestingUtxo: UTxO;
  datum: VestingDatum;
  /** POSIX ms: the "now" the vested amount is computed at (finite lower bound). */
  validFrom: number;
  minUtxoLovelace?: bigint;
}

/** Claim the vested portion; the remainder stays locked. */
export function claimStreamParts(options: ClaimOptions): PartEntry[] {
  return claimParts({
    vestingUtxo: options.vestingUtxo,
    datum: options.datum,
    validFrom: options.validFrom,
    minUtxoLovelace: options.minUtxoLovelace,
  });
}

export interface CancelOptions {
  vestingUtxo: UTxO;
  datum: VestingDatum;
  /** POSIX ms: must be at or after `recoveryTime`. */
  validFrom: number;
}

/** Recover the remainder after the recovery time. */
export function cancelStreamParts(options: CancelOptions): PartEntry[] {
  return cancelParts({
    vestingUtxo: options.vestingUtxo,
    datum: options.datum,
    validFrom: options.validFrom,
  });
}

/** How much of the ADA stream has vested by `now` (floored). */
export function vestedLovelace(datum: VestingDatum, now: number): bigint {
  const ada = datum.vesting.find((v) => v.policyId === "" && v.assetName === "");
  if (!ada) return 0n;
  return vestedQuantity(ada.total, datum.startTime, datum.endTime, now);
}

/** What must remain locked at `now` (the claim's continuing output). */
export function remainingLovelace(datum: VestingDatum, now: number): bigint {
  return requiredRemainder(datum, now).reduce(
    (sum, asset) => (asset.policyId === "" ? sum + asset.total : sum),
    0n,
  );
}

// ----------------------------- decoding --------------------------------------

/** Mesh's JSON form of Plutus Data (as returned by `deserializeDatum`). */
type RawData =
  | { constructor: bigint | number; fields: RawData[] }
  | { list: RawData[] }
  | { bytes: string }
  | { int: bigint | number };

function fieldsOf(data: unknown, expected: number): RawData[] {
  const value = data as { constructor?: bigint | number; fields?: RawData[] };
  if (!value || typeof value !== "object" || value.fields === undefined) {
    throw new Error("Expected a constructor-shaped vesting datum");
  }
  if (Number(value.constructor) !== expected) {
    throw new Error(`Expected constructor ${expected}, found ${value.constructor}`);
  }
  return value.fields;
}

function rawInt(data: unknown): number {
  const value = data as RawData;
  if (!("int" in value)) throw new Error("Expected an integer field");
  return Number(value.int);
}

function rawBytes(data: unknown): string {
  const value = data as RawData;
  if (!("bytes" in value)) throw new Error("Expected a bytes field");
  return value.bytes;
}

function decodeCredential(data: unknown): VestingCredential {
  const value = data as { constructor?: bigint | number; fields?: RawData[] };
  if (!value || typeof value !== "object" || value.fields === undefined) {
    throw new Error("Expected a credential constructor");
  }
  const tag = Number(value.constructor);
  const hash = rawBytes(value.fields[0]);
  if (tag === 0) return { kind: "key", hash };
  if (tag === 1) return { kind: "script", hash };
  throw new Error(`Unknown credential constructor ${tag}`);
}

function decodeVestedAsset(data: unknown): VestedAsset {
  const [policyId, assetName, total] = fieldsOf(data, 0);
  return {
    policyId: rawBytes(policyId),
    assetName: rawBytes(assetName),
    total: BigInt(rawInt(total)),
  };
}

/**
 * Decode a `VestingDatum` from a UTxO's inline datum (Mesh JSON form), so the
 * CLI can claim/cancel a stream by its out-ref without re-entering its terms.
 */
export function decodeVestingDatum(raw: unknown): VestingDatum {
  const [beneficiary, locker, vesting, startTime, endTime, recoveryTime] =
    fieldsOf(raw, 0);
  if (!Array.isArray((vesting as RawData & { list?: unknown[] }).list)) {
    throw new Error("Expected a list of vested assets");
  }
  return {
    beneficiary: decodeCredential(beneficiary) as never,
    locker: decodeCredential(locker) as never,
    vesting: (vesting as { list: RawData[] }).list.map(decodeVestedAsset),
    startTime: rawInt(startTime),
    endTime: rawInt(endTime),
    recoveryTime: rawInt(recoveryTime),
  };
}
