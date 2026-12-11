import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config as loadDotenv } from "dotenv";
import {
  MeshWallet,
  resolvePaymentKeyHash,
  TxBuilder,
  YaciProvider,
  type UTxO,
} from "@meshsdk/core";
import { generateMnemonic } from "@meshsdk/common";
import { describe, expect, it } from "vitest";

import { bundledBlueprint } from "@fiscus/core";
import { newDeployment, saveDeployment, type TenantParameters } from "./deployment.js";
import { resolveNetwork, type ChainEnv } from "./node.js";
import {
  stepDone,
  stepReceipt,
  stepSettings,
  stepSpenders,
  stepWallet,
  type OnboardContext,
} from "./onboard.js";
import { deposit, pay } from "./operations.js";

// End-to-end integration test against a real local devnet (Yaci DevKit): onboard
// a tenant (settings → wallet → spenders → receipt → done), deposit, pay with a
// receipt in the same transaction, and prove the per-period cap rejects an
// over-cap payout. It runs ONLY when a devnet is available and the on-chain
// blueprint has been built (the receipt policy lives in it):
//
//   • INDEXER_URL — exported by the devnet component's ephemeral `just test`.
//   • a bundled blueprint — produced by the on-chain `just build`.
//
// Otherwise it self-skips, so `just test` stays green with no devnet. This file
// ends in `.test.ts`, so it is excluded from the library build.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const ADA = 1_000_000n;
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && bundledBlueprint !== null;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

function throwawayWallet(): MeshWallet {
  return new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: generateMnemonic(256).split(/\s+/) },
  });
}

(canRun ? describe : describe.skip)("Treasury flow on a Yaci devnet", () => {
  it("onboards, deposits, pays with a receipt, and caps the payout", async () => {
    // Keep deployment records out of the repo.
    process.env.FISCUS_DEPLOYMENTS_DIR = mkdtempSync(join(tmpdir(), "fiscus-it-"));

    const provider = new YaciProvider(indexerUrl, adminUrl);

    // Fund the fee payer/admin from the faucet (amounts are in ADA).
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    const adminAddress = await wallet.getChangeAddress();
    await provider.addressTopup(adminAddress, "10"); // collateral
    await provider.addressTopup(adminAddress, "10000");
    await provider.addressTopup(adminAddress, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(adminAddress),
      (utxos) => utxos.length >= 3,
    );

    const member2 = throwawayWallet();
    const member3 = throwawayWallet();
    const admin = resolvePaymentKeyHash(adminAddress);
    const member2Hash = resolvePaymentKeyHash(await member2.getChangeAddress());
    const member3Hash = resolvePaymentKeyHash(await member3.getChangeAddress());
    const payee = await member3.getChangeAddress();
    const auditorAddress = await member2.getChangeAddress();

    const parameters: TenantParameters = {
      capLovelace: Number(50n * ADA),
      intervalMs: 300_000,
      members: [admin, member2Hash, member3Hash],
      threshold: 2,
      // Every non-wallet output is constrained by the allowlist: the payee,
      // the auditor receipt output, and the payer's change.
      allowlist: [payee, auditorAddress, adminAddress],
      admin,
      auditor: member2Hash,
      auditorAddress,
      categories: ["payroll", "grant", "contractor", "recovery", "bonus"],
      applyDelayMs: 0,
    };

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: words,
      },
      provider,
    );
    const env: ChainEnv = {
      network: "preview",
      networkId: 0,
      provider: { kind: "yaci", url: indexerUrl, adminUrl },
      mnemonic: words,
    };

    const deployment = newDeployment("it", "preview", parameters);
    saveDeployment(deployment);
    const ctx: OnboardContext = {
      deployment,
      wallet,
      provider,
      builder: new TxBuilder({ network, provider }),
      env,
    };

    // Onboard.
    await stepSettings(ctx);
    await stepWallet(ctx);
    stepSpenders(deployment);
    stepReceipt(deployment);
    await stepDone(ctx);
    expect(deployment.completed).toEqual(["settings", "wallet", "spenders", "receipt", "done"]);
    expect(deployment.scripts.wallet?.scriptHash).toMatch(/^[0-9a-f]{56}$/);
    expect(deployment.scripts.receipt?.policyId).toMatch(/^[0-9a-f]{56}$/);

    // Deposit, then pay with a receipt in the same transaction.
    const depositTx = await deposit(ctx, 1_000n * ADA);
    expect(depositTx).toMatch(/^[0-9a-f]{64}$/);

    const payTx = await pay(ctx, {
      payoutAddress: payee,
      lovelace: 10n * ADA,
      category: "payroll",
      signers: [wallet, member2],
    });
    expect(payTx).toMatch(/^[0-9a-f]{64}$/);

    // Over the 50 ADA cap: the period-limit spender rejects it.
    await expect(
      pay(ctx, {
        payoutAddress: payee,
        lovelace: 100n * ADA,
        category: "payroll",
        signers: [wallet, member2],
      }),
    ).rejects.toThrow();
  }, 600_000);
});
