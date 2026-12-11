"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import OrgSelector from "@/components/OrgSelector";
import { SCREEN_META, screenGroups, screenPath } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";
import { useWallet } from "@/lib/wallet";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { session, loading, logout } = useSession();
  const { disconnect } = useWallet();
  const router = useRouter();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!loading && !session) router.replace("/login");
  }, [loading, session, router]);

  if (loading) {
    return (
      <div className="loading-screen" role="status">
        Loading your workspace…
      </div>
    );
  }
  if (!session) return null;

  const groups = screenGroups(session.roles);
  const tenant = session.tenants.find((t) => t.id === session.activeTenant) ?? null;

  async function signOut() {
    setSigningOut(true);
    await logout();
    disconnect();
    router.replace("/login");
  }

  return (
    <div className="app-shell">
      <aside className="rail">
        <Link href="/app" className="rail-brand">
          <span className="logo">FISCUS</span>
          <span className="logo-sub">treasury control room</span>
        </Link>

        <OrgSelector />

        <nav aria-label="Workspace">
          <Link
            href="/app"
            className="rail-link"
            aria-current={pathname === "/app" ? "page" : undefined}
          >
            Overview
          </Link>
          {groups.map(({ group, screens }) => (
            <div className="rail-group" key={group}>
              <span className="rail-group-title">{group}</span>
              {screens.map((screen) => (
                <Link
                  key={screen}
                  href={screenPath(screen)}
                  className="rail-link"
                  aria-current={pathname === screenPath(screen) ? "page" : undefined}
                >
                  {SCREEN_META[screen].label}
                </Link>
              ))}
            </div>
          ))}
        </nav>

        <div className="rail-foot">
          <div className="rail-user">
            <span className="eyebrow">{tenant?.name ?? "No workspace"}</span>
            <span className="small muted">
              {session.roles.join(" · ") || "no roles"}
            </span>
          </div>
          <button className="ghost" onClick={() => void signOut()} disabled={signingOut}>
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>

      <main className="main-col">{children}</main>
    </div>
  );
}
