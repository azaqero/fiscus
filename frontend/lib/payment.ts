"use client";

import {
  TxBuilder,
  deserializeDatum,
  type Asset,
  type BrowserWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  lovelaceOf,
  nextSpendDatum,
  settingsAddressFor,
  spendParts,
  spenderScriptsFor,
  type Deployment,
} from "@fiscus/core";

type Provider = NonNullable<ConstructorParameters<typeof TxBuilder>[0]["provider"]>;

/**
 * The live settings UTxO. Find it by address and settings token, like the CLI:
 * the deployment seed may be stale after an onboarding step updates settings.
 */
export async function fetchSettingsUtxo(
  provider: Provider,
  deployment: Deployment,
): Promise<UTxO> {
  const settings = deployment.scripts.settings;
  if (!settings) throw new Error("Deployment has no settings script");
  const unit = settings.policyId + settings.tokenName;
  const utxos = await provider.fetchAddressUTxOs(settingsAddressFor(deployment));
  const match = utxos.find((u) =>
    u.output.amount.some((asset) => asset.unit === unit && asset.quantity !== "0"),
  );
  if (!match) throw new Error("settings UTxO not found");
  return match;
}

function changeAssets(utxo: UTxO, adaOut: bigint): Asset[] {
  const inputLovelace = lovelaceOf(utxo);
  const result: Asset[] = [
    { unit: "lovelace", quantity: (inputLovelace - adaOut).toString() },
  ];
  for (const asset of utxo.output.amount) {
    if (asset.unit === "lovelace") continue;
    result.push({ unit: asset.unit, quantity: asset.quantity });
  }
  return result;
}

export interface BuildPaymentInput {
  deployment: Deployment;
  provider: Provider;
  payer: BrowserWallet;
  walletUtxo: UTxO;
  settingsUtxo: UTxO;
  payee: string;
  lovelace: bigint;
  category: string;
  /** Exactly `threshold` member key hashes; the transaction's required signers. */
  signers: string[];
}

export interface BuiltPayment {
  tx: string;
  txHash: string;
  validUntil: number;
}

/**
 * Build the treasury payout, unsigned. The transaction spends the treasury
 * UTxO and pays `payee`; the connected wallet is only the collateral/payer.
 * Fee is stabilised the same way the CLI does it.
 */
export async function buildPaymentTx(input: BuildPaymentInput): Promise<BuiltPayment> {
  const { deployment, provider, payer, walletUtxo, settingsUtxo } = input;
  const scripts = spenderScriptsFor(deployment);
  const interval = deployment.parameters.intervalMs;
  const now = Date.now();
  const bucketStart = Math.floor(now / interval) * interval;
  const bucketEnd = bucketStart + interval;
  const validFrom = Math.max(bucketStart, now - 15_000);
  const validUntil = bucketEnd - 1;
  const inputLovelace = lovelaceOf(walletUtxo);

  const raw = walletUtxo.output.plutusData;
  if (!raw) throw new Error("The treasury UTxO has no inline datum");
  const currentDatum = deserializeDatum(raw);

  let fee = 300_000n;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const changeLovelace = inputLovelace - input.lovelace - fee;
    if (changeLovelace <= 0n) throw new Error("Not enough lovelace for payout plus fee");

    const datum = nextSpendDatum({
      currentDatum,
      periodLimitScriptHash: scripts.periodLimitHash,
      spendLovelace: input.lovelace + fee,
      validFrom,
      intervalMs: interval,
    });

    const parts = spendParts({
      deployment,
      walletUtxo,
      settingsUtxo,
      datum,
      payoutAddress: input.payee,
      payoutAmount: [{ unit: "lovelace", quantity: input.lovelace.toString() }],
      changeAmount: changeAssets(walletUtxo, input.lovelace + fee),
      signers: input.signers,
      validFrom,
      validUntil,
      category: input.category,
    });

    const builder = new TxBuilder({ network: deployment.network, provider });
    const built = await builder.build(parts, { payer });
    const realFee = BigInt(built.fee as unknown as string | number | bigint);
    if (realFee === fee) return { tx: built.tx, txHash: built.txHash, validUntil };
    fee = realFee;
  }
  throw new Error("The fee did not stabilise");
}
