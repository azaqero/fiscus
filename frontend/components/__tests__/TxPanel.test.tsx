import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import TxPanel, { txBusy } from "@/components/TxPanel";

const explorer = "https://preprod.cardanoscan.io";

describe("TxPanel", () => {
  it("renders nothing without a transaction", () => {
    const { container } = render(<TxPanel tx={null} explorer={explorer} onDismiss={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("walks the build/sign/submit steps and links the confirmed tx", () => {
    const { rerender } = render(
      <TxPanel tx={{ label: "Deposit", phase: "building" }} explorer={explorer} onDismiss={() => {}} />,
    );
    expect(screen.getByText("Deposit")).toBeInTheDocument();
    expect(screen.getByText("Build")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /view transaction/i })).not.toBeInTheDocument();

    rerender(
      <TxPanel
        tx={{ label: "Deposit", phase: "confirmed", txHash: "abc123" }}
        explorer={explorer}
        onDismiss={() => {}}
      />,
    );
    const link = screen.getByRole("link", { name: /view transaction/i });
    expect(link).toHaveAttribute("href", `${explorer}/transaction/abc123`);
  });

  it("shows the failure and dismisses it", async () => {
    const onDismiss = vi.fn();
    const user = userEvent.setup();
    render(
      <TxPanel
        tx={{ label: "Claim", phase: "error", error: "Insufficient funds" }}
        explorer={explorer}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByText("Insufficient funds")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("is busy until the transaction settles", () => {
    expect(txBusy(null)).toBe(false);
    expect(txBusy({ label: "Deposit", phase: "signing" })).toBe(true);
    expect(txBusy({ label: "Deposit", phase: "confirmed" })).toBe(false);
    expect(txBusy({ label: "Deposit", phase: "error" })).toBe(false);
  });
});
