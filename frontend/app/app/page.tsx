"use client";

import Link from "next/link";

import { SCREEN_META, screenGroups, screenPath } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";

export default function Home() {
  const { session } = useSession();
  if (!session) return null;

  const groups = screenGroups(session.roles);
  const tenant = session.tenants.find((t) => t.id === session.activeTenant) ?? null;

  return (
    <div className="app">
      <header className="page-head">
        <span className="eyebrow">Overview</span>
        <h1 className="page-title">{tenant ? tenant.name : "Your workspace"}</h1>
        <p className="page-sub">
          Everything you can act on, grouped by what it is for. Open one card to
          continue.
        </p>
      </header>

      {groups.map(({ group, screens }) => (
        <section className="home-group" key={group} aria-labelledby={`group-${group}`}>
          <h2 className="group-title" id={`group-${group}`}>
            {group}
          </h2>
          <div className="home-grid">
            {screens.map((screen) => {
              const meta = SCREEN_META[screen];
              return (
                <Link key={screen} href={screenPath(screen)} className="home-card">
                  <span className="home-card-label">{meta.label}</span>
                  <span className="home-card-desc">{meta.oneLiner}</span>
                  <span className="home-card-verb">{meta.verb} →</span>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
