import { describe, expect, it } from "vitest";
import type { Deployment, ReceiptView, VestingStream } from "@fiscus/core";

import {
  eventsFromReceipts,
  eventsFromStreams,
  outflowLovelaceWith,
} from "../src/chainSource.js";
import { buildReport } from "../src/reports.js";

const deployment = {
  version: 1,
  tenant: "demo",
  network: "preprod",
  parameters: {
    capLovelace: 50_000_000,
    intervalMs: 300_000,
    members: ["member"],
    threshold: 2,
    allowlist: ["addr_test_auditor"],
    admin: "admin",
    auditor: "auditor",
    auditorAddress: "addr_test_auditor",
    categories: ["payroll", "grant", "contractor"],
    applyDelayMs: 0,
  },
  scripts: {
    receipt: { policyId: "poly", scriptHash: "receipt-hash" },
  },
  completed: [],
  txs: {},
} as unknown as Deployment;

const receipt: ReceiptView = {
  txHash: "fund-tx",
  outputIndex: 1,
  lovelace: 2_000_000n,
  category: "payroll",
};

const adaStream = {
  utxo: {
    input: { txHash: "fund-tx", outputIndex: 0 },
    output: { amount: [{ unit: "lovelace", quantity: "5000000" }] },
  },
  datum: {
    beneficiary: { kind: "key", hash: "beneficiary" },
    locker: { kind: "key", hash: "locker" },
    vesting: [{ policyId: "", assetName: "", total: 5_000_000n }],
    startTime: 0,
    endTime: 10,
    recoveryTime: 20,
  },
} as unknown as VestingStream;

const grantStream = {
  utxo: {
    input: { txHash: "grant-tx", outputIndex: 0 },
    output: {
      amount: [
        { unit: "lovelace", quantity: "2000000" },
        { unit: "abcToken", quantity: "100" },
      ],
    },
  },
  datum: {
    beneficiary: { kind: "key", hash: "beneficiary" },
    locker: { kind: "key", hash: "locker" },
    vesting: [{ policyId: "abc", assetName: "Token", total: 100n }],
    startTime: 0,
    endTime: 10,
    recoveryTime: 20,
  },
} as unknown as VestingStream;

describe("chain source mapping", () => {
  it("maps auditor receipts to receipt events", () => {
    const [event] = eventsFromReceipts([receipt], deployment);
    expect(event).toMatchObject({
      txHash: "fund-tx",
      outputIndex: 1,
      kind: "receipt",
      address: "addr_test_auditor",
      category: "payroll",
      amount: "2000000",
      assetUnit: "lovelace",
    });
  });

  it("maps ADA streams to payroll events funded by this tenant", () => {
    const events = eventsFromStreams([adaStream], deployment, new Set(["fund-tx"]));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      txHash: "fund-tx",
      outputIndex: 0,
      kind: "stream",
      category: "payroll",
      amount: "5000000",
      assetUnit: "lovelace",
    });
  });

  it("uses the native asset unit for grant streams", () => {
    const events = eventsFromStreams([grantStream], deployment, new Set(["grant-tx"]));
    expect(events[0]).toMatchObject({
      kind: "stream",
      category: "grant",
      amount: "100",
      assetUnit: "abcToken",
    });
  });

  it("enriches stream events with slot, block time and outflow", () => {
    const txInfo = new Map([
      [
        "fund-tx",
        { slot: "123", blockTime: 1_700_000_000, inputs: [], outputs: [] },
      ],
    ]);
    const [event] = eventsFromStreams([adaStream], deployment, new Set(["fund-tx"]), txInfo);
    expect(event).toMatchObject({
      kind: "stream",
      amount: "5000000",
      outflowAmount: "5000000",
      slot: 123,
      blockTime: new Date(1_700_000_000_000).toISOString(),
    });
  });

  it("enriches receipt events with slot and block time", () => {
    const txInfo = new Map([
      ["fund-tx", { slot: 42, blockTime: 1_700_000_000_000, inputs: [], outputs: [] }],
    ]);
    const [event] = eventsFromReceipts([receipt], deployment, txInfo);
    expect(event).toMatchObject({
      kind: "receipt",
      amount: "2000000",
      slot: 42,
      blockTime: new Date(1_700_000_000_000).toISOString(),
    });
  });

  it("drops streams not funded by this tenant's receipts", () => {
    const other = {
      ...adaStream,
      utxo: {
        input: { txHash: "other-tenant-tx", outputIndex: 0 },
        output: adaStream.utxo.output,
      },
    } as unknown as VestingStream;
    expect(eventsFromStreams([other], deployment, new Set(["fund-tx"]))).toHaveLength(0);
  });
});

describe("report kind selection", () => {
  const events = [
    {
      txHash: "r1",
      outputIndex: 0,
      kind: "receipt",
      address: "auditor",
      category: "payroll",
      amount: "100",
      assetUnit: "lovelace",
      slot: null,
      blockTime: null,
    },
    {
      txHash: "s1",
      outputIndex: 0,
      kind: "stream",
      address: "vesting",
      category: "payroll",
      amount: "900",
      assetUnit: "lovelace",
      slot: null,
      blockTime: null,
    },
  ];

  it("audit uses receipts only (no double counting)", () => {
    const report = buildReport("audit", events, { slot: null, syncedAt: null });
    expect(report.rows.map((r) => r.txHash)).toEqual(["r1"]);
    expect(report.totals.lovelace).toBe("100");
  });

  it("payroll uses stream events only", () => {
    const report = buildReport("payroll", events, { slot: null, syncedAt: null });
    expect(report.rows.map((r) => r.txHash)).toEqual(["s1"]);
    expect(report.totals.lovelace).toBe("900");
  });

  it("audit totals prefer the real outflow over the receipt dust", () => {
    const receiptWithOutflow = {
      txHash: "r2",
      outputIndex: 0,
      kind: "receipt",
      address: "auditor",
      category: "payroll",
      amount: "2000000",
      outflowAmount: "50000000",
      assetUnit: "lovelace",
      slot: null,
      blockTime: null,
    };
    const report = buildReport("audit", [receiptWithOutflow], { slot: null, syncedAt: null });
    expect(report.totals.lovelace).toBe("50000000");
    expect(report.rows[0].outflowAmount).toBe("50000000");
  });
});

describe("treasury outflow derivation", () => {
  const treasury = "addr_treasury";
  const receiptPolicy = "poly";

  it("excludes treasury change and receipt outputs", () => {
    const info = {
      inputs: [{ output: { address: treasury } }],
      outputs: [
        { output: { address: treasury, amount: [{ unit: "lovelace", quantity: "3000000" }] } },
        { output: { address: "addr_payee", amount: [{ unit: "lovelace", quantity: "5000000" }] } },
        {
          output: {
            address: "addr_auditor",
            amount: [
              { unit: "lovelace", quantity: "2000000" },
              { unit: "polyTOKEN", quantity: "1" },
            ],
          },
        },
      ],
    };
    expect(outflowLovelaceWith(treasury, receiptPolicy, info)).toBe("5000000");
  });

  it("returns 0 when the tx does not spend the treasury (claim/cancel)", () => {
    const info = {
      inputs: [{ output: { address: "addr_vesting" } }],
      outputs: [{ output: { address: "addr_payee", amount: [{ unit: "lovelace", quantity: "9000000" }] } }],
    };
    expect(outflowLovelaceWith(treasury, receiptPolicy, info)).toBe("0");
  });

  it("returns null when the transaction is unknown", () => {
    expect(outflowLovelaceWith(treasury, receiptPolicy, null)).toBeNull();
  });
});
