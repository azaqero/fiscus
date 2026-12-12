// Reading and merging CIP-30 signatures from partially signed transactions.
// Attribution is the security boundary: a proposal only accepts a signature
// whose witness public key hashes to the authenticated session key hash.

import { blake2b } from "@noble/hashes/blake2.js";
import { addVKeyWitnessesToTransaction, deserializeTx } from "@meshsdk/core-cst";

export interface Witness {
  /** Payment key hash (hex) derived from the witness public key. */
  keyHash: string;
  vkeyHex: string;
}

/** blake2b-224 over the 32-byte public key, as used by Cardano key hashes. */
export function keyHashOfVkey(vkeyHex: string): string {
  return Buffer.from(blake2b(Buffer.from(vkeyHex, "hex"), { dkLen: 28 })).toString("hex");
}

export function witnessesOf(signedTx: string): Witness[] {
  const tx = deserializeTx(signedTx);
  const set = tx.witnessSet().vkeys();
  const values = set ? set.values() : [];
  return values.map((witness) => {
    const vkeyHex = witness.vkey();
    return { keyHash: keyHashOfVkey(vkeyHex), vkeyHex };
  });
}

export function hasSigner(signedTx: string, keyHash: string): boolean {
  const expected = keyHash.toLowerCase();
  return witnessesOf(signedTx).some((witness) => witness.keyHash === expected);
}

/** Transaction body hash — the identity a proposal is bound to. */
export function txIdOf(txHex: string): string {
  return deserializeTx(txHex).getId();
}

/** Merge the witnesses of every signed transaction onto the unsigned one. */
export function mergeSigned(unsignedTx: string, signedTxs: string[]): string {
  const seen = new Set<string>();
  const witnesses = [];
  for (const hex of signedTxs) {
    const tx = deserializeTx(hex);
    const set = tx.witnessSet().vkeys();
    for (const witness of set ? set.values() : []) {
      const vkey = witness.vkey();
      if (seen.has(vkey)) continue;
      seen.add(vkey);
      witnesses.push(witness);
    }
  }
  return addVKeyWitnessesToTransaction(unsignedTx, witnesses);
}
