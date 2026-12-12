// PostgreSQL schema (Drizzle ORM). Source of truth for typed queries and for
// drizzle-kit migrations (src/db/migrations). Timestamps are stored as ISO
// strings to keep the app layer string-based.

import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

export const operators = pgTable("operators", {
  id: text("id").primaryKey(),
  walletKeyHash: text("wallet_key_hash").notNull().unique(),
  role: text("role").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull(),
});

export const tenants = pgTable("tenants", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  network: text("network").notNull(),
  ownerKeyHash: text("owner_key_hash").notNull(),
  status: text("status").notNull().default("active"),
  deploymentPath: text("deployment_path"),
  createdAt: ts("created_at").notNull(),
  statusActor: text("status_actor"),
  statusAt: ts("status_at"),
  closedOnChainAt: ts("closed_on_chain_at"),
});

export const roleAssignments = pgTable(
  "role_assignments",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    subjectKeyHash: text("subject_key_hash").notNull(),
    role: text("role").notNull(),
    grantedBy: text("granted_by").notNull(),
    grantedAt: ts("granted_at").notNull(),
  },
  (t) => [
    uniqueIndex("role_assignments_tenant_subject_role").on(t.tenantId, t.subjectKeyHash, t.role),
    index("idx_role_assignments_subject").on(t.tenantId, t.subjectKeyHash),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id"),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    target: text("target"),
    metaJson: text("meta_json"),
    at: ts("at").notNull(),
  },
  (t) => [index("idx_audit_log_tenant").on(t.tenantId, t.at)],
);

export const directoryPeople = pgTable(
  "directory_people",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    displayName: text("display_name").notNull(),
    email: text("email"),
    entity: text("entity"),
    department: text("department"),
    roleHint: text("role_hint"),
    createdBy: text("created_by"),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [index("idx_directory_people_tenant").on(t.tenantId)],
);

export const directoryAddresses = pgTable(
  "directory_addresses",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => directoryPeople.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    network: text("network"),
    label: text("label"),
  },
  (t) => [uniqueIndex("directory_addresses_tenant_address").on(t.tenantId, t.address)],
);

export const chainEvents = pgTable(
  "chain_events",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    txHash: text("tx_hash").notNull(),
    outputIndex: integer("output_index").notNull(),
    kind: text("kind").notNull(),
    address: text("address"),
    category: text("category"),
    amount: text("amount").notNull(),
    assetUnit: text("asset_unit").notNull(),
    slot: integer("slot"),
    blockTime: ts("block_time"),
    source: text("source").notNull().default("chain"),
    lastSyncedAt: ts("last_synced_at").notNull(),
  },
  (t) => [
    uniqueIndex("chain_events_tenant_tx_out").on(t.tenantId, t.txHash, t.outputIndex),
    index("idx_chain_events_tenant").on(t.tenantId, t.slot),
  ],
);

export const proposals = pgTable(
  "proposals",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    description: text("description").notNull(),
    unsignedTx: text("unsigned_tx").notNull(),
    txHash: text("tx_hash").notNull(),
    required: integer("required").notNull(),
    signersJson: text("signers_json").notNull().default("[]"),
    status: text("status").notNull().default("pending"),
    createdBy: text("created_by").notNull(),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at").notNull(),
    submittedTx: text("submitted_tx"),
    submittedAt: ts("submitted_at"),
  },
  (t) => [
    uniqueIndex("proposals_tenant_tx").on(t.tenantId, t.txHash),
    index("idx_proposals_tenant").on(t.tenantId, t.status),
  ],
);

export const proposalSignatures = pgTable(
  "proposal_signatures",
  {
    id: text("id").primaryKey(),
    proposalId: text("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "cascade" }),
    keyHash: text("key_hash").notNull(),
    signedTx: text("signed_tx").notNull(),
    signedAt: ts("signed_at").notNull(),
  },
  (t) => [uniqueIndex("proposal_signatures_key").on(t.proposalId, t.keyHash)],
);

export const cacheState = pgTable(
  "cache_state",
  {
    tenantId: text("tenant_id").notNull(),
    key: text("key").notNull(),
    valueJson: text("value_json"),
    slot: integer("slot"),
    lastSyncedAt: ts("last_synced_at").notNull(),
    ttlMs: integer("ttl_ms"),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.key] })],
);

export type OperatorRow = typeof operators.$inferSelect;
export type TenantRow = typeof tenants.$inferSelect;
export type RoleAssignmentRow = typeof roleAssignments.$inferSelect;
export type AuditLogRow = typeof auditLog.$inferSelect;
export type DirectoryPersonRow = typeof directoryPeople.$inferSelect;
export type DirectoryAddressRow = typeof directoryAddresses.$inferSelect;
export type ChainEventRow = typeof chainEvents.$inferSelect;
export type ProposalRow = typeof proposals.$inferSelect;
export type ProposalSignatureRow = typeof proposalSignatures.$inferSelect;
