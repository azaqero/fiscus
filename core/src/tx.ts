// Transaction assembly for callers that only prepare or submit, never sign:
// the platform backend builds an unsigned transaction for the Owner's CIP-30
// wallet, then submits the signed bytes.

import { TxBuilder, type PartEntry } from "@meshsdk/core";

import type { ChainProvider } from "./provider.js";

export interface UnsignedTx {
  /** Unsigned transaction, CBOR hex, to hand to the signer. */
  tx: string;
  /** Hash of the transaction body. */
  txHash: string;
}

/** Build a transaction paid by `payer` (bech32 address); the builder reads its UTxOs. */
export async function buildUnsignedTx(
  parts: PartEntry[],
  options: {
    network: "preview" | "preprod" | "mainnet";
    provider: ChainProvider;
    payer: string;
  },
): Promise<UnsignedTx> {
  const builder = new TxBuilder({ network: options.network, provider: options.provider });
  const built = await builder.build(parts, { payer: options.payer });
  return { tx: built.tx, txHash: built.txHash };
}
