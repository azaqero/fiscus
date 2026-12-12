// Approvals queue: a treasury transaction that needs M-of-N signatures is
// created as a proposal, each signer adds a partially signed transaction, and
// the coordinator submits it once the threshold is reached. This module owns
// the coordination state; signature verification lives in signatures.ts.

import { randomUUID } from "node:crypto";

import type { ChainProvider } from "@fiscus/core";
import { hasCapability, type Role } from "@fiscus/core";
import { and, desc, eq } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import { proposalSignatures, proposals } from "./db/schema.js";
import { writeAudit } from "./repo.js";
import { hasSigner, mergeSigned, txIdOf } from "./signatures.js";
import { getTenant } from "./tenants.js";

export const PROPOSAL_KINDS = ["payment", "stream", "policy"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export type ProposalStatus = "pending" | "ready" | "submitted" | "cancelled" | "expired";

export class ProposalError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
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
  /** Required signer key hashes; the transaction's required_signers. */
  signers?: string[];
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
  signers: string[];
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
  if (input.signers) {
    const unique = new Set(input.signers.map((signer) => signer.toLowerCase()));
    if (
      unique.size !== input.signers.length ||
      !input.signers.every((signer) => /^[0-9a-f]{56}$/i.test(signer))
    ) {
      throw new ProposalError("invalid_signers");
    }
    if (input.signers.length !== input.required) {
      throw new ProposalError("signer_count_mismatch");
    }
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
      signersJson: JSON.stringify((input.signers ?? []).map((signer) => signer.toLowerCase())),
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
    signers: (input.signers ?? []).map((signer) => signer.toLowerCase()),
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
      signers: JSON.parse(row.signersJson) as string[],
    });
  }
  return views;
}

export async function getProposal(
  db: PlatformDb,
  tenantId: string,
  id: string,
  me?: string,
): Promise<(ProposalView & { unsignedTx: string }) | null> {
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
    signers: JSON.parse(row.signersJson) as string[],
    unsignedTx: row.unsignedTx,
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

/**
 * A pending proposal may be cancelled by the member who created it, or by a
 * role that may change tenant settings. Other members who can merely see the
 * queue must not cancel someone else's proposal.
 */
export function canCancelProposal(roles: Role[], actor: string, createdBy: string): boolean {
  return (
    actor.toLowerCase() === createdBy.toLowerCase() ||
    hasCapability(roles, "tenant:settings")
  );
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


export interface AddSignatureInput {
  tenantId: string;
  id: string;
  signerKeyHash: string;
  signedTx: string;
}

/**
 * Add one signer's partial transaction. The bytes must be the proposal's own
 * transaction (body hash), and one witness must hash to the session key.
 */
export async function addSignature(
  db: PlatformDb,
  input: AddSignatureInput,
): Promise<ProposalView> {
  const [row] = await db.select().from(proposals).where(eq(proposals.id, input.id)).limit(1);
  if (!row || row.tenantId !== input.tenantId) throw new ProposalError("not_found", 404);
  if (row.status !== "pending") throw new ProposalError("not_pending", 409);
  if (Date.parse(row.expiresAt) <= Date.now()) throw new ProposalError("expired", 409);

  let txId: string;
  try {
    txId = txIdOf(input.signedTx);
  } catch {
    throw new ProposalError("invalid_signed_tx");
  }
  if (txId !== row.txHash) throw new ProposalError("wrong_transaction");

  const signerKeyHash = input.signerKeyHash.toLowerCase();
  const requiredSigners = JSON.parse(row.signersJson) as string[];
  if (requiredSigners.length > 0 && !requiredSigners.includes(signerKeyHash)) {
    throw new ProposalError("not_a_signer", 403);
  }
  if (!hasSigner(input.signedTx, signerKeyHash)) {
    throw new ProposalError("signature_not_yours", 403);
  }

  try {
    await db.insert(proposalSignatures).values({
      id: randomUUID(),
      proposalId: row.id,
      keyHash: signerKeyHash,
      signedTx: input.signedTx.toLowerCase(),
      signedAt: new Date().toISOString(),
    });
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    if (e?.code === "23505" || e?.cause?.code === "23505") {
      throw new ProposalError("already_signed", 409);
    }
    throw error;
  }

  const signedBy = await signersOf(db, row.id);
  if (signedBy.length >= row.required) {
    await db.update(proposals).set({ status: "ready" }).where(eq(proposals.id, row.id));
  }
  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: signerKeyHash,
    action: "proposal.sign",
    target: row.txHash,
  });

  const view = await getProposal(db, input.tenantId, row.id, signerKeyHash);
  if (!view) throw new ProposalError("not_found", 404);
  return view;
}

export interface SubmitResult {
  txHash: string;
}

/** Merge every signature and submit. The provider does the final validation. */
export async function submitProposal(
  db: PlatformDb,
  provider: ChainProvider,
  input: { tenantId: string; id: string; actor: string },
): Promise<SubmitResult> {
  const [row] = await db.select().from(proposals).where(eq(proposals.id, input.id)).limit(1);
  if (!row || row.tenantId !== input.tenantId) throw new ProposalError("not_found", 404);
  if (row.status === "submitted") throw new ProposalError("already_submitted", 409);
  if (row.status !== "ready") throw new ProposalError("not_ready", 409);

  const signatures = await db
    .select({ signedTx: proposalSignatures.signedTx })
    .from(proposalSignatures)
    .where(and(eq(proposalSignatures.proposalId, row.id)));

  const merged = mergeSigned(
    row.unsignedTx,
    signatures.map((entry) => entry.signedTx),
  );
  const txHash = await provider.submitTx(merged);

  await db
    .update(proposals)
    .set({
      status: "submitted",
      submittedTx: merged,
      submittedAt: new Date().toISOString(),
    })
    .where(eq(proposals.id, row.id));
  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "proposal.submit",
    target: row.txHash,
  });

  return { txHash };
}
