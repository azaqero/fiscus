// Environment configuration for the platform backend. No secrets live here:
// the operator allowlist is a public set of wallet key hashes.

import { DEFAULT_DB_URL } from "./db/client.js";

export interface PlatformConfig {
  /** PostgreSQL connection string. */
  dbUrl: string;
  port: number;
  /** Wallet key hashes allowed to act as Platform Operators. */
  operatorAllowlist: string[];
  /** Feature flag: when false the service is inert. */
  enabled: boolean;
  /** Hard ceiling for how long an approval proposal may stay open. */
  approvalTtlMs: number;
  /** BIP-39 words used to derive per-invoice receive addresses (optional). */
  billingMnemonic?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PlatformConfig {
  return {
    dbUrl: env.PLATFORM_DB_URL ?? DEFAULT_DB_URL,
    port: Number(env.PLATFORM_PORT ?? 8787),
    operatorAllowlist: (env.PLATFORM_OPERATOR_ALLOWLIST ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    enabled: env.PLATFORM_BACKEND === "1" || env.PLATFORM_BACKEND === "true",
    approvalTtlMs: Number(env.PLATFORM_APPROVAL_TTL_MS ?? 24 * 60 * 60 * 1000),
    billingMnemonic: (env.PLATFORM_BILLING_MNEMONIC ?? "").trim() || undefined,
  };
}
