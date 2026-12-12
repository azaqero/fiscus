// Approvals queue: a treasury transaction that needs M-of-N signatures is
// created as a proposal, each signer adds a partially signed transaction, and
// the coordinator submits it once the threshold is reached. This module owns
// the coordination state; signature verification lives in signatures.ts.

import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import { proposalSignatures, proposals } from "./db/schema.js";
import { writeAudit } from "./repo.js";
import { getTenant } from "./tenants.js";

export const PROPOSAL_KINDS = ["payment", "stream", "policy"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export type ProposalStatus = "pending" | "ready" | "submitted" | "cancelled" | "expired";

export class ProposalError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

const HEX = /^(?:[0-9a-f]{2})+$/i;
const HASH = /^[0-9a-f]{64}$/i;

export interface CreateProposalInput {
  tenantId: string;
  actor: string;
  kind: string;
  description: string;
  unsignedTx: string;
  txHash: string;
  required: number;
  expiresAt: string;
}

export interface ProposalView {
  id: string;
  kind: ProposalKind;
  description: string;
  txHash: string;
  required: number;
  signatures: number;
  status: ProposalStatus;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  /** Key hashes that already signed, in order. */
  signedBy: string[];
  /** True when the caller already signed. */
  signedByMe: boolean;
}

function validate(input: CreateProposalInput): void {
  if (!(PROPOSAL_KINDS as readonly string[]).includes(input.kind)) {
    throw new ProposalError("invalid_kind");
  }
  const description = input.description.trim();
  if (description.length === 0 || description.length > 240) {
    throw new ProposalError("invalid_description");
  }
  if (!HEX.test(input.unsignedTx)) throw new ProposalError("invalid_unsigned_tx");
  if (!HASH.test(input.txHash)) throw new ProposalError("invalid_tx_hash");
  if (!Number.isInteger(input.required) || input.required < 1 || input.required > 32) {
    throw new ProposalError("invalid_required");
  }
  const expires = Date.parse(input.expiresAt);
  if (!Number.isFinite(expires) || expires <= Date.now()) {
    throw new ProposalError("invalid_expiry");
  }
}

function statusOf(
  row: { status: string; required: number; expiresAt: string },
  signatures: number,
): ProposalStatus {
  if (row.status !== "pending") return row.status as ProposalStatus;
  if (Date.parse(row.expiresAt) <= Date.now()) return "expired";
  return signatures >= row.required ? "ready" : "pending";
}

export async function createProposal(
  db: PlatformDb,
  input: CreateProposalInput,
  options: { approvalTtlMs?: number } = {},
): Promise<ProposalView> {
  validate(input);
  const ttl = options.approvalTtlMs ?? 24 * 60 * 60 * 1000;
  const expiresAt = new Date(
    Math.min(Date.parse(input.expiresAt), Date.now() + ttl),
  ).toISOString();
  const tenant = await getTenant(db, input.tenantId);
  if (!tenant) throw new ProposalError("tenant_not_found", 404);

  const id = randomUUID();
  try {
    await db.insert(proposals).values({
      id,
      tenantId: input.tenantId,
      kind: input.kind,
      description: input.description.trim(),
      unsignedTx: input.unsignedTx.toLowerCase(),
      txHash: input.txHash.toLowerCase(),
      required: input.required,
      status: "pending",
      createdBy: input.actor,
      createdAt: new Date().toISOString(),
      expiresAt,
    });
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    if (e?.code === "23505" || e?.cause?.code === "23505") {
      throw new ProposalError("proposal_exists", 409);
    }
    throw error;
  }

  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "proposal.create",
    target: input.txHash,
    meta: { kind: input.kind, required: input.required },
  });

  return {
    id,
    kind: input.kind as ProposalKind,
    description: input.description.trim(),
    txHash: input.txHash.toLowerCase(),
    required: input.required,
    signatures: 0,
    status: "pending",
    createdBy: input.actor,
    createdAt: new Date().toISOString(),
    expiresAt,
    signedBy: [],
    signedByMe: false,
  };
}

async function signersOf(db: PlatformDb, proposalId: string): Promise<string[]> {
  const rows = await db
    .select({ keyHash: proposalSignatures.keyHash })
    .from(proposalSignatures)
    .where(eq(proposalSignatures.proposalId, proposalId))
    .orderBy(proposalSignatures.signedAt);
  return rows.map((row) => row.keyHash);
}

export async function listProposals(
  db: PlatformDb,
  tenantId: string,
  me?: string,
): Promise<ProposalView[]> {
  const rows = await db
    .select()
    .from(proposals)
    .where(eq(proposals.tenantId, tenantId))
    .orderBy(desc(proposals.createdAt));

  const views: ProposalView[] = [];
  for (const row of rows) {
    const signedBy = await signersOf(db, row.id);
    views.push({
      id: row.id,
      kind: row.kind as ProposalKind,
      description: row.description,
      txHash: row.txHash,
      required: row.required,
      signatures: signedBy.length,
      status: statusOf(row, signedBy.length),
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      signedBy,
      signedByMe: me ? signedBy.includes(me) : false,
    });
  }
  return views;
}

export async function getProposal(
  db: PlatformDb,
  tenantId: string,
  id: string,
  me?: string,
): Promise<ProposalView | null> {
  const [row] = await db.select().from(proposals).where(eq(proposals.id, id)).limit(1);
  if (!row || row.tenantId !== tenantId) return null;
  const signedBy = await signersOf(db, row.id);
  return {
    id: row.id,
    kind: row.kind as ProposalKind,
    description: row.description,
    txHash: row.txHash,
    required: row.required,
    signatures: signedBy.length,
    status: statusOf(row, signedBy.length),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    signedBy,
    signedByMe: me ? signedBy.includes(me) : false,
  };
}

export async function cancelProposal(
  db: PlatformDb,
  input: { tenantId: string; id: string; actor: string },
): Promise<void> {
  const [row] = await db.select().from(proposals).where(eq(proposals.id, input.id)).limit(1);
  if (!row || row.tenantId !== input.tenantId) throw new ProposalError("not_found", 404);
  if (row.status !== "pending") throw new ProposalError("not_pending", 409);

  await db
    .update(proposals)
    .set({ status: "cancelled" })
    .where(eq(proposals.id, input.id));
  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "proposal.cancel",
    target: row.txHash,
  });
}

/** The unsigned transaction a signer must sign. */
export async function unsignedFor(
  db: PlatformDb,
  tenantId: string,
  id: string,
): Promise<{ unsignedTx: string; txHash: string } | null> {
  const [row] = await db.select().from(proposals).where(eq(proposals.id, id)).limit(1);
  if (!row || row.tenantId !== tenantId) return null;
  return { unsignedTx: row.unsignedTx, txHash: row.txHash };
}
