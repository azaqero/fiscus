import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Deployment } from "@/lib/deployment";
import CloseTreasury from "@/components/CloseTreasury";

const state = vi.hoisted(() => ({ keyHash: "f".repeat(56) }));

vi.mock("@/lib/wallet", () => ({
  useWallet: () => ({ wallet: { keyHash: state.keyHash, instance: {} } }),
}));

const deployment = {
  version: 1,
  tenant: "acme",
  network: "preprod",
  parameters: { admin: "f".repeat(56) },
  scripts: { wallet: { tokenName: "fiscus-acme" } },
} as unknown as Deployment;

describe("CloseTreasury", () => {
  beforeEach(() => {
    state.keyHash = "f".repeat(56);
  });

  it("requires the admin wallet", () => {
    state.keyHash = "a".repeat(56);
    render(
      <CloseTreasury tenantName="acme" deployment={deployment} providerUrl="http://p" />,
    );
    expect(screen.getByText(/Connect the admin wallet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close treasury" })).toBeDisabled();
  });

  it("requires typing the tenant name to confirm", async () => {
    const user = userEvent.setup();
    render(
      <CloseTreasury tenantName="acme" deployment={deployment} providerUrl="http://p" />,
    );

    const button = screen.getByRole("button", { name: "Close treasury" });
    expect(button).toBeDisabled();

    await user.type(screen.getByLabelText("Confirm tenant name to close"), "acme");
    expect(button).toBeEnabled();
  });
});
