"use client";

import WorkspaceLink from "@/components/WorkspaceLink";
import { useSession } from "@/lib/auth/session";

/**
 * One entry point for the wallet, three states (ADR-0013):
 *   - signed in        -> link to the workspace
 *   - connected only   -> sign in in place (signData + login) and enter
 *   - not connected    -> connect first
 * The second wallet prompt only appears when the user asks for the workspace.
 */
export default function WalletAuthAction({
  className,
  compact = false,
  connected,
  available,
  busy,
  onConnect,
  onEnter,
}: {
  className?: string;
  compact?: boolean;
  connected: boolean;
  available: boolean;
  busy: boolean;
  onConnect: () => void;
  onEnter: () => void;
}) {
  const { session } = useSession();

  if (session) return <WorkspaceLink className={className} compact={compact} />;
  if (!connected) {
    if (!available) return null;
    return (
      <button className={className} onClick={onConnect} disabled={busy}>
        {busy ? "Connecting…" : "Connect wallet"}
      </button>
    );
  }
  return (
    <button className={className} onClick={onEnter} disabled={busy}>
      {busy ? "Signing in…" : "Enter workspace"}
    </button>
  );
}
