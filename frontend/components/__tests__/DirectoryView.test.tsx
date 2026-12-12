import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, type DirectoryPerson } from "@/lib/api";
import DirectoryView from "@/components/DirectoryView";

vi.mock("@/lib/api", () => ({
  api: {
    directory: vi.fn(),
    updatePerson: vi.fn(),
    createPerson: vi.fn(),
    addAddress: vi.fn(),
  },
}));

const person: DirectoryPerson = {
  id: "p1",
  displayName: "Firmante 2",
  roleHint: "member",
  addresses: [{ id: "a1", address: "addr_test1abcdefghijklmnop", label: null, network: "preprod" }],
};

describe("DirectoryView", () => {
  beforeEach(() => {
    vi.mocked(api.directory).mockResolvedValue([person]);
    vi.mocked(api.updatePerson).mockResolvedValue({ ...person, displayName: "Gustavo" });
    vi.mocked(api.createPerson).mockResolvedValue({ ...person, id: "p2", displayName: "Nuevo" });
    vi.mocked(api.addAddress).mockResolvedValue(person);
  });

  it("renames a person", async () => {
    const user = userEvent.setup();
    render(<DirectoryView tenantId="t1" canWrite />);

    const input = await screen.findByLabelText("Name for Firmante 2");
    await user.clear(input);
    await user.type(input, "Gustavo");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(api.updatePerson).toHaveBeenCalledWith("t1", "p1", "Gustavo");
  });

  it("creates a person", async () => {
    const user = userEvent.setup();
    render(<DirectoryView tenantId="t1" canWrite />);

    await user.type(await screen.findByLabelText("New person name"), "Nuevo");
    await user.click(screen.getByRole("button", { name: "Add person" }));

    expect(api.createPerson).toHaveBeenCalledWith("t1", { displayName: "Nuevo" });
  });

  it("adds an address to a person", async () => {
    const user = userEvent.setup();
    render(<DirectoryView tenantId="t1" canWrite />);

    await user.type(
      await screen.findByLabelText("New address for Firmante 2"),
      "addr_test1new",
    );
    await user.click(screen.getByRole("button", { name: "Add address" }));

    expect(api.addAddress).toHaveBeenCalledWith("t1", "p1", { address: "addr_test1new" });
  });

  it("is read-only without the capability", async () => {
    render(<DirectoryView tenantId="t1" canWrite={false} />);
    expect(await screen.findByText("Firmante 2")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
