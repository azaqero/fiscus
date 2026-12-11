"use client";

import { BrowserWallet } from "@meshsdk/core";
import type { Role } from "@fiscus/core";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { api } from "@/lib/api";
import { landingPath } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";

export default function Login() {
  const { refresh } = useSession();
  const router = useRouter();
  const [wallets, setWallets] = useState<{ name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      setWallets(BrowserWallet.getInstalledWallets());
    } catch {
      setWallets([]);
    }
  }, []);

  async function connect(name: string) {
    setBusy(true);
    setError(null);
    try {
      const wallet = await BrowserWallet.enable(name);
      const address = await wallet.getChangeAddress();
      const { nonce } = await api.nonce();
      const signature = await wallet.signData(address, nonce);
      const result = await api.login({ nonce, signature, address });
      await refresh();
      router.push(landingPath(result.roles as Role[]));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ maxWidth: 360 }}>
      {wallets.length === 0 ? (
        <p>No CIP-30 wallet detected. Install a Cardano wallet (e.g. Eternl).</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
          {wallets.map((w) => (
            <li key={w.name}>
              <button
                type="button"
                onClick={() => connect(w.name)}
                disabled={busy}
                style={{ width: "100%", padding: "10px 12px", cursor: "pointer" }}
              >
                {busy ? "Connecting…" : `Sign in with ${w.name}`}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p style={{ color: "#b00", marginTop: 12 }}>{error}</p>}
    </div>
  );
}
