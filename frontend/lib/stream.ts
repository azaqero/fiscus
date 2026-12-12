"use client";

import {
  TxBuilder,
  deserializeDatum,
  type Asset,
  type BrowserWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  adaStreamDatum,
  lovelaceOf,
  nextSpendDatum,
  spendParts,
  spenderScriptsFor,
  vestingAddressFor,
  type Deployment,
  type StreamTerms,
} from "@fiscus/core";
import {
  assertLockValue,
  assertValidBundle,
  vestingDatumToData,
  type VestingDatum,
} from "@contracts-library/meshjs";

type Provider = NonNullable<ConstructorParameters<typeof TxBuilder>[0]["provider"]>;

function networkIdOf(deployment: Deployment): 0 | 1 {
  return deployment.network === "mainnet" ? 1 : 0;
}

/** Assets a stream bundle needs in its lock output (ADA floored to min-utxo). */
function streamAssets(datum: VestingDatum, minLovelace = 2_000_000n): Asset[] {
  const assets: Asset[] = datum.vesting.map((asset) => ({
    unit: asset.policyId === "" ? "lovelace" : asset.policyId + asset.assetName,
    quantity: asset.total.toString(),
  }));
  const ada = assets.find((asset) => asset.unit === "lovelace");
  if (!ada) assets.push({ unit: "lovelace", quantity: minLovelace.toString() });
  else if (BigInt(ada.quantity) < minLovelace) ada.quantity = minLovelace.toString();
  return assets;
}

/** The treasury continuation value after paying `outflow` (bundle + fee). */
function changeAfter(utxo: UTxO, outflow: Asset[]): Asset[] {
  const balance = new Map<string, bigint>();
  for (const asset of utxo.output.amount) balance.set(asset.unit, BigInt(asset.quantity));
  for (const asset of outflow) {
    const next = (balance.get(asset.unit) ?? 0n) - BigInt(asset.quantity);
    if (next < 0n) throw new Error(`Not enough ${asset.unit} in the treasury to fund the stream`);
    balance.set(asset.unit, next);
  }
  return [...balance.entries()]
    .filter(([, quantity]) => quantity > 0n)
    .map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));
}

export interface BuildStreamInput {
  deployment: Deployment;
  provider: Provider;
  payer: BrowserWallet;
  walletUtxo: UTxO;
  settingsUtxo: UTxO;
  terms: StreamTerms;
  /** Receipt category: `payroll` for a salary, `grant` for a native grant. */
  category: string;
  /** Exactly `threshold` member key hashes; the transaction's required signers. */
  signers: string[];
}

export interface BuiltStream {
  tx: string;
  txHash: string;
  validUntil: number;
}

/**
 * Build the treasury spend that funds a vesting stream, unsigned. The payout
 * output lands on the vesting script with the stream's inline datum, so it
 * counts toward the cap and mints a receipt (ADR-0007). The connected wallet is
 * only the collateral/payer; fee is stabilised the same way the CLI does it.
 */
export async function buildStreamTx(input: BuildStreamInput): Promise<BuiltStream> {
  const { deployment, provider, payer, walletUtxo, settingsUtxo } = input;
  const vestingAddress = vestingAddressFor(networkIdOf(deployment));
  if (!deployment.parameters.allowlist.includes(vestingAddress)) {
    throw new Error(
      `The vesting address is not in the treasury allowlist, so a stream cannot be funded from it.`,
    );
  }

  const datum = adaStreamDatum(input.terms);
  assertValidBundle(datum.vesting);
  const payout = streamAssets(datum);
  assertLockValue(datum, payout, { minLovelace: 2_000_000n });
  const payoutLovelace = BigInt(payout.find((asset) => asset.unit === "lovelace")!.quantity);

  const scripts = spenderScriptsFor(deployment);
  const interval = deployment.parameters.intervalMs;
  const now = Date.now();
  const bucketStart = Math.floor(now / interval) * interval;
  const bucketEnd = bucketStart + interval;
  const validFrom = Math.max(bucketStart, now - 15_000);
  const validUntil = bucketEnd - 1;

  const rawDatum = walletUtxo.output.plutusData;
  if (!rawDatum) throw new Error("The treasury UTxO has no inline datum");
  const currentDatum = deserializeDatum(rawDatum);

  let fee = 300_000n;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const outflow: Asset[] = [
      ...payout.map((asset) => ({ ...asset })),
      { unit: "lovelace", quantity: fee.toString() },
    ];
    const datumNext = nextSpendDatum({
      currentDatum,
      periodLimitScriptHash: scripts.periodLimitHash,
      spendLovelace: payoutLovelace + fee,
      validFrom,
      intervalMs: interval,
    });

    const parts = spendParts({
      deployment,
      walletUtxo,
      settingsUtxo,
      datum: datumNext,
      payoutAddress: vestingAddress,
      payoutAmount: payout,
      payoutDatum: vestingDatumToData(datum),
      changeAmount: changeAfter(walletUtxo, outflow),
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
