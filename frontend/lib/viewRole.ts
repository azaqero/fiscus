// The public surface (`/`, ProductApp) infers a view role from the deployment
// record and the connected wallet. The workspace (`/app`) uses the backend RBAC
// instead. Keep this inference pure and tested so the two do not silently
// diverge: it is presentation only, never authorization.
export type ViewRole = "treasury" | "auditor" | "beneficiary" | "visitor";

export interface ViewRoles {
  member: boolean;
  admin: boolean;
  auditor: boolean;
  beneficiary: boolean;
}

export interface ViewRoleInput {
  keyHash: string | null;
  address: string | null;
  streamCount: number;
  parameters: {
    members: string[];
    admin: string;
    auditor: string;
    auditorAddress: string;
  } | null;
}

export const NO_VIEW_ROLES: ViewRoles = {
  member: false,
  admin: false,
  auditor: false,
  beneficiary: false,
};

export function viewRolesFor({
  keyHash,
  address,
  streamCount,
  parameters,
}: ViewRoleInput): ViewRoles {
  if (!keyHash || !parameters) return NO_VIEW_ROLES;
  return {
    member: parameters.members.includes(keyHash),
    admin: keyHash === parameters.admin,
    auditor:
      keyHash === parameters.auditor ||
      (address !== null && address === parameters.auditorAddress),
    beneficiary: streamCount > 0,
  };
}

/** Highest-precedence view role: auditor, then treasury, then beneficiary. */
export function inferViewRole(keyHash: string | null, roles: ViewRoles): ViewRole {
  if (!keyHash) return "visitor";
  if (roles.auditor) return "auditor";
  if (roles.member || roles.admin) return "treasury";
  if (roles.beneficiary) return "beneficiary";
  return "visitor";
}
