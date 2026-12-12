"use client";

import { useCallback, useEffect, useState } from "react";

import { api, type Tenant } from "@/lib/api";
import { short } from "@/components/widgets";
import ProvisionPanel from "@/components/ProvisionPanel";
import BillingAdmin, { TenantBillingPanel } from "@/components/BillingAdmin";

const NETWORKS = ["preview", "preprod", "mainnet"] as const;

export default function OperatorConsole() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [provisionId, setProvisionId] = useState<string | null>(null);
  const [billingId, setBillingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [network, setNetwork] = useState<string>("preprod");
  const [ownerKeyHash, setOwnerKeyHash] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await api.tenants();
      setTenants(rows);
      setDrafts(Object.fromEntries(rows.map((row) => [row.id, row.name])));
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!name.trim() || !ownerKeyHash.trim()) return;
    setCreating(true);
    setError(null);
    try {
      await api.createTenant({
        name: name.trim(),
        network,
        ownerKeyHash: ownerKeyHash.trim(),
      });
      setName("");
      setOwnerKeyHash("");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const run = async (
    tenant: Tenant,
    action: "rename" | "suspend" | "unsuspend" | "archive",
  ) => {
    setBusyId(tenant.id);
    setError(null);
    try {
      if (action === "rename") {
        const next = (drafts[tenant.id] ?? "").trim();
        if (!next || next === tenant.name) return;
        await api.renameTenant(tenant.id, next);
      } else if (action === "suspend") {
        await api.suspendTenant(tenant.id);
      } else if (action === "unsuspend") {
        await api.unsuspendTenant(tenant.id);
      } else {
        await api.archiveTenant(tenant.id);
      }
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section>
      <div className="position">
        <span className="eyebrow">Provision a workspace</span>
        <p className="hint">
          Creates the tenant record (name, network, owner). On-chain provisioning runs
          next through the platform API.
        </p>
        <div className="row">
          <input
            className="grow"
            aria-label="Tenant name"
            placeholder="tenant name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <select
            aria-label="Network"
            value={network}
            onChange={(event) => setNetwork(event.target.value)}
          >
            {NETWORKS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <input
            className="grow"
            aria-label="Owner payment key hash"
            placeholder="owner key hash (56 hex)"
            value={ownerKeyHash}
            onChange={(event) => setOwnerKeyHash(event.target.value)}
          />
          <button onClick={() => void create()} disabled={creating || !name.trim() || !ownerKeyHash.trim()}>
            {creating ? "Creating…" : "Create tenant"}
          </button>
        </div>
      </div>

      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}

      {tenants.length === 0 ? (
        <div className="empty">No tenants yet. Provision the first workspace above.</div>
      ) : (
        <ul className="directory-list">
          {tenants.map((tenant) => {
            const draft = drafts[tenant.id] ?? tenant.name;
            const changed = draft.trim() !== tenant.name;
            const archived = tenant.status === "archived";
            const suspended = tenant.status === "suspended";
            return (
              <li className="directory-item" key={tenant.id}>
                <div className="directory-row">
                  <div className="directory-main">
                    <input
                      className="grow"
                      aria-label={`Name for ${tenant.name}`}
                      value={draft}
                      onChange={(event) =>
                        setDrafts((current) => ({ ...current, [tenant.id]: event.target.value }))
                      }
                    />
                    <span className="muted small">{tenant.network}</span>
                    <span className={`chip ${archived ? "" : suspended ? "warn" : "on"}`}>
                      {tenant.status}
                    </span>
                    <span className={`chip ${tenant.provisioned ? "on" : ""}`}>
                      {tenant.provisioned ? "provisioned" : "not provisioned"}
                    </span>
                    <em className="tag" title={tenant.ownerKeyHash}>
                      owner {short(tenant.ownerKeyHash, 6, 6)}
                    </em>
                  </div>
                  <div className="row directory-row-actions">
                    <button
                      className="secondary"
                      onClick={() => void run(tenant, "rename")}
                      disabled={!changed || busyId === tenant.id}
                    >
                      Save
                    </button>
                    {!archived && !suspended && !tenant.provisioned && (
                      <button
                        className="secondary"
                        onClick={() =>
                          setProvisionId((current) => (current === tenant.id ? null : tenant.id))
                        }
                      >
                        {provisionId === tenant.id ? "Close" : "Provision"}
                      </button>
                    )}
                    <button
                      className="secondary"
                      onClick={() =>
                        setBillingId((current) => (current === tenant.id ? null : tenant.id))
                      }
                    >
                      {billingId === tenant.id ? "Close billing" : "Billing"}
                    </button>
                    {!archived && !suspended && (
                      <button
                        className="secondary"
                        onClick={() => void run(tenant, "suspend")}
                        disabled={busyId === tenant.id}
                      >
                        Suspend
                      </button>
                    )}
                    {!archived && suspended && (
                      <button
                        className="secondary"
                        onClick={() => void run(tenant, "unsuspend")}
                        disabled={busyId === tenant.id}
                      >
                        Reactivate
                      </button>
                    )}
                    {!archived && (
                      <button
                        className="secondary"
                        onClick={() => void run(tenant, "archive")}
                        disabled={busyId === tenant.id}
                      >
                        Archive
                      </button>
                    )}
                  </div>
                </div>
                {provisionId === tenant.id && <ProvisionPanel tenant={tenant} />}
                {billingId === tenant.id && <TenantBillingPanel tenantId={tenant.id} />}
              </li>
            );
          })}
        </ul>
      )}

      <BillingAdmin />
    </section>
  );
}
