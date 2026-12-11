"use client";

import Link from "next/link";

import { useSession } from "@/lib/auth/session";

/**
 * The call to action must match the real auth state: a signed-in visitor goes to
 * the shell, everyone else is sent to sign in. See ADR-0013.
 */
export default function WorkspaceLink({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const { session } = useSession();

  if (session) {
    return (
      <Link className={className} href="/app">
        {compact ? "Workspace" : "Go to your workspace →"}
      </Link>
    );
  }

  return (
    <Link className={className} href="/login">
      {compact ? "Sign in" : "Sign in to your workspace →"}
    </Link>
  );
}
