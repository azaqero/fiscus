// PDF rendering of a report. Text-only, paginated, same rows and totals as the
// CSV so both exports describe the same data.

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

import type { Report, ReportRow } from "./reports.js";

const PAGE: [number, number] = [595.28, 841.89];
const MARGIN = 44;
const ROW_HEIGHT = 13;
const FONT_SIZE = 7.5;

const COLUMNS = [
  { key: "txHash", label: "txHash", width: 150 },
  { key: "kind", label: "kind", width: 50 },
  { key: "category", label: "category", width: 58 },
  { key: "amount", label: "amount", width: 74 },
  { key: "assetUnit", label: "asset", width: 70 },
  { key: "slot", label: "slot", width: 50 },
] as const;

function cut(text: string, max: number, widthOf: (value: string) => number): string {
  if (widthOf(text) <= max) return text;
  let out = text;
  while (out.length > 0 && widthOf(`${out}…`) > max) out = out.slice(0, -1);
  return `${out}…`;
}

function cell(row: ReportRow, key: (typeof COLUMNS)[number]["key"], head = 10): string {
  if (key === "txHash") return `${row.txHash.slice(0, head)}…${row.txHash.slice(-6)}`;
  const value = row[key];
  return value == null ? "—" : String(value);
}

export async function toPdf(report: Report): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page = doc.addPage(PAGE);
  let y = page.getHeight() - MARGIN;

  const at = (text: string, x: number, size = FONT_SIZE, useBold = false, color = rgb(0.1, 0.1, 0.1)) =>
    page.drawText(text, { x, y, size, font: useBold ? bold : font, color });

  at("Fiscus", MARGIN, 16, true, rgb(0.05, 0.05, 0.08));
  y -= 22;
  at(`Report: ${report.type}`, MARGIN, 11, true);
  y -= 14;
  at(
    `As of slot ${report.asOf.slot ?? "—"} · synced ${report.asOf.syncedAt ?? "never"} · ${report.rows.length} rows`,
    MARGIN,
    8,
    false,
    rgb(0.35, 0.38, 0.45),
  );
  y -= 20;

  const totals = Object.entries(report.totals);
  if (totals.length > 0) {
    at("Totals", MARGIN, 9, true);
    y -= 13;
    for (const [unit, sum] of totals) {
      at(`${unit}: ${sum}`, MARGIN, 8);
      y -= 11;
    }
    y -= 6;
  }

  const drawHeader = () => {
    let x = MARGIN;
    for (const column of COLUMNS) {
      page.drawText(column.label, {
        x,
        y,
        size: FONT_SIZE,
        font: bold,
        color: rgb(0.25, 0.28, 0.36),
      });
      x += column.width;
    }
    y -= 4;
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE[0] - MARGIN, y },
      thickness: 0.6,
      color: rgb(0.8, 0.82, 0.86),
    });
    y -= ROW_HEIGHT;
  };

  drawHeader();

  const widthOf = (value: string) => font.widthOfTextAtSize(value, FONT_SIZE);

  for (const row of report.rows) {
    if (y < MARGIN + ROW_HEIGHT) {
      page = doc.addPage(PAGE);
      y = page.getHeight() - MARGIN;
      at(`Report: ${report.type} (continued)`, MARGIN, 9, true);
      y -= 16;
      drawHeader();
    }
    let x = MARGIN;
    for (const column of COLUMNS) {
      const text = cut(cell(row, column.key), column.width - 6, widthOf);
      at(text, x, FONT_SIZE);
      x += column.width;
    }
    y -= ROW_HEIGHT;
  }

  if (report.rows.length === 0) {
    at("No rows for this report yet.", MARGIN, 9, false, rgb(0.45, 0.48, 0.55));
  }

  return doc.save();
}
