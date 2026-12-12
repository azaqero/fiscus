// One-command demo on the ephemeral Yaci devnet (`just demo`).
//
// Flow: wait for the devnet, fund the payer from the faucet, generate two extra
// member keys, onboard a demo tenant (settings + treasury), deposit, pay with a
// receipt, attempt an over-cap payout (must be rejected), then lock and claim a
// vesting stream. Every address and tx hash is printed.

import { MeshWallet, resolvePaymentKeyHash } from "@meshsdk/core";
import { generateMnemonic } from "@meshsdk/common";
import {
  newDeployment,
  saveDeployment,
  loadDeployment,
  type TenantParameters,
} from "./deployment.js";
import { createWalletFromEnv, loadEnv, topupOnDevnet, waitForUtxo, waitUntil } from "./node.js";
import { onboard, onboardContext } from "./onboard.js";
import {
  applyWalletConfig,
  claimStream,
  closeTreasury,
  deposit,
  fundStreamFromTreasury,
  pay,
  proposeWalletConfig,
  updateTreasury,
} from "./operations.js";
import { adaStreamDatum, vestingAddressFor, vestedLovelace } from "./vesting.js";
import { settingsAddressFor, walletAddressFor } from "./treasury.js";
import { withInlineDatum } from "./spendState.js";

const ADA = 1_000_000n;
const TENANT = "demo";
const CATEGORY = "payroll";

async function waitForDevnet(provider: { get(path: string): Promise<unknown> }) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      await provider.get("blocks/latest");
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
  throw new Error("The devnet did not answer in time");
}

function keyWallet(port: number): MeshWallet {
  return new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: generateMnemonic(256).split(/\s+/) },
  });
}

