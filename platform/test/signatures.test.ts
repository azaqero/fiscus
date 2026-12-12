import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { hasSigner, keyHashOfVkey, mergeSigned, txIdOf, witnessesOf } from "../src/signatures.js";

const fixture = JSON.parse(
  readFileSync(new URL("../../off-chain/test/fixtures/signed-tx.json", import.meta.url), "utf8"),
) as { keyHash: string; unsignedTx: string; signedTx: string; txHash: string };

describe("signatures", () => {
  it("derives the payment key hash from the witness", () => {
    const witnesses = witnessesOf(fixture.signedTx);
    expect(witnesses).toHaveLength(1);
    expect(witnesses[0].keyHash).toBe(fixture.keyHash);
    expect(keyHashOfVkey(witnesses[0].vkeyHex)).toBe(fixture.keyHash);
  });

  it("attributes a signature only to its own key hash", () => {
    expect(hasSigner(fixture.signedTx, fixture.keyHash)).toBe(true);
    expect(hasSigner(fixture.signedTx, fixture.keyHash.toUpperCase())).toBe(true);
    expect(hasSigner(fixture.signedTx, "f".repeat(56))).toBe(false);
  });

  it("reports the transaction id of the signed body", () => {
    expect(txIdOf(fixture.unsignedTx)).toBe(fixture.txHash);
    expect(txIdOf(fixture.signedTx)).toBe(fixture.txHash);
  });

  it("merges the witness onto the unsigned transaction", () => {
    const merged = mergeSigned(fixture.unsignedTx, [fixture.signedTx]);
    expect(witnessesOf(merged).map((witness) => witness.keyHash)).toEqual([fixture.keyHash]);
    expect(txIdOf(merged)).toBe(fixture.txHash);
  });

  it("deduplicates repeated witnesses", () => {
    const merged = mergeSigned(fixture.unsignedTx, [fixture.signedTx, fixture.signedTx]);
    expect(witnessesOf(merged)).toHaveLength(1);
  });
});
