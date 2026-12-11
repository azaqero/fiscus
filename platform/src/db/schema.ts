// Platform database schema (PostgreSQL). Idempotent DDL applied on startup.
// App generates UUIDs; timestamps are TIMESTAMPTZ.

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS operators (
  id TEXT PRIMARY KEY,
  wallet_key_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  network TEXT NOT NULL,
  owner_key_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  deployment_path TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  status_actor TEXT,
  status_at TIMESTAMPTZ,
  closed_on_chain_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS role_assignments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_key_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL,
  UNIQUE (tenant_id, subject_key_hash, role)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  meta_json TEXT,
  at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS directory_people (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  email TEXT,
  entity TEXT,
  department TEXT,
  role_hint TEXT,
  created_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS directory_addresses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES directory_people(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  network TEXT,
  label TEXT,
  UNIQUE (tenant_id, address)
);

CREATE INDEX IF NOT EXISTS idx_role_assignments_subject
  ON role_assignments (tenant_id, subject_key_hash);
CREATE INDEX IF NOT EXISTS idx_directory_people_tenant
  ON directory_people (tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_tenant
  ON audit_log (tenant_id, at);

CREATE TABLE IF NOT EXISTS chain_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  output_index INTEGER NOT NULL,
  kind TEXT NOT NULL,
  address TEXT,
  category TEXT,
  amount TEXT NOT NULL,
  asset_unit TEXT NOT NULL,
  slot INTEGER,
  block_time TIMESTAMPTZ,
  source TEXT NOT NULL DEFAULT 'chain',
  last_synced_at TIMESTAMPTZ NOT NULL,
  UNIQUE (tenant_id, tx_hash, output_index)
);

CREATE TABLE IF NOT EXISTS cache_state (
  tenant_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT,
  slot INTEGER,
  last_synced_at TIMESTAMPTZ NOT NULL,
  ttl_ms INTEGER,
  PRIMARY KEY (tenant_id, key)
);

CREATE INDEX IF NOT EXISTS idx_chain_events_tenant
  ON chain_events (tenant_id, slot);
`;

export interface OperatorRow {
  id: string;
  wallet_key_hash: string;
  role: string;
  active: boolean;
  created_at: string | Date;
}

export interface TenantRow {
  id: string;
  name: string;
  network: string;
  owner_key_hash: string;
  status: "active" | "suspended" | "archived";
  deployment_path: string | null;
  created_at: string | Date;
  status_actor: string | null;
  status_at: string | Date | null;
  closed_on_chain_at: string | Date | null;
}

export interface RoleAssignmentRow {
  id: string;
  tenant_id: string;
  subject_key_hash: string;
  role: string;
  granted_by: string;
  granted_at: string | Date;
}

export interface AuditLogRow {
  id: string;
  tenant_id: string | null;
  actor: string;
  action: string;
  target: string | null;
  meta_json: string | null;
  at: string | Date;
}

export interface DirectoryPersonRow {
  id: string;
  tenant_id: string;
  display_name: string;
  email: string | null;
  entity: string | null;
  department: string | null;
  role_hint: string | null;
  created_by: string | null;
  updated_at: string | Date;
}

export interface DirectoryAddressRow {
  id: string;
  tenant_id: string;
  person_id: string;
  address: string;
  network: string | null;
  label: string | null;
}
