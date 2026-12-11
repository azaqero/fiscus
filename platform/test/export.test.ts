import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { toCsv } from "../src/export.js";
import { toPdf } from "../src/pdf.js";
import type { Report, ReportRow } from "../src/reports.js";

const row: ReportRow = {
  txHash: "a".repeat(64),
  outputIndex: 0,
  kind: "stream",
  address: null,
  category: "payroll",
  amount: "1000000",
  assetUnit: "lovelace",
  slot: 42,
  blockTime: "2026-01-01T00:00:00Z",
};

const report: Report = {
  type: "payroll",
  rows: [row],
  totals: { lovelace: "1000000" },
  asOf: { slot: 42, syncedAt: "2026-01-01T00:00:00Z" },
};

describe("exports", () => {
  it("renders CSV with the header, row and totals", () => {
    const csv = toCsv(report);
    expect(csv.split("\n")[0]).toBe(
      "txHash,outputIndex,kind,address,category,amount,assetUnit,slot,blockTime",
    );
    expect(csv).toContain(row.txHash);
    expect(csv).toContain("# total lovelace: 1000000");
  });

  it("renders a valid PDF", async () => {
    const bytes = await toPdf(report);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");

    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });

  it("paginates long reports", async () => {
    const rows = Array.from({ length: 120 }, (_, index) => ({ ...row, outputIndex: index }));
    const bytes = await toPdf({ ...report, rows });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });

  it("handles an empty report", async () => {
    const bytes = await toPdf({ ...report, rows: [], totals: {} });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });
});
