"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import OrgSelector from "@/components/OrgSelector";
import { screenPath, sectionsFor } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { session, loading } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !session) router.replace("/login");
  }, [loading, session, router]);

  if (loading) return <p style={{ padding: 24 }}>Loading…</p>;
  if (!session) return null;

  const sections = sectionsFor(session.roles);

  return (
    <div style={{ display: "flex", minHeight: "100vh" }}>
      <nav
        style={{
          width: 210,
          padding: 16,
          borderRight: "1px solid #e3e3e3",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <Link href="/app" style={{ fontWeight: 700, marginBottom: 8 }}>
          fiscus
        </Link>
        <OrgSelector />
        <Link href="/app" style={{ color: "#666" }}>
          Home
        </Link>
        {sections.map((screen) => (
          <Link key={screen} href={screenPath(screen)} style={{ textTransform: "capitalize" }}>
            {screen}
          </Link>
        ))}
        <div style={{ marginTop: "auto", fontSize: 12, color: "#666" }}>
          <div>{session.tenants.find((t) => t.id === session.activeTenant)?.name ?? "no workspace"}</div>
          <div>
            {session.kind} · {session.roles.join(", ") || "no roles"}
          </div>
        </div>
      </nav>
      <main style={{ flex: 1, padding: 24 }}>{children}</main>
    </div>
  );
}
