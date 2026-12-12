"use client";

import { BrowserWallet } from "@meshsdk/core";
import type { Role } from "@fiscus/core";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { api } from "@/lib/api";
import { landingPath } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";
import { useWallet } from "@/lib/wallet";

export default function Login() {
  const { refresh } = useSession();
  const { connect: connectWallet } = useWallet();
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
      // Populate the shared wallet context too, or every screen would ask to
      // connect again after signing in from this page.
      const connection = await connectWallet(name);
      const { nonce } = await api.nonce();
      const signature = await connection.instance.signData(nonce, connection.address);
      const result = await api.login({ nonce, signature, address: connection.address });
      await refresh();
      router.push(landingPath(result.roles as Role[]));
    } catch (e) {
      const message = (e as Error).message;
      setError(
        /fetch|network|load failed/i.test(message)
          ? "Can't reach the platform backend. The workspace needs it (PostgreSQL, see README); the public treasury page and `just demo` work without it."
          : message,
      );
    } finally {
      setBusy(false);
    }
  }

  if (wallets.length === 0) {
    return (
      <div className="empty empty-spaced">
        No CIP-30 wallet detected. Install a Cardano wallet (e.g. Eternl) and
        reload this page.
      </div>
    );
  }

  return (
    <div className="login-list">
      <ul className="wallet-list">
        {wallets.map((w) => (
          <li key={w.name}>
            <button type="button" onClick={() => connect(w.name)} disabled={busy}>
              {busy ? "Connecting…" : `Sign in with ${w.name}`}
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">
        The workspace is served by the platform backend and needs PostgreSQL.
        Without it, the public treasury page and <code>just demo</code> still
        work; the operator console, approvals, billing and reports do not.
      </p>
      {error && (
        <p className="error small login-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
