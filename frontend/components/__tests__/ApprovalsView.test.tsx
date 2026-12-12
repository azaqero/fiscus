import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, type Proposal } from "@/lib/api";
import ApprovalsView from "@/components/ApprovalsView";

vi.mock("@/lib/api", () => ({
  api: {
    directory: vi.fn().mockResolvedValue([]),
    proposals: vi.fn(),
    proposal: vi.fn(),
    signProposal: vi.fn(),
    submitProposal: vi.fn(),
    cancelProposal: vi.fn(),
  },
}));

vi.mock("@/lib/wallet", () => ({
  useWallet: () => ({ wallet: null }),
}));

const state = vi.hoisted(() => ({ roles: ["treasurer"] as string[] }));

vi.mock("@/lib/auth/session", () => ({
  useSession: () => ({ session: { keyHash: "k".repeat(56), roles: state.roles } }),
}));

const proposal: Proposal = {
  id: "p1",
  kind: "payment",
  description: "Payroll for March",
  txHash: "a".repeat(64),
  required: 2,
  signatures: 1,
  status: "ready",
  createdBy: "k".repeat(56),
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  signedBy: ["b".repeat(56)],
  signedByMe: false,
  signers: ["k".repeat(56), "b".repeat(56)],
};

describe("ApprovalsView", () => {
  beforeEach(() => {
    state.roles = ["treasurer"];
    vi.mocked(api.proposals).mockResolvedValue([proposal]);
    vi.mocked(api.submitProposal).mockResolvedValue({ txHash: proposal.txHash });
  });

  it("shows the signature progress and signer", async () => {
    render(<ApprovalsView tenantId="t1" />);

    expect(await screen.findByText("Payroll for March")).toBeInTheDocument();
    expect(screen.getByText("1/2 signed")).toBeInTheDocument();
    expect(screen.getByText("bbbbbb…bbbb")).toBeInTheDocument();
  });

  it("submits a ready proposal", async () => {
    const user = userEvent.setup();
    render(<ApprovalsView tenantId="t1" />);

    await screen.findByText("Payroll for March");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(api.submitProposal).toHaveBeenCalledWith("t1", "p1");
  });

  it("explains when the queue is empty", async () => {
    vi.mocked(api.proposals).mockResolvedValue([]);
    render(<ApprovalsView tenantId="t1" />);

    expect(await screen.findByText(/No proposals yet/)).toBeInTheDocument();
  });

  it("hides Submit from a role without payment:execute", async () => {
    state.roles = ["signer"];
    render(<ApprovalsView tenantId="t1" />);

    await screen.findByText("Payroll for March");
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
  });
});
