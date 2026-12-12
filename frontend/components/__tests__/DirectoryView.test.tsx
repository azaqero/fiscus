import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, type DirectoryPerson } from "@/lib/api";
import DirectoryView from "@/components/DirectoryView";

vi.mock("@/lib/api", () => ({
  api: { directory: vi.fn(), updatePerson: vi.fn() },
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

  it("is read-only without the capability", async () => {
    render(<DirectoryView tenantId="t1" canWrite={false} />);
    expect(await screen.findByText("Firmante 2")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
