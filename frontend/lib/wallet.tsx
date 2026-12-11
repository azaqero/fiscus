"use client";

import { BrowserWallet, resolvePaymentKeyHash } from "@meshsdk/core";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

/**
 * One CIP-30 connection for the whole app. A connection is a browser-tab
 * permission, not a session: it must survive route changes inside `/app`, or
 * every screen would ask to connect again.
 *
 * On load we try to restore the last wallet. Wallets that already authorized
 * this site usually reconnect without a prompt; if the restore fails the UI
 * falls back to the connect button and says so.
 */
export interface WalletConnection {
  name: string;
  address: string;
  keyHash: string;
  instance: BrowserWallet;
}

interface WalletContextValue {
  wallet: WalletConnection | null;
  installed: { name: string }[];
  reconnecting: boolean;
  reconnectFailed: string | null;
  connect: (name: string) => Promise<WalletConnection>;
  disconnect: () => void;
}

const STORAGE_KEY = "fiscus.wallet.name";

const WalletContext = createContext<WalletContextValue>({
  wallet: null,
  installed: [],
  reconnecting: false,
  reconnectFailed: null,
  connect: async () => {
    throw new Error("WalletProvider is missing");
  },
  disconnect: () => {},
});

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [wallet, setWallet] = useState<WalletConnection | null>(null);
  const [installed, setInstalled] = useState<{ name: string }[]>([]);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectFailed, setReconnectFailed] = useState<string | null>(null);

  useEffect(() => {
    try {
      setInstalled(BrowserWallet.getInstalledWallets().map((w) => ({ name: w.name })));
    } catch {
      setInstalled([]);
    }

    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) return;

    let active = true;
    setReconnecting(true);
    BrowserWallet.enable(saved)
      .then(async (instance) => {
        if (!active) return;
        const address = await instance.getChangeAddress();
        if (!active) return;
        setWallet({
          name: saved,
          address,
          keyHash: resolvePaymentKeyHash(address),
          instance,
        });
        setReconnectFailed(null);
      })
      .catch(() => {
        if (active) setReconnectFailed(saved);
      })
      .finally(() => {
        if (active) setReconnecting(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const connect = useCallback(
    async (name: string) => {
      if (wallet?.name === name) return wallet;
      const instance = await BrowserWallet.enable(name);
      const address = await instance.getChangeAddress();
      const connection: WalletConnection = {
        name,
        address,
        keyHash: resolvePaymentKeyHash(address),
        instance,
      };
      window.localStorage.setItem(STORAGE_KEY, name);
      setWallet(connection);
      setReconnectFailed(null);
      return connection;
    },
    [wallet],
  );

  const disconnect = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    setWallet(null);
    setReconnectFailed(null);
  }, []);

  return (
    <WalletContext.Provider
      value={{ wallet, installed, reconnecting, reconnectFailed, connect, disconnect }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  return useContext(WalletContext);
}
