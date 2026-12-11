import type { Report } from "./reports.js";

function cell(value: string | number | null): string {
  const s = value == null ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV rendering of a report; identical rows/totals to the model. */
export function toCsv(report: Report): string {
  const header = ["txHash", "outputIndex", "kind", "address", "category", "amount", "assetUnit", "slot", "blockTime"];
  const lines = [header.join(",")];
  for (const r of report.rows) {
    lines.push(
      [r.txHash, r.outputIndex, r.kind, r.address, r.category, r.amount, r.assetUnit, r.slot, r.blockTime]
        .map(cell)
        .join(","),
    );
  }
  const totals = Object.entries(report.totals)
    .map(([unit, sum]) => `# total ${unit}: ${sum}`)
    .join("\n");
  return `${lines.join("\n")}${totals ? `\n${totals}` : ""}\n`;
}
