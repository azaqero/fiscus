import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, type Tenant } from "@/lib/api";
import OperatorConsole from "@/components/OperatorConsole";

vi.mock("@/lib/api", () => ({
  api: {
    tenants: vi.fn(),
    createTenant: vi.fn(),
    renameTenant: vi.fn(),
    suspendTenant: vi.fn(),
    archiveTenant: vi.fn(),
  },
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

describe("OperatorConsole", () => {
  beforeEach(() => {
    vi.mocked(api.tenants).mockResolvedValue([tenant]);
    vi.mocked(api.createTenant).mockResolvedValue({ ...tenant, id: "t2", name: "beta" });
  });

  it("lists tenants with their status", async () => {
    render(<OperatorConsole />);
    expect(await screen.findByDisplayValue("acme")).toBeInTheDocument();
    expect(screen.getByText("active")).toBeInTheDocument();
  });

  it("creates a tenant", async () => {
    const user = userEvent.setup();
    render(<OperatorConsole />);

    await user.type(screen.getByLabelText("Tenant name"), "beta");
    await user.type(screen.getByLabelText("Owner payment key hash"), "b".repeat(56));
    await user.click(screen.getByRole("button", { name: "Create tenant" }));

    expect(api.createTenant).toHaveBeenCalledWith({
      name: "beta",
      network: "preprod",
      ownerKeyHash: "b".repeat(56),
    });
  });
});
