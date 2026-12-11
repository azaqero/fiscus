// Wallet authentication helpers (CIP-30), shared by the platform backend and
// any other consumer. Browser-safe: no I/O.

import { checkSignature, generateNonce, resolvePaymentKeyHash } from "@meshsdk/core";
import type { DataSignature } from "@meshsdk/common";

export type { DataSignature };

/** Fresh single-use challenge nonce. */
export function newChallenge(): string {
  return generateNonce();
}

/** Verify a CIP-30 data signature over `message`. Never throws. */
export async function verifyWalletSignature(
  message: string,
  signature: DataSignature,
  address?: string,
): Promise<boolean> {
  try {
    return await checkSignature(message, signature, address);
  } catch {
    return false;
  }
}

/** Payment key hash (hex) for a bech32 address. */
export function paymentKeyHashOf(address: string): string {
  return resolvePaymentKeyHash(address);
}
