import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import type { ChainProvider } from "@fiscus/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { proposalSignatures } from "../src/db/schema.js";

import {
  addSignature,
  canCancelProposal,
  cancelProposal,
  createProposal,
  getProposal,
  listProposals,
  ProposalError,
  submitProposal,
} from "../src/proposals.js";
import { createTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

const owner = "a".repeat(56);
const other = "b".repeat(56);

const fixture = JSON.parse(
  readFileSync(new URL("../../off-chain/test/fixtures/signed-tx.json", import.meta.url), "utf8"),
) as { keyHash: string; unsignedTx: string; signedTx: string; txHash: string };

let ctx: TestDb;
let tenantId: string;
let otherTenantId: string;

const tx = "84a40081825820000000000000000000000000000000000000000000000000000000000000000000";
const txHash = "f".repeat(64);

function future(minutes = 30): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

beforeAll(async () => {
  ctx = await setupTestDb();
  tenantId = (
    await createTenant(ctx.db, {
      name: "acme",
      network: "preprod",
      ownerKeyHash: owner,
      actor: owner,
    })
  ).id;
  otherTenantId = (
    await createTenant(ctx.db, {
      name: "other",
      network: "preprod",
      ownerKeyHash: other,
      actor: other,
    })
  ).id;
});

afterAll(async () => {
  await teardownTestDb(ctx);
});

describe("createProposal", () => {
  it("stores a pending proposal with the signature target", async () => {
    const proposal = await createProposal(ctx.db, {
      tenantId,
      actor: owner,
      kind: "payment",
      description: "Payroll for March",
      unsignedTx: tx,
      txHash,
      required: 2,
      expiresAt: future(),
    });

    expect(proposal.status).toBe("pending");
    expect(proposal.signatures).toBe(0);
    expect(proposal.required).toBe(2);

    const listed = await listProposals(ctx.db, tenantId);
    expect(listed.map((row) => row.id)).toContain(proposal.id);
  });

  it("rejects a duplicate transaction for the same tenant", async () => {
    await expect(
      createProposal(ctx.db, {
        tenantId,
        actor: owner,
        kind: "payment",
        description: "again",
        unsignedTx: tx,
        txHash,
        required: 2,
        expiresAt: future(),
      }),
    ).rejects.toMatchObject({ status: 409, message: "proposal_exists" });
  });

  it("allows the same transaction hash in another tenant", async () => {
    await expect(
      createProposal(ctx.db, {
        tenantId: otherTenantId,
        actor: other,
        kind: "payment",
        description: "same hash, other tenant",
        unsignedTx: tx,
        txHash,
        required: 1,
        expiresAt: future(),
      }),
    ).resolves.toMatchObject({ required: 1 });
  });

  it("validates kind, hex payload, hash, threshold and expiry", async () => {
    const base = {
      tenantId,
      actor: owner,
      kind: "payment",
      description: "x",
      unsignedTx: tx,
      txHash: "a".repeat(64),
      required: 2,
      expiresAt: future(),
    };

    await expect(createProposal(ctx.db, { ...base, kind: "wizard" })).rejects.toBeInstanceOf(
      ProposalError,
    );
    await expect(createProposal(ctx.db, { ...base, unsignedTx: "zz" })).rejects.toMatchObject({
      message: "invalid_unsigned_tx",
    });
    await expect(createProposal(ctx.db, { ...base, txHash: "abc" })).rejects.toMatchObject({
      message: "invalid_tx_hash",
    });
    await expect(createProposal(ctx.db, { ...base, required: 0 })).rejects.toMatchObject({
      message: "invalid_required",
    });
    await expect(
      createProposal(ctx.db, { ...base, expiresAt: new Date(Date.now() - 1000).toISOString() }),
    ).rejects.toMatchObject({ message: "invalid_expiry" });
  });

  it("clamps a far expiry to the approval TTL", async () => {
    const proposal = await createProposal(
      ctx.db,
      {
        tenantId,
        actor: owner,
        kind: "policy",
        description: "ttl",
        unsignedTx: tx,
        txHash: "d".repeat(64),
        required: 2,
        expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      },
      { approvalTtlMs: 60_000 },
    );
    expect(Date.parse(proposal.expiresAt) - Date.now()).toBeLessThanOrEqual(61_000);
  });

  it("rejects an unknown tenant", async () => {
    await expect(
      createProposal(ctx.db, {
        tenantId: "00000000-0000-0000-0000-000000000000",
        actor: owner,
        kind: "payment",
        description: "x",
        unsignedTx: tx,
        txHash: "b".repeat(64),
        required: 1,
        expiresAt: future(),
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("signer attribution", () => {
  it("reports who signed and whether the caller did", async () => {
    const proposal = await createProposal(ctx.db, {
      tenantId,
      actor: owner,
      kind: "payment",
      description: "attribution",
      unsignedTx: tx,
      txHash: "e".repeat(64),
      required: 2,
      expiresAt: future(),
    });

    await ctx.db.insert(proposalSignatures).values({
      id: randomUUID(),
      proposalId: proposal.id,
      keyHash: owner,
      signedTx: tx,
      signedAt: new Date().toISOString(),
    });

    const listed = await listProposals(ctx.db, tenantId, owner);
    const row = listed.find((entry) => entry.id === proposal.id);
    expect(row).toMatchObject({ signatures: 1, signedBy: [owner], signedByMe: true });

    const otherView = await getProposal(ctx.db, tenantId, proposal.id, other);
    expect(otherView).toMatchObject({ signedByMe: false });
  });
});

describe("cancelProposal", () => {
  it("cancels a pending proposal", async () => {
    const proposal = await createProposal(ctx.db, {
      tenantId,
      actor: owner,
      kind: "stream",
      description: "new stream",
      unsignedTx: tx,
      txHash: "c".repeat(64),
      required: 2,
      expiresAt: future(),
    });

    await cancelProposal(ctx.db, { tenantId, id: proposal.id, actor: owner });
    await expect(getProposal(ctx.db, tenantId, proposal.id)).resolves.toMatchObject({
      status: "cancelled",
    });
    await expect(
      cancelProposal(ctx.db, { tenantId, id: proposal.id, actor: owner }),
    ).rejects.toMatchObject({ message: "not_pending" });
  });

  it("scopes lookups to the tenant", async () => {
    await expect(getProposal(ctx.db, otherTenantId, "missing")).resolves.toBeNull();
  });
});

describe("canCancelProposal", () => {
  it("lets the creator cancel their own proposal", () => {
    expect(canCancelProposal(["treasurer"], "B".repeat(56), "b".repeat(56))).toBe(true);
  });

  it("lets a tenant-settings role cancel someone else's proposal", () => {
    expect(canCancelProposal(["owner"], owner, other)).toBe(true);
  });

  it("refuses a member who can only see the queue", () => {
    expect(canCancelProposal(["treasurer"], other, owner)).toBe(false);
    expect(canCancelProposal(["signer"], other, owner)).toBe(false);
  });
});


describe("signatures and submit", () => {
  it("accepts one signature, deduplicates and rejects foreign keys", async () => {
    const proposal = await createProposal(ctx.db, {
      tenantId,
      actor: owner,
      kind: "payment",
      description: "fixture signature",
      unsignedTx: fixture.unsignedTx,
      txHash: fixture.txHash,
      required: 2,
      expiresAt: future(),
    });

    const signed = await addSignature(ctx.db, {
      tenantId,
      id: proposal.id,
      signerKeyHash: fixture.keyHash,
      signedTx: fixture.signedTx,
    });
    expect(signed).toMatchObject({ signatures: 1, status: "pending", signedByMe: true });

    await expect(
      addSignature(ctx.db, {
        tenantId,
        id: proposal.id,
        signerKeyHash: fixture.keyHash,
        signedTx: fixture.signedTx,
      }),
    ).rejects.toMatchObject({ status: 409, message: "already_signed" });

    await expect(
      addSignature(ctx.db, {
        tenantId,
        id: proposal.id,
        signerKeyHash: "f".repeat(56),
        signedTx: fixture.signedTx,
      }),
    ).rejects.toMatchObject({ status: 403, message: "signature_not_yours" });
  });

  it("rejects a signer outside the proposal's required set", async () => {
    const setTenant = (
      await createTenant(ctx.db, {
        name: "acme-set",
        network: "preprod",
        ownerKeyHash: owner,
        actor: owner,
      })
    ).id;
    const proposal = await createProposal(ctx.db, {
      tenantId: setTenant,
      actor: owner,
      kind: "payment",
      description: "wrong set",
      unsignedTx: fixture.unsignedTx,
      txHash: fixture.txHash,
      required: 2,
      expiresAt: future(),
      signers: ["d".repeat(56), "e".repeat(56)],
    });

    await expect(
      addSignature(ctx.db, {
        tenantId: setTenant,
        id: proposal.id,
        signerKeyHash: fixture.keyHash,
        signedTx: fixture.signedTx,
      }),
    ).rejects.toMatchObject({ status: 403, message: "not_a_signer" });
  });

  it("rejects a signature for a different transaction body", async () => {
    const proposal = await createProposal(ctx.db, {
      tenantId,
      actor: owner,
      kind: "payment",
      description: "wrong body",
      unsignedTx: fixture.unsignedTx,
      txHash: "9".repeat(64),
      required: 2,
      expiresAt: future(),
    });

    await expect(
      addSignature(ctx.db, {
        tenantId,
        id: proposal.id,
        signerKeyHash: fixture.keyHash,
        signedTx: fixture.signedTx,
      }),
    ).rejects.toMatchObject({ message: "wrong_transaction" });
  });

  it("becomes ready at the threshold and submits once", async () => {
    const proposal = await createProposal(ctx.db, {
      tenantId: otherTenantId,
      actor: other,
      kind: "payment",
      description: "submit me",
      unsignedTx: fixture.unsignedTx,
      txHash: fixture.txHash,
      required: 1,
      expiresAt: future(),
    });

    const signed = await addSignature(ctx.db, {
      tenantId: otherTenantId,
      id: proposal.id,
      signerKeyHash: fixture.keyHash,
      signedTx: fixture.signedTx,
    });
    expect(signed.status).toBe("ready");

    const provider = {
      submitTx: async () => fixture.txHash,
    } as unknown as ChainProvider;

    await expect(
      submitProposal(ctx.db, provider, {
        tenantId: otherTenantId,
        id: proposal.id,
        actor: other,
      }),
    ).resolves.toEqual({ txHash: fixture.txHash });

    await expect(getProposal(ctx.db, otherTenantId, proposal.id)).resolves.toMatchObject({
      status: "submitted",
    });
    await expect(
      submitProposal(ctx.db, provider, { tenantId: otherTenantId, id: proposal.id, actor: other }),
    ).rejects.toMatchObject({ message: "already_submitted" });
  });
});
