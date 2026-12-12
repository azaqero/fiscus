import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api";
import type { Deployment } from "@/lib/deployment";
import StreamForm from "@/components/StreamForm";

vi.mock("@/lib/api", () => ({ api: { createProposal: vi.fn() } }));
vi.mock("@/lib/wallet", () => ({
  useWallet: () => ({ wallet: { instance: {} } }),
}));
vi.mock("@/lib/chain", () => ({
  makeProvider: () => ({}),
  fetchTreasuryUtxo: async () => ({ output: {} }),
}));
vi.mock("@/lib/payment", () => ({ fetchSettingsUtxo: async () => ({}) }));
vi.mock("@/lib/stream", () => ({
  buildStreamTx: async () => ({ tx: "84a4", txHash: "a".repeat(64), validUntil: Date.now() + 60_000 }),
}));
vi.mock("@/lib/memberNames", () => ({
  memberNames: async () => ({}),
  memberLabel: (hash: string) => hash.slice(0, 6),
}));

const deployment = {
  version: 1,
  tenant: "acme",
  network: "preprod",
  parameters: {
    capLovelace: 0,
    intervalMs: 300_000,
    members: ["1".repeat(56), "2".repeat(56), "3".repeat(56)],
    threshold: 2,
    allowlist: [],
    admin: "f".repeat(56),
    auditor: "e".repeat(56),
    auditorAddress: "addr_test1auditor",
    categories: ["payroll", "grant"],
    applyDelayMs: 0,
  },
  scripts: {},
  completed: [],
  txs: {},
} as unknown as Deployment;

describe("StreamForm", () => {
  beforeEach(() => {
    vi.mocked(api.createProposal).mockReset();
    vi.mocked(api.createProposal).mockResolvedValue({} as never);
  });

  it("builds a stream proposal with the beneficiary and threshold", async () => {
    const user = userEvent.setup();
    render(<StreamForm tenantId="t1" deployment={deployment} providerUrl="http://provider" />);

    await user.type(
      screen.getByLabelText("Beneficiary address or key hash"),
      "d".repeat(56),
    );
    await user.click(screen.getByRole("button", { name: "Create stream proposal" }));

    expect(api.createProposal).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ kind: "stream", required: 2, signers: deployment.parameters.members.slice(0, 2) }),
    );
  });

  it("rejects an invalid beneficiary", async () => {
    const user = userEvent.setup();
    render(<StreamForm tenantId="t1" deployment={deployment} providerUrl="http://provider" />);

    await user.type(screen.getByLabelText("Beneficiary address or key hash"), "not-an-address");
    await user.click(screen.getByRole("button", { name: "Create stream proposal" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Cardano address or a 56-hex/);
    expect(api.createProposal).not.toHaveBeenCalled();
  });
});
