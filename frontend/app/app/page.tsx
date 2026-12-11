"use client";

import Link from "next/link";

import { screenPath, sectionsFor } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";

export default function Home() {
  const { session } = useSession();
  if (!session) return null;

  const sections = sectionsFor(session.roles);

  return (
    <div>
      <h1>Home</h1>
      <p style={{ color: "#555" }}>
        Consolidated view for {session.roles.join(", ") || "your roles"}.
      </p>
      <div style={{ display: "grid", gap: 12, marginTop: 16 }}>
        {sections.map((screen) => (
          <section
            key={screen}
            style={{ border: "1px solid #e3e3e3", borderRadius: 8, padding: 16 }}
          >
            <h2 style={{ margin: 0, textTransform: "capitalize" }}>{screen}</h2>
            <Link href={screenPath(screen)}>Open →</Link>
          </section>
        ))}
      </div>
    </div>
  );
}
