// Disbursement receipt: our own on-chain validator, wired for Mesh.
//
// Every watched outflow (treasury payout, stream funding, vesting claim or
// cancel) mints one receipt token and forces it into an output paid to the
// auditor, with an inline datum naming an allowed category. See
// spec/receipt.md.
//
// Browser-safe: the blueprint is bundled, no filesystem access.

import {
  applyParamsToScript,
  mConStr0,
  mConStr1,
  mint,
  output,
  resolveScriptHash,
  stringToHex,
  type Data,
  type PartEntry,
  type PlutusScript,
} from "@meshsdk/core";
import { bundledBlueprint } from "./blueprint.generated.js";
import { findValidator } from "./blueprint.js";

/** The receipt policy's compile-time parameters, in blueprint order. */
export interface ReceiptParams {
  /** Payment script hash of the treasury smart wallet. */
  treasuryScriptHash: string;
  /**
   * Payment script hash of the vesting contract. The library's vesting script
   * is unparameterised, so this is one fixed hash for every stream.
   */
  vestingScriptHash: string;
  /** Payment key hash that receives every receipt. */
  auditorKeyHash: string;
  /** Accounting labels the receipt may declare. */
  categories: string[];
}

/** Minting policy for disbursement receipts, ready for Mesh. */
export function receiptScript(params: ReceiptParams): PlutusScript {
  const validator = findValidator(
    bundledBlueprint,
    "receipt.disbursement_receipt.mint",
  );
  // Credential: `Script(hash)` is constructor index 1.
  // These params are encoded for `applyParamsToScript`'s default "Mesh" mode,
  // where a list is a plain JS array (not Mesh's JSON `{ list }` helper) and a
  // byte string is a plain hex string.
  const sources = [
    mConStr1([params.treasuryScriptHash]),
    mConStr1([params.vestingScriptHash]),
  ];
  const categories = params.categories.map((c) => stringToHex(c));
  const code = applyParamsToScript(validator.compiledCode, [
    sources,
    params.auditorKeyHash,
    categories,
  ] as unknown as Data[]);
  return { version: "V3", code };
}

/** The policy id (script hash) of the receipt policy. */
export function receiptPolicyId(params: ReceiptParams): string {
  return resolveScriptHash(receiptScript(params).code, "V3");
}

/** Inline datum the receipt output must carry: `ReceiptDatum { category }`. */
export function receiptDatum(category: string): Data {
  return mConStr0([stringToHex(category)]);
}

export interface ReceiptPartsOptions {
  params: ReceiptParams;
  /** One of `params.categories`. */
  category: string;
  /** Bech32 address of the auditor that receives the receipt. */
  auditorAddress: string;
  /** Asset name of the receipt token (text). Defaults to `receipt-<category>`. */
  assetName?: string;
  /** Lovelace held by the receipt output; defaults to 2 ADA. */
  minLovelace?: bigint;
}

/**
 * Mesh parts that mint one receipt and deliver it to the auditor. Compose them
 * with the source transaction's parts (a treasury spend or a vesting claim) into
 * one `TxBuilder.build([...parts], { payer })` call, so the receipt and the
 * outflow are validated in the same transaction.
 */
export function receiptParts(options: ReceiptPartsOptions): PartEntry[] {
  const { params, category, auditorAddress } = options;
  if (!params.categories.includes(category)) {
    throw new Error(
      `Category "${category}" is not configured (allowed: ${params.categories.join(", ")})`,
    );
  }
  const script = receiptScript(params);
  const policyId = resolveScriptHash(script.code, "V3");
  const assetNameHex = stringToHex(options.assetName ?? `receipt-${category}`);
  const minLovelace = options.minLovelace ?? 2_000_000n;

  return [
    mint.plutus({
      script: { code: script.code, version: "V3" },
      redeemer: { data: mConStr0([]) },
      assets: { [assetNameHex]: 1n },
    }),
    output({
      address: auditorAddress,
      value: [
        { unit: "lovelace", quantity: minLovelace.toString() },
        { unit: policyId + assetNameHex, quantity: "1" },
      ],
      datum: { type: "inline", data: receiptDatum(category) },
    }),
  ];
}
