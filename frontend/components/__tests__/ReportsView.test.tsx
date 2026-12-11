import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, downloadReport, type Report } from "@/lib/api";
import ReportsView from "@/components/ReportsView";

vi.mock("@/lib/api", () => ({
  api: { reports: vi.fn(), report: vi.fn() },
  downloadReport: vi.fn(),
}));

const txHash = "a".repeat(64);

const report: Report = {
  type: "audit",
  rows: [
    {
      txHash,
      outputIndex: 0,
      kind: "receipt",
      address: null,
      category: "payroll",
      amount: "1000000",
      assetUnit: "lovelace",
      slot: 42,
      blockTime: null,
    },
  ],
  totals: { lovelace: "1000000" },
  asOf: { slot: 42, syncedAt: "2026-01-01T00:00:00Z" },
};

describe("ReportsView", () => {
  beforeEach(() => {
    vi.mocked(api.reports).mockResolvedValue({ allowed: ["audit"] });
    vi.mocked(api.report).mockResolvedValue(report);
    vi.mocked(downloadReport).mockResolvedValue(undefined);
  });

  it("loads the allowed reports and renders the selected one", async () => {
    render(<ReportsView tenantId="t1" explorer="https://explorer.test" />);

    expect(await screen.findByRole("tab", { name: /Audit trail/ })).toBeInTheDocument();
    expect(await screen.findByText("aaaaaaaaaaaa…aaaaaaaa")).toBeInTheDocument();
    expect(screen.getByText("total 1.00 ADA")).toBeInTheDocument();
  });

  it("exports the selected report as PDF", async () => {
    const user = userEvent.setup();
    render(<ReportsView tenantId="t1" explorer="https://explorer.test" />);

    await screen.findByText("aaaaaaaaaaaa…aaaaaaaa");
    await user.click(screen.getByRole("button", { name: "PDF" }));
    expect(downloadReport).toHaveBeenCalledWith("t1", "audit", "pdf");
  });

  it("explains when the role has no reports", async () => {
    vi.mocked(api.reports).mockResolvedValue({ allowed: "own" });
    render(<ReportsView tenantId="t1" explorer="https://explorer.test" />);

    expect(
      await screen.findByText(/No reports for your role/),
    ).toBeInTheDocument();
  });
});
