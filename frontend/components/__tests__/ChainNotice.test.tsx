import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import ChainNotice from "@/components/ChainNotice";

describe("ChainNotice", () => {
  it("renders nothing when idle", () => {
    const { container } = render(<ChainNotice error={null} onRetry={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("explains the failure and retries", async () => {
    const onRetry = vi.fn();
    const onConfigure = vi.fn();
    const user = userEvent.setup();
    render(
      <ChainNotice
        error="Could not read the chain"
        onRetry={onRetry}
        onConfigure={onConfigure}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Could not read the chain");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await user.click(screen.getByRole("button", { name: "Check connection" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onConfigure).toHaveBeenCalledOnce();
  });

  it("shows a loading state", () => {
    render(<ChainNotice error={null} loading onRetry={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Reading the chain…");
  });
});
