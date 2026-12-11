// Read-only on-chain verifier for a tenant deployment record.
//
//   npx tsx src/verify.ts <tenant> [--json]
//   just verify <tenant>                 # from the repo root
//
// Checks, against the provider configured by ../.env (INDEXER_URL for a local
// devnet) or Demeter (DEMETER_API_KEY), that the half of Fiscus the frontend
// reads actually exists on chain:
//
//   - the deployment record is internally consistent (derived vs recorded ids)
//   - the provider answers
//   - every tx recorded in the deployment exists on that chain
//   - the treasury UTxO carries the wallet NFT, and its period-cap state is sane
//   - the Settings UTxO exists
//   - the receipt policy tokens at the auditor address (count + categories)
//   - the vesting UTxOs at the shared vesting address and their vested amounts
//
// It never signs or submits. Exit code is non-zero when a FAIL is found, so it
// can gate CI or a demo. Read-only: it does not need MNEMONIC.

import { existsSync } from "node:fs";

import { deserializeDatum } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";

import { loadDeployment } from "./deployment.js";
import { createProvider, type ChainProvider, type ProviderConfig } from "./node.js";
import { lovelaceOf } from "./spendState.js";
import {
  receiptParamsFor,
  settingsAddressFor,
  walletAddressFor,
  walletScriptHashFor,
} from "./treasury.js";
import { receiptPolicyId } from "./receipt.js";
import {
  decodeVestingDatum,
  remainingLovelace,
  vestedLovelace,
  vestingAddressFor,
} from "./vesting.js";

const ADA = 1_000_000n;
const now = Date.now();

type Level = "OK" | "FAIL" | "WARN" | "INFO";
const counts: Record<Level, number> = { OK: 0, FAIL: 0, WARN: 0, INFO: 0 };

function log(level: Level, title: string, detail?: string | string[]): void {
  counts[level]++;
  const mark = level === "OK" ? "✓" : level === "FAIL" ? "✗" : level === "WARN" ? "!" : "·";
  console.log(`[${level}] ${mark} ${title}`);
  if (detail) {
    for (const line of Array.isArray(detail) ? detail : [detail]) console.log(`        ${line}`);
  }
}

function hexToText(hex: string): string {
  try {
    const bytes = new Uint8Array(hex.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
    return new TextDecoder().decode(bytes);
  } catch {
    return hex;
  }
}

function formatAda(lovelace: bigint): string {
  const whole = lovelace / ADA;
  const frac = (lovelace % ADA).toString().padStart(6, "0").slice(0, 2);
  return `${whole}.${frac} ADA`;
}

function maskUrl(url: string): string {
  if (/localhost|127\.0\.0\.1|\[::1\]/.test(url)) return url;
  return url.replace(/https?:\/\/[^/]+/i, "https://<provider>");
}

/** Provider from ../.env / .env.local without requiring a signing mnemonic. */
function readOnlyProviderConfig(): { config: ProviderConfig; label: string } {
  for (const path of ["../.env", ".env.local", ".env"]) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }
  const network = (process.env.CARDANO_NETWORK ?? "preprod").trim();
  const indexer = (process.env.INDEXER_URL ?? "").trim();
  if (indexer) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    return {
      config: { kind: "yaci", url: indexer, adminUrl: adminUrl || undefined },
      label: `local devnet ${maskUrl(indexer)}`,
    };
  }
  const key = (process.env.DEMETER_API_KEY ?? "").trim();
  if (!key) {
    throw new Error(
      "No chain connection: set INDEXER_URL (local devnet) or DEMETER_API_KEY (Demeter).",
    );
  }
  const url = `https://${key}.cardano-${network}.blockfrost-m1.dmtr.host/api/v0`;
  return { config: { kind: "blockfrost", url }, label: `Demeter ${network}` };
}

// ---- wallet/treasury datum ---------------------------------------------------

interface WalletDatumRaw {
  fields?: Array<{
    map?: Array<{
      k?: { bytes?: string };
      v?: { fields?: Array<{ int?: unknown }> };
    }>;
  }>;
}

interface ReceiptDatumRaw {
  fields?: Array<{ bytes?: string }>;
}

