// Compute the treasury spend continuation datum off-chain.
//
// The period-cap spender keeps its state inside the wallet datum
// (`SpendingPeriodState { period, accSpend }`). The on-chain script validates
// the transition, so the builder must write the exact next state:
//
//   period_end(now) = (floor(now / interval) + 1) * interval
//   acc' = acc + spend   if period' == current period
//          spend         otherwise   (a later period rolls over)
//
// This module decodes the wallet UTxO's datum, advances the cap entry and keeps
// every other entry (the allowlist) untouched. Browser-safe.

import { spendingPeriodStateToData, type WalletDatum } from "@contracts-library/meshjs";

/** Mesh's JSON form of Plutus Data (as returned by `deserializeDatum`). */
type RawData =
  | { constructor: bigint | number; fields: RawData[] }
  | { map: { k: RawData; v: RawData }[] }
  | { list: RawData[] }
  | { bytes: string }
  | { int: bigint | number };

function asConstructor(data: unknown, expected: number): RawData[] {
  if (!data || typeof data !== "object" || !("constructor" in data)) {
    throw new Error("Expected a constructor-shaped datum");
  }
  const value = data as { constructor: bigint | number; fields: RawData[] };
  if (Number(value.constructor) !== expected) {
    throw new Error(
      `Expected constructor ${expected}, found ${value.constructor}`,
    );
  }
  return value.fields;
}

function asInt(data: unknown): bigint {
  const value = data as RawData;
  if (!("int" in value)) throw new Error("Expected an integer field");
  return BigInt(value.int);
}

function asBytes(data: unknown): string {
  const value = data as RawData;
  if (!("bytes" in value)) throw new Error("Expected a bytes field");
  return value.bytes;
}

/**
 * Convert Mesh's JSON form of Plutus Data (as returned by `deserializeDatum`:
 * `{ constructor }`, `{ int }`, `{ bytes }`, `{ list }`, `{ map }`) into Mesh's
 * builder form (`{ alternative, fields }`, plain numbers/bigints, arrays, JS
 * `Map`), which the TxBuilder parts API can encode. Without this, passing a
 * decoded entry back into `walletDatumToData` fails with
 * `invalid Plutus data: Cannot convert undefined to a BigInt`.
 */
export function toMeshData(data: unknown): unknown {
  if (data === null || typeof data !== "object") return data;
  const value = data as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(value, key);
  if (has("constructor") && Array.isArray(value.fields)) {
    return {
      alternative: Number(value.constructor),
      fields: (value.fields as unknown[]).map(toMeshData),
    };
  }
  if (has("int")) return BigInt(value.int as bigint | number | string);
  if (has("bytes")) return value.bytes;
  if (has("list")) return (value.list as unknown[]).map(toMeshData);
  if (has("map")) {
    return new Map(
      (value.map as { k: unknown; v: unknown }[]).map((pair) => [
        toMeshData(pair.k),
        toMeshData(pair.v),
      ]),
    );
  }
  return data;
}

export interface DelegatedEntry {
  scriptHash: string;
  data: unknown;
}

export interface DecodedWalletDatum {
  spenders: DelegatedEntry[];
  depositors: DelegatedEntry[];
}

function decodePairs(data: unknown): DelegatedEntry[] {
  const value = data as RawData;
  if (!("map" in value)) throw new Error("Expected a map for the wallet datum");
  return value.map.map((entry) => ({
    scriptHash: asBytes(entry.k),
    data: entry.v,
  }));
}

/** Decode a `WalletDatum` (as returned by `deserializeDatum`) into its maps. */
export function decodeWalletDatum(data: unknown): DecodedWalletDatum {
  const fields = asConstructor(data, 0);
  if (fields.length !== 2) {
    throw new Error("WalletDatum must have exactly two fields");
  }
  return { spenders: decodePairs(fields[0]), depositors: decodePairs(fields[1]) };
}

/** The end of the `[start, end)` cap period that contains `time`. */
export function periodEnd(time: number, intervalMs: number): number {
  if (intervalMs <= 0) throw new Error("intervalMs must be positive");
  return (Math.floor(time / intervalMs) + 1) * intervalMs;
}

export interface NextSpendStateOptions {
  currentDatum: unknown;
  /** Script hash of the period-cap spender (identifies its entry). */
  periodLimitScriptHash: string;
  /** Net lovelace leaving the treasury in this spend. */
  spendLovelace: bigint;
  /** POSIX ms lower validity bound of the spend. */
  validFrom: number;
  intervalMs: number;
}

/**
 * The continuation datum for a treasury spend: the period-cap entry advances,
 * every other spender/depositor entry is preserved verbatim.
 */
export function nextSpendDatum(options: NextSpendStateOptions): WalletDatum {
  const { currentDatum, periodLimitScriptHash, spendLovelace, validFrom, intervalMs } =
    options;
  const decoded = decodeWalletDatum(currentDatum);
  const period = periodEnd(validFrom, intervalMs);

  let found = false;
  const spenders = decoded.spenders.map((entry) => {
    if (entry.scriptHash !== periodLimitScriptHash) return entry;
    found = true;
    const fields = asConstructor(entry.data, 0);
    if (fields.length !== 2) {
      throw new Error("SpendingPeriodState must have two fields");
    }
    const currentPeriod = asInt(fields[0]);
    const currentSpend = asInt(fields[1]);
    const samePeriod = currentPeriod === BigInt(period);
    const accSpend = samePeriod ? currentSpend + spendLovelace : spendLovelace;
    return {
      scriptHash: entry.scriptHash,
      data: spendingPeriodStateToData({
        period,
        accSpend: Number(accSpend),
      }),
    };
  });

  if (!found) {
    throw new Error(
      "The wallet datum has no entry for the period-cap spender; wrong script hash?",
    );
  }

  return {
    spenders: spenders.map((entry) => ({
      scriptHash: entry.scriptHash,
      data: (typeof entry.data === "object" && entry.data !== null &&
        "alternative" in (entry.data as object)
        ? entry.data
        : toMeshData(entry.data)) as never,
    })),
    depositors: decoded.depositors.map((entry) => ({
      scriptHash: entry.scriptHash,
      data: toMeshData(entry.data) as never,
    })),
  };
}

/** Lovelace held by a Mesh UTxO. */
export function lovelaceOf(utxo: {
  output: { amount: { unit: string; quantity: string }[] };
}): bigint {
  const lovelace = utxo.output.amount.find((asset) => asset.unit === "lovelace");
  return BigInt(lovelace?.quantity ?? "0");
}

/**
 * Drop the redundant `dataHash` when the UTxO carries an inline datum.
 *
 * The Yaci/Blockfrost provider can report a `dataHash` that does not match the
 * `plutusData` it returns for the same output; Mesh then refuses to spend the
 * UTxO ("its dataHash is not the hash of its plutusData"). The inline datum is
 * authoritative — the ledger recomputes its hash — so removing the stale hash
 * makes Mesh derive it from `plutusData`. Harmless when the two already agree.
 */
export function withInlineDatum<T extends {
  output: { plutusData?: unknown; dataHash?: unknown };
}>(utxo: T): T {
  if (!utxo.output.plutusData || utxo.output.dataHash === undefined) return utxo;
  return { ...utxo, output: { ...utxo.output, dataHash: undefined } };
}
