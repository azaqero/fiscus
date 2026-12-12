import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, type Tenant } from "@/lib/api";
import ProvisionPanel from "@/components/ProvisionPanel";

const signTx = vi.fn();

vi.mock("@/lib/api", () => ({
  api: { provision: vi.fn(), submitProvision: vi.fn() },
}));
vi.mock("@/lib/wallet", () => ({
  useWallet: () => ({ wallet: { instance: { signTx } } }),
}));

const tenant: Tenant = {
  id: "t1",
  name: "acme",
  network: "preprod",
  ownerKeyHash: "a".repeat(56),
  status: "active",
  deploymentPath: null,
  createdAt: new Date().toISOString(),
};

describe("ProvisionPanel", () => {
  beforeEach(() => {
    signTx.mockReset();
    signTx.mockResolvedValue("signed-cbor");
    vi.mocked(api.provision).mockReset();
    vi.mocked(api.submitProvision).mockReset();
  });

  it("prepares, signs and submits one step, then prepares the next", async () => {
    vi.mocked(api.provision)
      .mockResolvedValueOnce({
        step: "settings",
        unsignedTx: "84a4settings",
        txHash: null,
        completed: [],
        next: "settings",
      })
      .mockResolvedValueOnce({
        step: "wallet",
        unsignedTx: "84a4wallet",
        txHash: null,
        completed: ["settings", "spenders", "receipt"],
        next: "wallet",
      });
    vi.mocked(api.submitProvision).mockResolvedValue({
      step: "settings",
      unsignedTx: null,
      txHash: "b".repeat(64),
      completed: ["settings", "spenders", "receipt"],
      next: "wallet",
    });

    const user = userEvent.setup();
    render(<ProvisionPanel tenant={tenant} />);

    await user.type(screen.getByLabelText("Owner address"), "addr_test1owner");
    await user.click(screen.getByRole("button", { name: "Prepare step" }));

    expect(await screen.findByLabelText("Unsigned transaction")).toHaveValue("84a4settings");
    await user.click(screen.getByRole("button", { name: "Sign with Owner wallet" }));
    expect(signTx).toHaveBeenCalledWith("84a4settings", true);

    await user.click(await screen.findByRole("button", { name: "Submit signed transaction" }));
    expect(api.submitProvision).toHaveBeenCalledWith("t1", {
      step: "settings",
      tx: "signed-cbor",
    });

    await waitFor(() => expect(api.provision).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText("Unsigned transaction")).toHaveValue("84a4wallet");
  });
});
