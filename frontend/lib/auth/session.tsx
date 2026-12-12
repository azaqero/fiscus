"use client";

import type { Role } from "@fiscus/core";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

import { api } from "@/lib/api";

export interface TenantSummary {
  id: string;
  name: string;
  roles: Role[];
}

export interface Session {
  keyHash: string;
  kind: "operator" | "user";
  roles: Role[];
  activeTenant: string | null;
  billingOnly?: boolean;
  tenants: TenantSummary[];
}

interface SessionContextValue {
  session: Session | null;
  loading: boolean;
  refresh: () => Promise<void>;
  switchTenant: (tenantId: string) => Promise<Role[]>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue>({
  session: null,
  loading: true,
  refresh: async () => {},
  switchTenant: async () => [],
  logout: async () => {},
});

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const me = await api.me();
      setSession({
        keyHash: me.keyHash,
        kind: me.kind,
        roles: me.roles as Role[],
        activeTenant: me.activeTenant,
        billingOnly: me.billingOnly,
        tenants: me.tenants.map((t) => ({ ...t, roles: t.roles as Role[] })),
      });
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const switchTenant = useCallback(async (tenantId: string) => {
    const result = await api.switchTenant(tenantId);
    const roles = result.roles as Role[];
    setSession((current) =>
      current
        ? {
            ...current,
            activeTenant: result.activeTenant,
            roles,
            billingOnly: result.billingOnly,
            tenants: current.tenants.map((t) =>
              t.id === result.activeTenant ? { ...t, roles } : t,
            ),
          }
        : current,
    );
    return roles;
  }, []);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {});
    setSession(null);
  }, []);

  return (
    <SessionContext.Provider value={{ session, loading, refresh, switchTenant, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  return useContext(SessionContext);
}
