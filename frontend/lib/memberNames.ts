import { resolvePaymentKeyHash } from "@meshsdk/core";

import { api } from "@/lib/api";
import { short } from "@/components/widgets";

/**
 * Member names come from the tenant directory. Names are display data, not
 * authorization: a key hash with no directory entry falls back to its short
 * form.
 */
export async function memberNames(
  tenantId: string,
  keyHashes: string[],
): Promise<Record<string, string>> {
  const wanted = new Set(keyHashes.map((keyHash) => keyHash.toLowerCase()));
  const names: Record<string, string> = {};
  try {
    const people = await api.directory(tenantId);
    for (const person of people) {
      for (const entry of person.addresses) {
        try {
          const keyHash = resolvePaymentKeyHash(entry.address).toLowerCase();
          if (wanted.has(keyHash) && !names[keyHash]) names[keyHash] = person.displayName;
        } catch {
          // Non-payment addresses have no key hash; ignore them.
        }
      }
    }
  } catch {
    // Best-effort: keep the hashes.
  }
  return names;
}

export function memberLabel(keyHash: string, names: Record<string, string>): string {
  return names[keyHash.toLowerCase()] ?? short(keyHash, 6, 4);
}
