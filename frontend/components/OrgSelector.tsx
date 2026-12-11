"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { landingPath } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";

/**
 * Active-tenant switcher. The backend session decides which workspace the
 * chain widgets and reports read; multiple memberships show the selector.
 */
export default function OrgSelector() {
  const { session, switchTenant } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  if (!session || session.tenants.length <= 1) return null;

  async function change(tenantId: string) {
    setBusy(true);
    try {
      const roles = await switchTenant(tenantId);
      router.push(landingPath(roles));
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
      Workspace
      <select
        value={session.activeTenant ?? ""}
        disabled={busy}
        onChange={(event) => void change(event.target.value)}
      >
        {session.tenants.map((tenant) => (
          <option key={tenant.id} value={tenant.id}>
            {tenant.name} · {tenant.roles.join(", ")}
          </option>
        ))}
      </select>
    </label>
  );
}
