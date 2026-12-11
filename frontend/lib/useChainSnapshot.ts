"use client";

import type { Asset } from "@meshsdk/core";
import type { PeriodUsage } from "@fiscus/core";
import { useCallback, useEffect, useState } from "react";

import {
  assertProviderReachable,
  fetchAuditorReceipts,
  fetchTreasuryBalance,
  fetchTreasuryUtxo,
  fetchVestingStreams,
  loadProviderUrl,
  makeProvider,
  readPeriodUsage,
  saveProviderUrl,
  type ReceiptView,
  type VestingStream,
} from "@/lib/chain";
import type { Deployment } from "@/lib/deployment";

export interface ChainSnapshot {
  balance: Asset[];
  usage: PeriodUsage | null;
  receipts: ReceiptView[];
  streams: VestingStream[];
}

const EMPTY: ChainSnapshot = { balance: [], usage: null, receipts: [], streams: [] };

/**
 * Read the active tenant's on-chain state with the shared `lib/chain` API.
 * The provider URL lives in localStorage (never in the bundle). Streams are
 * read from the global vesting address; callers scope them by tenant/beneficiary.
 */
export function useChainSnapshot(deployment: Deployment | null) {
  const [providerUrl, setProviderUrl] = useState("");
  const [snapshot, setSnapshot] = useState<ChainSnapshot>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setProviderUrl(loadProviderUrl());
  }, []);

  const refresh = useCallback(async () => {
    if (!deployment || !providerUrl) return;
    setLoading(true);
    setError(null);
    try {
      const provider = makeProvider(providerUrl);
      await assertProviderReachable(provider, providerUrl);
      const address = deployment.scripts.wallet?.address ?? "";
      const [balance, utxo, receipts, streams] = await Promise.all([
        address ? fetchTreasuryBalance(provider, address) : Promise.resolve<Asset[]>([]),
        fetchTreasuryUtxo(provider, deployment),
        fetchAuditorReceipts(provider, deployment),
        fetchVestingStreams(provider, deployment),
      ]);
      setSnapshot({
        balance,
        usage: utxo ? readPeriodUsage(utxo, deployment, Date.now()) : null,
        receipts,
        streams,
      });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, [deployment, providerUrl]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const saveProvider = useCallback(
    (url: string) => {
      const trimmed = url.trim();
      saveProviderUrl(trimmed);
      setProviderUrl(trimmed);
    },
    [],
  );

  return {
    providerUrl,
    setProviderUrl,
    saveProvider,
    refresh,
    loading,
    error,
    ...snapshot,
  };
}
