"use client";

import { useCallback, useEffect, useState } from "react";

import { ROLES } from "@fiscus/core";

import { api, type RoleAssignment } from "@/lib/api";
import { short } from "@/components/widgets";

/** Tenant roles an owner can grant; the platform `operator` role is not one. */
const TENANT_ROLES = ROLES.filter((option) => option !== "operator");

/** Segregation of duties: an approver must not also prepare or execute. */
const SOD_CONFLICTS: Record<string, string[]> = {
  signer: ["treasurer", "payroll"],
  treasurer: ["signer"],
  payroll: ["signer"],
};

export default function RolesView({ tenantId }: { tenantId: string }) {
  const [assignments, setAssignments] = useState<RoleAssignment[]>([]);
  const [keyHash, setKeyHash] = useState("");
  const [role, setRole] = useState<string>(TENANT_ROLES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAssignments(await api.roles(tenantId));
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const assign = async () => {
    const value = keyHash.trim();
    if (!value) return;
    const existing = new Set(
      assignments
        .filter((assignment) => assignment.keyHash.toLowerCase() === value.toLowerCase())
        .map((assignment) => assignment.role),
    );
    if ((SOD_CONFLICTS[role] ?? []).some((conflict) => existing.has(conflict))) {
      setError(
        "Segregation of duties: an approver (signer) cannot also be treasurer or payroll.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.assignRole(tenantId, value, role);
      setKeyHash("");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (assignment: RoleAssignment) => {
    setBusy(true);
    setError(null);
    try {
      await api.revokeRole(tenantId, assignment.keyHash, assignment.role);
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <span className="eyebrow">Team · roles</span>
      <div className="row">
        <input
          className="grow"
          aria-label="Member payment key hash"
          placeholder="Payment key hash (56 hex)"
          value={keyHash}
          onChange={(event) => setKeyHash(event.target.value)}
        />
        <select
          aria-label="Role"
          value={role}
          onChange={(event) => setRole(event.target.value)}
        >
          {TENANT_ROLES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <button onClick={() => void assign()} disabled={busy || !keyHash.trim()}>
          {busy ? "Saving…" : "Assign role"}
        </button>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {assignments.length === 0 ? (
        <div className="empty">No roles assigned yet.</div>
      ) : (
        <ul className="directory-list">
          {assignments.map((assignment) => (
            <li className="directory-row" key={`${assignment.keyHash}:${assignment.role}`}>
              <div className="directory-main">
                <span className="directory-name">{assignment.role}</span>
                <span className="member-tags">
                  <em className="tag" title={assignment.keyHash}>
                    {short(assignment.keyHash, 10, 8)}
                  </em>
                </span>
              </div>
              <button
                className="secondary"
                onClick={() => void revoke(assignment)}
                disabled={busy}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
