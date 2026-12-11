// Chain provider construction shared by the CLI, the read-only verifier and the
// platform backend. Browser-safe: the Mesh provider classes work in Node and
// the browser, and this module does no I/O (env parsing stays with each
// consumer). See off-chain/src/node.ts for the env-driven factory.

import { BlockfrostProvider, YaciProvider } from "@meshsdk/core";

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; url: string };

export type ChainProvider = BlockfrostProvider | YaciProvider;

/** Demeter's Blockfrost-compatible API carries the key in the hostname. */
export function demeterUrl(network: string, apiKey: string): string {
  return `https://${apiKey}.cardano-${network}.blockfrost-m1.dmtr.host/api/v0`;
}

/** Construct the provider described by a config. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    // Two-arg form wires up the faucet/topup admin API when available.
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  // A URL (not a project id) selects Mesh's custom-endpoint mode.
  return new BlockfrostProvider(config.url);
}