function periodState(
  raw: string | undefined,
  periodLimitHash: string | undefined,
  intervalMs: number,
): { spent: bigint; period: number; resetAt: number } | null {
  if (!raw || !periodLimitHash) return null;
  try {
    const data = deserializeDatum(raw) as WalletDatumRaw;
    const spenders = data.fields?.[0]?.map ?? [];
    const entry = spenders.find((e) => e.k?.bytes === periodLimitHash);
    const fields = entry?.v?.fields;
    if (!fields || fields.length !== 2) return null;
    const period = Number(fields[0]?.int ?? 0);
    const acc = BigInt((fields[1]?.int as string | number | bigint | undefined) ?? 0);
    const end = (Math.floor(now / intervalMs) + 1) * intervalMs;
    return { spent: period === end ? acc : 0n, period, resetAt: end };
  } catch {
    return null;
  }
}

function until(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${s % 60}s` : `${s}s`;
}

// ---- main ---------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const tenant = args.find((a) => !a.startsWith("--")) ?? "preprod";

  if (asJson) console.log = () => {};

  const deployment = loadDeployment(tenant);
  if (!deployment) throw new Error(`No deployment record for "${tenant}" (deployments/${tenant}.json).`);

  console.log(`FISCUS · verificación on-chain — tenant "${tenant}"`);
  console.log("");

  // 1. Deployment integrity (derived hashes must match the record).
  const derivedWallet = walletScriptHashFor(deployment);
  const derivedReceipt = receiptPolicyId(receiptParamsFor(deployment));
  const integrity: string[] = [];
  let integrityOk = true;
  if (deployment.scripts.wallet?.scriptHash === derivedWallet) {
    integrity.push(`treasury script hash ✓ ${derivedWallet.slice(0, 16)}…`);
  } else {
    integrity.push(
      `treasury script hash ✗ recordado ${deployment.scripts.wallet?.scriptHash?.slice(0, 16) ?? "—"} ≠ derivado ${derivedWallet.slice(0, 16)}…`,
    );
    integrityOk = false;
  }
  if (deployment.scripts.receipt?.policyId === derivedReceipt) {
    integrity.push(`receipt policy id ✓ ${derivedReceipt.slice(0, 16)}…`);
  } else {
    integrity.push(
      `receipt policy id ✗ recordado ${deployment.scripts.receipt?.policyId?.slice(0, 16) ?? "—"} ≠ derivado ${derivedReceipt.slice(0, 16)}…`,
    );
    integrityOk = false;
  }
  log(integrityOk ? "OK" : "FAIL", "Integridad del deployment", integrity);

  // 2. Provider.
  let provider: ChainProvider;
  let providerLabel = "";
  try {
    const { config, label } = readOnlyProviderConfig();
    provider = createProvider(config);
    providerLabel = label;
    const tip = (await provider.get("blocks/latest")) as { height?: number; time?: number };
    const when = tip?.time ? new Date(tip.time * 1000).toISOString() : "?";
    log("OK", "Provider alcanzable", `${label} · tip ${tip?.height ?? "?"} · ${when}`);
  } catch (error) {
    log(
      "FAIL",
      "Provider alcanzable",
      error instanceof Error ? error.message : String(error),
    );
    finish(asJson, { tenant, provider: providerLabel, deployment, checks: counts, txs: [] });
    return;
  }

  if (deployment.network !== (process.env.CARDANO_NETWORK ?? "preprod").trim()) {
    log(
      "WARN",
      "Red del deployment vs red del provider",
      `deployment=${deployment.network} · provider=${process.env.CARDANO_NETWORK ?? "preprod"}`,
    );
  }

  // 3. Every tx in the record must exist on this chain.
  const txResults: Array<{ step: string; hash: string; ok: boolean; block?: number }> = [];
  for (const [step, hash] of Object.entries(deployment.txs)) {
    if (!hash) continue;
    try {
      const tx = (await provider.get(`txs/${hash}`)) as { block_height?: number };
      txResults.push({ step, hash, ok: true, block: tx?.block_height });
    } catch {
      txResults.push({ step, hash, ok: false });
    }
  }
  if (txResults.length === 0) {
    log("WARN", "Transacciones del deployment", "el record no tiene tx anotadas");
  } else {
    const bad = txResults.filter((t) => !t.ok);
    log(
      bad.length === 0 ? "OK" : "FAIL",
      "Transacciones del deployment",
      txResults.map((t) =>
        `${t.step} ${t.hash.slice(0, 12)}… ${t.ok ? `OK block ${t.block ?? "?"}` : "NO EXISTE en esta cadena"}`,
      ),
    );
  }

  // 4. Treasury UTxO with the wallet NFT.
  const treasuryAddress = walletAddressFor(deployment);
  const nftUnit = `${derivedWallet}${deployment.scripts.wallet?.tokenName ?? ""}`;
  let treasuryUtxo:
    | (Awaited<ReturnType<ChainProvider["fetchAddressUTxOs"]>>[number])
    | undefined;
  try {
    const utxos = await provider.fetchAddressUTxOs(treasuryAddress);
    treasuryUtxo = utxos.find((u) =>
      u.output.amount.some((a) => a.unit === nftUnit && a.quantity !== "0"),
    );
    if (treasuryUtxo) {
      log("OK", "Treasury UTxO con NFT", [
        `address ${treasuryAddress}`,
        `balance ${formatAda(lovelaceOf(treasuryUtxo))} · NFT ${deployment.scripts.wallet?.tokenName ?? "?"}`,
      ]);
    } else {
      log("FAIL", "Treasury UTxO con NFT", [
        `no aparece en ${treasuryAddress}`,
        `unit esperada ${nftUnit.slice(0, 24)}… · ${utxos.length} UTxO(s) en la address`,
      ]);
    }
  } catch (error) {
    log("FAIL", "Treasury UTxO con NFT", error instanceof Error ? error.message : String(error));
  }

  // 5. Settings UTxO.
  const settings = deployment.scripts.settings;
  if (!settings) {
    log("WARN", "Settings UTxO", "el record no tiene settings");
  } else {
    try {
      const utxos = await provider.fetchAddressUTxOs(settingsAddressFor(deployment));
      const unit = `${settings.policyId}${settings.tokenName}`;
      const found = utxos.some((u) =>
        u.output.amount.some((a) => a.unit === unit && a.quantity !== "0"),
      );
      log(
        found ? "OK" : "FAIL",
        "Settings UTxO",
        found
          ? `address ${settingsAddressFor(deployment)}`
          : `no hay UTxO con ${unit.slice(0, 24)}… en ${settingsAddressFor(deployment)}`,
      );
    } catch (error) {
      log("FAIL", "Settings UTxO", error instanceof Error ? error.message : String(error));
    }
  }

  // 5b. Recorded spenders must match the treasury datum, and the allowlist
  //     must include the vesting address so a treasury-funded stream passes.
  const networkId = deployment.network === "mainnet" ? 1 : 0;
  const vestingForFunding = vestingAddressFor(networkId);
  const periodSpenderHash = deployment.scripts.spenders?.periodLimit?.scriptHash;
  const allowlistSpenderHash = deployment.scripts.spenders?.allowlist?.scriptHash;
  if (treasuryUtxo?.output.plutusData) {
    try {
      const data = deserializeDatum(treasuryUtxo.output.plutusData) as WalletDatumRaw;
      const spenders = (data.fields?.[0]?.map ?? [])
        .map((entry) => entry.k?.bytes)
        .filter((hash): hash is string => Boolean(hash));
      const expected = [periodSpenderHash, allowlistSpenderHash].filter(
        (hash): hash is string => Boolean(hash),
      );
      const missing = expected.filter((hash) => !spenders.includes(hash));
      log(
        missing.length === 0 ? "OK" : "FAIL",
        "Spenders registrados en el datum",
        missing.length === 0
          ? `${expected.length} spender(s) coinciden con el record`
          : `faltan en el datum: ${missing.map((hash) => `${hash.slice(0, 12)}…`).join(", ")}`,
      );
    } catch (error) {
      log(
        "WARN",
        "Spenders registrados en el datum",
        error instanceof Error ? error.message : String(error),
      );
    }
  } else {
    log("WARN", "Spenders registrados en el datum", "sin treasury UTxO/datum");
  }
  const allowlistedForFunding = deployment.parameters.allowlist.includes(vestingForFunding);
  log(
    allowlistedForFunding ? "OK" : "WARN",
    "Fondeo de streams desde el treasury",
    allowlistedForFunding
      ? `la address de vesting ${vestingForFunding} está en el allowlist`
      : `la address de vesting ${vestingForFunding} NO está en el allowlist: un fondeo desde el treasury será rechazado (re-onboarding o UpdatePermissions)`,
  );

  // 6. Period-cap state from the treasury datum.
  const interval = deployment.parameters.intervalMs;
  const cap = BigInt(deployment.parameters.capLovelace);
  const periodHash = deployment.scripts.spenders?.periodLimit?.scriptHash;
  if (!treasuryUtxo) {
    log("WARN", "Cap del período", "sin treasury UTxO no se puede leer el estado");
  } else {
    const state = periodState(treasuryUtxo.output.plutusData, periodHash, interval);
    if (!state) {
      log("WARN", "Cap del período", "no se pudo decodificar SpendingPeriodState del datum");
    } else {
      const remaining = cap > state.spent ? cap - state.spent : 0n;
      log(state.spent <= cap ? "OK" : "WARN", "Cap del período", [
        `${formatAda(state.spent)} usados de ${formatAda(cap)} · quedan ${formatAda(remaining)}`,
        `resetea en ${until(state.resetAt - now)} (${new Date(state.resetAt).toISOString()})`,
      ]);
    }
  }

  // 7. Receipts at the auditor address.
  const receipt = deployment.scripts.receipt;
  const auditorAddress = deployment.parameters.auditorAddress;
  if (!receipt || !auditorAddress) {
    log("WARN", "Receipts en el auditor", "el record no tiene receipt policy o auditor address");
  } else {
    try {
      const utxos = await provider.fetchAddressUTxOs(auditorAddress);
      const receipts = utxos.filter((u) =>
        u.output.amount.some((a) => a.unit.startsWith(receipt.policyId) && a.quantity !== "0"),
      );
      const categories = receipts.map((u) => {
        const raw = u.output.plutusData;
        if (!raw) return "?";
        try {
          const data = deserializeDatum(raw) as ReceiptDatumRaw;
          const hex = data.fields?.[0]?.bytes;
          return hex ? hexToText(hex) : "?";
        } catch {
          return "?";
        }
      });
      log(
        receipts.length === 0 ? "INFO" : "OK",
        "Receipts en el auditor",
        receipts.length === 0
          ? `0 receipts en ${auditorAddress} (todavía no hubo outflow)`
          : receipts.map(
              (u, i) => `${categories[i] ?? "receipt"} · ${u.input.txHash.slice(0, 12)}…#${u.input.outputIndex}`,
            ),
      );
    } catch (error) {
      log("WARN", "Receipts en el auditor", error instanceof Error ? error.message : String(error));
    }
  }

  // 8. Vesting UTxOs at the shared address. The library's vesting script is
  //    unparameterised, so this address is shared by every Fiscus deployment;
  //    only streams whose beneficiary is a known key of THIS tenant are listed.
  const vestingAddress = vestingForFunding;
  const tenantKeys = new Set([
    ...deployment.parameters.members,
    deployment.parameters.admin,
    deployment.parameters.auditor,
  ]);
  try {
    const utxos = await provider.fetchAddressUTxOs(vestingAddress);
    const lines: string[] = [];
    let total = 0n;
    for (const u of utxos) {
      const raw = u.output.plutusData;
      if (!raw) continue;
      try {
        const datum = decodeVestingDatum(deserializeDatum(raw));
        const beneficiary = datum.beneficiary as unknown as { kind: string; hash: string };
        if (beneficiary.kind !== "key" || !tenantKeys.has(beneficiary.hash)) continue;
        const vested = vestedLovelace(datum, now);
        const remaining = remainingLovelace(datum, now);
        const value = lovelaceOf(u);
        total += value;
        lines.push(
          `${u.input.txHash.slice(0, 12)}…#${u.input.outputIndex} · ${formatAda(value)} · vested ${formatAda(vested)} · locked ${formatAda(remaining)} · ${beneficiary.hash.slice(0, 10)}…`,
        );
      } catch {
        // not a vesting datum (or a stream from another deployment)
      }
    }
    log(
      lines.length === 0 ? "INFO" : "OK",
      `Streams de vesting de este tenant (${lines.length} de ${utxos.length} en la address, ${formatAda(total)})`,
      lines.length === 0
        ? `ningún stream con beneficiario del tenant en ${vestingAddress}`
        : lines,
    );
  } catch (error) {
    log("WARN", "Streams de vesting", error instanceof Error ? error.message : String(error));
  }

  finish(asJson, { tenant, provider: providerLabel, deployment, checks: counts, txs: txResults });
}

function finish(
  asJson: boolean,
  payload: {
    tenant: string;
    provider: string;
    deployment: unknown;
    checks: Record<Level, number>;
    txs: Array<{ step: string; hash: string; ok: boolean; block?: number }>;
  },
): void {
  const total = counts.OK + counts.WARN + counts.FAIL;
  const verdict = counts.FAIL > 0 ? "FAIL" : "PASS";
  if (asJson) {
    const out = { ...payload, verdict, checks: counts };
    process.stdout.write(`${JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
  } else {
    console.log("");
    console.log(
      `Resumen: ${counts.OK} OK · ${counts.WARN} WARN · ${counts.FAIL} FAIL · ${counts.INFO} info  →  ${verdict}`,
    );
  }
  process.exitCode = counts.FAIL > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
