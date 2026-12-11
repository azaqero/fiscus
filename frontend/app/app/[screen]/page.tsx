"use client";

import { useParams } from "next/navigation";

import ScreenView from "@/components/ScreenView";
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

  return <ScreenView screen={screen} />;
}
