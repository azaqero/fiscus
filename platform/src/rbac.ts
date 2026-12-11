import { hasCapability, type Capability, type Role } from "@fiscus/core";

/** Capability check used by route guards. Additive across a user's roles. */
export function requireCapability(roles: Role[], capability: Capability): boolean {
  return hasCapability(roles, capability);
}