async function main() {
  const env = loadEnv();
  if (!env.ok) throw new Error(`Missing configuration: ${env.missing.join(", ")}`);
  const { wallet, provider } = await createWalletFromEnv(env.env);

  await waitForDevnet(provider);
  const payerAddress = await wallet.getChangeAddress();
  await topupOnDevnet(provider, payerAddress, "10000");
  // The faucet accepts the top-up before the indexer serves it. Wait for the
  // UTxO to be visible so onboarding does not start with an empty wallet.
  await waitForUtxo(provider, payerAddress);

  const member2 = keyWallet(2);
  const member3 = keyWallet(3);
  const admin = resolvePaymentKeyHash(payerAddress);
  const member2Hash = resolvePaymentKeyHash(await member2.getChangeAddress());
  const member3Hash = resolvePaymentKeyHash(await member3.getChangeAddress());
  const payeeAddress = await member3.getChangeAddress();
  const auditorAddress = await member2.getChangeAddress();

  const parameters: TenantParameters = {
    capLovelace: Number(50n * ADA),
    intervalMs: 300_000,
    members: [admin, member2Hash, member3Hash],
    threshold: 2,
    // The auditor receives each receipt's min-UTxO, the payer's change output
    // lands at the admin address, and a vesting stream is funded by a treasury
    // payout to the vesting script — all are real treasury transaction
    // outputs, and the recipient allowlist constrains every non-wallet output,
    // so all three must be listed alongside the payee.
    allowlist: [payeeAddress, auditorAddress, payerAddress, vestingAddressFor(0)],
    admin,
    auditor: member2Hash,
    auditorAddress,
    categories: ["payroll", "grant", "contractor", "recovery", "bonus"],
    applyDelayMs: 0,
  };

  saveDeployment(newDeployment(TENANT, "preprod", parameters));
  console.log(`Onboarding tenant "${TENANT}" ...`);
  await onboard({ tenant: TENANT });

  const deployment = loadDeployment(TENANT);
  if (!deployment) throw new Error("Deployment record missing");
  const ctx = await onboardContext(deployment);

  console.log(`Treasury: ${walletAddressFor(deployment)}`);
  console.log(`Settings: ${settingsAddressFor(deployment)}`);
  console.log(`Receipt policy: ${deployment.scripts.receipt?.policyId}`);
  console.log(
    `\nMembers (threshold ${parameters.threshold} of ${parameters.members.length}):`,
  );
  console.log(`  #1 (admin)   ${admin}`);
  console.log(`  #2 (auditor) ${member2Hash}`);
  console.log(`  #3           ${member3Hash}`);

  console.log("\n1) Deposit 1,000 ADA into the treasury");
  await deposit(ctx, 1_000n * ADA);

  console.log(
    `\n2) Quorum: pay with ONE signer — must be rejected (needs ${parameters.threshold} of ${parameters.members.length})`,
  );
  try {
    await pay(ctx, {
      payoutAddress: await member3.getChangeAddress(),
      lovelace: 10n * ADA,
      category: CATEGORY,
      signers: [ctx.wallet],
    });
    console.log("  ERROR: a single-signer payment was accepted");
  } catch (error) {
    console.log(
      `  rejected as expected: ${error instanceof Error ? error.message : error}`,
    );
  }

  console.log(
    "\n3) Pay 10 ADA (payroll) signed by member #1 + member #2 — must mint a receipt",
  );
  console.log(`  signing with: ${admin} (member #1) + ${member2Hash} (member #2)`);
  const payTx = await pay(ctx, {
    payoutAddress: await member3.getChangeAddress(),
    lovelace: 10n * ADA,
    category: CATEGORY,
    signers: [ctx.wallet, member2],
  });
  console.log(`  paid: ${payTx}`);

  console.log("\n4) Pay 100 ADA — must be rejected by the 50 ADA cap");
  try {
    await pay(ctx, {
      payoutAddress: await member3.getChangeAddress(),
      lovelace: 100n * ADA,
      category: CATEGORY,
      signers: [ctx.wallet, member2],
    });
    console.log("  ERROR: the over-cap payment was accepted");
  } catch (error) {
    console.log(`  rejected as expected: ${error instanceof Error ? error.message : error}`);
  }

  console.log(
    "\n5) Fund a vesting stream FROM THE TREASURY (signed by member #1 + #2) and claim it (50% vested)",
  );
  const now = Date.now();
  const datum = adaStreamDatum({
    beneficiary: { kind: "key", hash: admin },
    locker: { kind: "key", hash: admin },
    totalLovelace: 30n * ADA,
    startTime: now - 60_000,
    endTime: now + 60_000,
    recoveryTime: now + 600_000,
  });
  const fundTx = await fundStreamFromTreasury(ctx, {
    datum,
    category: "payroll",
    signers: [ctx.wallet, member2],
  });
  console.log(`  funded from treasury: ${fundTx}`);

  console.log(
    "\n5b) The funding counted toward the cap: a 20 ADA payout now must be rejected (10 + 30 + 20 > 50)",
  );
  try {
    await pay(ctx, {
      payoutAddress: await member3.getChangeAddress(),
      lovelace: 20n * ADA,
      category: CATEGORY,
      signers: [ctx.wallet, member2],
    });
    console.log("  ERROR: the post-funding payout was accepted");
  } catch (error) {
    console.log(
      `  rejected as expected: ${error instanceof Error ? error.message : error}`,
    );
  }

  const vestingUtxos = await ctx.provider.fetchAddressUTxOs(
    vestingAddressFor(0),
  );
  const streamUtxo = vestingUtxos.find((u) => u.input.txHash === fundTx);
  if (!streamUtxo) throw new Error("No vesting UTxO from the treasury funding tx");
  console.log(`  vested now: ${vestedLovelace(datum, now)} lovelace`);
  // Claim "now" (a few seconds past, so the rounded slot is already current):
  // a future lower bound makes the node reject the tx with
  // OutsideValidityIntervalUTxO before it ever lands.
  const claimTx = await claimStream(
    ctx,
    withInlineDatum(streamUtxo),
    datum,
    "payroll",
    now - 5_000,
  );
  console.log(`  claimed: ${claimTx}`);

  // Every outflow must leave a receipt at the auditor: the 10 ADA pay, the
  // treasury-funded stream, and the claim. Count them to prove it.
  const auditorUtxos = await ctx.provider.fetchAddressUTxOs(parameters.auditorAddress);
  const receiptPolicy = deployment.scripts.receipt?.policyId;
  const receipts = auditorUtxos.filter(
    (utxo) =>
      receiptPolicy &&
      utxo.output.amount.some(
        (asset) => asset.unit.startsWith(receiptPolicy) && asset.quantity !== "0",
      ),
  );
  console.log(`\n  receipts at the auditor: ${receipts.length} (expected 3: pay + fund + claim)`);
  if (receipts.length !== 3) {
    throw new Error(`Expected 3 receipts, found ${receipts.length}`);
  }

  console.log("\n6) Update the treasury allowlist in place (admin UpdatePermissions)");
  const withoutVesting = parameters.allowlist.filter((a) => a !== vestingAddressFor(0));
  const oldAllowlistHash = ctx.deployment.scripts.spenders?.allowlist.scriptHash;
  const removeTx = await updateTreasury(ctx, {
    allowlist: withoutVesting,
    signers: [ctx.wallet],
  });
  console.log(`  vesting removed from the allowlist: ${removeTx}`);
  if (ctx.deployment.scripts.spenders?.allowlist.scriptHash === oldAllowlistHash) {
    throw new Error("The allowlist script hash did not change after the update");
  }
  try {
    await fundStreamFromTreasury(ctx, {
      datum,
      category: "payroll",
      signers: [ctx.wallet, member2],
    });
    console.log("  ERROR: funding a stream was accepted without the vesting address in the allowlist");
  } catch (error) {
    console.log(
      `  funding rejected as expected: ${error instanceof Error ? error.message : error}`,
    );
  }
  const restoreTx = await updateTreasury(ctx, {
    allowlist: parameters.allowlist,
    signers: [ctx.wallet],
  });
  console.log(`  allowlist restored: ${restoreTx}`);

  console.log("\n7) Update the M-of-N floor in place (Settings propose + apply: 3-of-3)");
  const newMembers = [admin, member2Hash, member3Hash];
  // A propose is valid for `ttlMs`; `next_apply` is the window's end, so the
  // apply must be valid at/after it. Use a short window on the devnet.
  const proposeFrom = Date.now() - 1_000;
  const ttlMs = 5_000;
  const proposeTx = await proposeWalletConfig(ctx, {
    members: newMembers,
    threshold: 3,
    signers: [ctx.wallet],
    validFrom: proposeFrom,
    ttlMs,
  });
  console.log(`  proposed 3-of-3: ${proposeTx}`);
  const nextApply = proposeFrom + ttlMs + ctx.deployment.parameters.applyDelayMs;
  await waitUntil(ctx.provider, nextApply);
  const applyTx = await applyWalletConfig(ctx, {
    members: newMembers,
    threshold: 3,
    signers: [ctx.wallet],
    validFrom: Math.max(nextApply, Date.now()),
  });
  console.log(`  applied 3-of-3: ${applyTx}`);
  try {
    await pay(ctx, {
      payoutAddress: await member3.getChangeAddress(),
      lovelace: 1n * ADA,
      category: CATEGORY,
      signers: [ctx.wallet, member2],
    });
    console.log("  ERROR: a 2-of-3 payout was accepted after the floor became 3-of-3");
  } catch (error) {
    console.log(
      `  2-signer payout rejected as expected: ${error instanceof Error ? error.message : error}`,
    );
  }

  console.log("\n8) Close the treasury (admin Close burns the NFT, balance to admin)");
  const closeTx = await closeTreasury(ctx, { signers: [ctx.wallet] });
  console.log(`  treasury closed: ${closeTx}`);
  const leftover = await ctx.provider.fetchAddressUTxOs(walletAddressFor(ctx.deployment));
  if (leftover.length > 0) {
    throw new Error(`Treasury still has ${leftover.length} UTxO(s) after close`);
  }
  console.log("  treasury address is empty (NFT burned)");

  console.log("\nDone. Receipts are at the auditor address:");
  console.log(`  ${parameters.auditorAddress}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
