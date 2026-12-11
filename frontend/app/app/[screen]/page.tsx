"use client";

import { useParams } from "next/navigation";

import { canSee, type ScreenKey } from "@/lib/auth/roles";
import { useSession } from "@/lib/auth/session";

export default function ScreenPage() {
  const { session } = useSession();
  const params = useParams<{ screen: string }>();
  if (!session) return null;

  const screen = params.screen as ScreenKey;
  if (!canSee(session.roles, screen)) {
    return <p>No access to this screen for your role.</p>;
  }

  return (
    <div>
      <h1 style={{ textTransform: "capitalize" }}>{screen}</h1>
      <p style={{ color: "#555" }}>
        This screen is scoped to your role. Its data widgets are wired in the next
        step.
      </p>
    </div>
  );
}
