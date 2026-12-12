"use client";

import { useState } from "react";
import { TxBuilder } from "@meshsdk/core";
import { walletCloseParts, walletScriptFor } from "@fiscus/core";

import type { Deployment } from "@/lib/deployment";
import { fetchTreasuryUtxo, makeProvider } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";
import { short } from "@/components/widgets";

/**
 * Close the treasury: spend the treasury UTxO with the Close redeemer, burn the
 * wallet NFT and return the balance to the admin (the payer). Admin-only on
 * chain; irreversible. Requires the admin wallet and a typed confirmation.
 */
export default function CloseTreasury({
  tenantName,
  deployment,
  providerUrl,
  onClosed,
}: {
  tenantName: string;
  deployment: Deployment;
  providerUrl: string;
  onClosed?: () => void;
}) {
  const { wallet } = useWallet();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const admin = deployment.parameters.admin;
  const isAdmin =
    Boolean(wallet?.keyHash) && wallet!.keyHash.toLowerCase() === admin.toLowerCase();
  const ready = confirm.trim() === tenantName && isAdmin;

  const close = async () => {
    if (!wallet || !ready) return;
    const instance = wallet.instance;
    setBusy(true);
    setError(null);
    try {
      const provider = makeProvider(providerUrl);
      const utxo = await fetchTreasuryUtxo(provider, deployment);
      if (!utxo) throw new Error("treasury UTxO not found (already closed?)");
      const tokenName = deployment.scripts.wallet?.tokenName;
      if (!tokenName) throw new Error("the deployment has no treasury token");
      const parts = walletCloseParts({
        script: walletScriptFor(deployment as never),
        walletTokenName: tokenName,
        walletUtxo: utxo,
        admin: { kind: "key", hash: admin } as never,
      });
      const builder = new TxBuilder({ network: deployment.network, provider });
      const built = await builder.build(parts, { payer: instance });
      await built.sign();
      await built.submit();
      setTxHash(built.txHash);
      onClosed?.();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="position">
      <span className="eyebrow">Danger zone · close treasury</span>
      <p className="hint">
        Burns the treasury NFT and returns the balance to the admin. This is
        <strong> irreversible</strong> and cannot be undone. Only the admin
        <span className="mono"> {short(admin, 8, 6)} </span>
        can sign it.
      </p>
      {!isAdmin && (
        <p className="hint">Connect the admin wallet to enable closing.</p>
      )}
      <div className="row">
        <input
          className="grow"
          aria-label="Confirm tenant name to close"
          placeholder={`Type "${tenantName}" to confirm`}
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          disabled={Boolean(txHash)}
        />
        <button
          className="secondary"
          onClick={() => void close()}
          disabled={busy || !ready || Boolean(txHash)}
        >
          {busy ? "Closing…" : "Close treasury"}
        </button>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {txHash && (
        <p className="hint" role="status">
          Treasury closed (tx {short(txHash, 10, 8)}). Archive the tenant from the operator
          console.
        </p>
      )}
    </section>
  );
}
