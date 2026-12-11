"use client";

// Browser-only wiring. Everything that reads chain data or builds transaction
// parts is the shared, browser-safe API in `fiscus-off-chain`; the CLI uses the
// same functions. Only the provider URL (localStorage) and the CIP-30 wallet
// shape are frontend-specific.

import {
  BlockfrostProvider,
  resolvePaymentKeyHash,
  type Asset,
} from "@meshsdk/core";

export {
  buildClaimParts,
  buildDepositParts,
  claimCategory,
  fetchAuditorReceipts,
  fetchTreasuryBalance,
  fetchTreasuryUtxo,
  fetchVestingStreams,
  formatAda,
  readPeriodUsage,
  type PeriodUsage,
  type ReceiptView,
  type VestingStream,
} from "@fiscus/core";

export type ProviderConfig = {
  /** Full Blockfrost-compatible URL (Demeter embeds its key in the hostname). */
  url: string;
};

const STORAGE_KEY = "fiscus.provider.url";

export function loadProviderUrl(): string {
  if (typeof window === "undefined") return "";
  return (
    window.localStorage.getItem(STORAGE_KEY) ??
    process.env.NEXT_PUBLIC_INDEXER_URL ??
    ""
  );
}

export function saveProviderUrl(url: string): void {
  if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, url);
}

export function makeProvider(url: string): BlockfrostProvider {
  if (!url.trim()) {
    throw new Error("Set a Blockfrost-compatible provider URL first.");
  }
  // A full URL (not a project id) selects Mesh's custom-endpoint mode.
  return new BlockfrostProvider(url.trim());
}

/** Hide a provider URL (it may embed a Demeter key) in a user-facing error. */
function maskUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s'"]+/gi, "<provider>");
}

/**
 * Fail loudly when the provider URL/key is wrong. Mesh's BlockfrostProvider
 * swallows request errors and answers `[]`, so a bad provider looks exactly
 * like an empty address; this preflight turns that into a real message.
 */
export async function assertProviderReachable(
  provider: BlockfrostProvider,
  url: string,
): Promise<void> {
  try {
    await provider.get("blocks/latest");
  } catch (error) {
    const detail = error instanceof Error ? maskUrls(error.message) : String(error);
    const where = /localhost|127\.0\.0\.1|\[::1\]/.test(url) ? url : "the configured provider";
    throw new Error(
      `Could not read the chain from ${where}. Check the URL and the API key. Detail: ${detail}`,
    );
  }
}

export interface ConnectedWallet {
  name: string;
  address: string;
  keyHash: string;
  balance: Asset[];
}

export function keyHashOf(address: string): string {
  return resolvePaymentKeyHash(address);
}
