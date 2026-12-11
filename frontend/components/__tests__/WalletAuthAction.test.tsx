import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import WalletAuthAction from "@/components/WalletAuthAction";

const state = vi.hoisted(() => ({ session: null as unknown }));

vi.mock("@/lib/auth/session", () => ({
  useSession: () => ({ session: state.session }),
}));

const props = {
  connected: false,
  available: true,
  busy: false,
  onConnect: () => {},
  onEnter: () => {},
};

describe("WalletAuthAction", () => {
  beforeEach(() => {
    state.session = null;
  });

  it("offers connect when no wallet is connected", async () => {
    const onConnect = vi.fn();
    const user = userEvent.setup();
    render(<WalletAuthAction {...props} onConnect={onConnect} />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("offers in-place sign-in once connected", async () => {
    const onEnter = vi.fn();
    const user = userEvent.setup();
    render(<WalletAuthAction {...props} connected onEnter={onEnter} />);

    await user.click(screen.getByRole("button", { name: "Enter workspace" }));
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("links to the workspace when a session exists", () => {
    state.session = { keyHash: "k", roles: [] };
    render(<WalletAuthAction {...props} connected />);

    expect(screen.getByRole("link", { name: /Go to your workspace/ })).toHaveAttribute(
      "href",
      "/app",
    );
  });

  it("renders nothing when there is no wallet to connect", () => {
    const { container } = render(<WalletAuthAction {...props} available={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});
