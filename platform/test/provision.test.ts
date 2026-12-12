import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { paymentKeyHashOf, type ChainProvider } from "@fiscus/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildTenantParameters,
  deploymentForProvision,
  prepareProvision,
  ProvisionError,
  submitProvision,
} from "../src/provision.js";
import { getTenant, createTenant } from "../src/tenants.js";
import { setupTestDb, teardownTestDb, type TestDb } from "./helpers.js";

const OWNER_ADDRESS =
  "addr_test1qppw3ucur0gj3jtzz88zde7hecazmy48c4hjdkaq2ha4cjm9pyvrtkdce3j6aukkcujx9su9g29jnt5amchrjwa5mcuqwlq5uy";
const OWNER_KEY_HASH = paymentKeyHashOf(OWNER_ADDRESS);

let ctx: TestDb;
let previousDeploymentsDir: string | undefined;
let deployments: string;

const fakeProvider = {
  fetchAddressUTxOs: async () => [],
} as unknown as ChainProvider;

beforeAll(async () => {
  deployments = mkdtempSync(join(tmpdir(), "fiscus-deployments-"));
  previousDeploymentsDir = process.env.PLATFORM_DEPLOYMENTS_DIR;
  process.env.PLATFORM_DEPLOYMENTS_DIR = deployments;
  ctx = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb(ctx);
  if (previousDeploymentsDir === undefined) delete process.env.PLATFORM_DEPLOYMENTS_DIR;
  else process.env.PLATFORM_DEPLOYMENTS_DIR = previousDeploymentsDir;
  rmSync(deployments, { recursive: true, force: true });
});

describe("provision parameters", () => {
  const tenant = {
    id: "t",
    name: "acme",
    network: "preprod",
    ownerKeyHash: OWNER_KEY_HASH,
  } as never;

  it("forces the Owner as admin and defaults", () => {
    const parameters = buildTenantParameters(tenant, OWNER_ADDRESS, {
      members: [OWNER_KEY_HASH, "member-2"],
      threshold: 2,
    });
    expect(parameters.admin).toBe(OWNER_KEY_HASH);
    expect(parameters.threshold).toBe(2);
    expect(parameters.allowlist).toContain(OWNER_ADDRESS);
    expect(parameters.categories).toContain("payroll");
  });

  it("rejects an owner address that is not the tenant owner", () => {
    const other =
      "addr_test1qrgkurjazrl2mke3ejuy8y458yzfpctht44x2vstg4qyqhu6ldxyuyvvq70lezpzdnazq9ymgvlxgdq4ag5hd89cemcqrzmgd7";
    expect(() => buildTenantParameters(tenant, other)).toThrow(ProvisionError);
  });

  it("rejects a threshold above the member count", () => {
    expect(() =>
      buildTenantParameters(tenant, OWNER_ADDRESS, { members: [OWNER_KEY_HASH], threshold: 2 }),
    ).toThrow(ProvisionError);
  });

  it("rejects a single-approver treasury (threshold below 2)", () => {
    expect(() =>
      buildTenantParameters(tenant, OWNER_ADDRESS, { members: [OWNER_KEY_HASH], threshold: 1 }),
    ).toThrow(ProvisionError);
  });
});

describe("two-phase provisioning", () => {
  it("creates and indexes the deployment record once", async () => {
    const tenant = await createTenant(ctx.db, {
      name: "proto",
      network: "preprod",
      ownerKeyHash: OWNER_KEY_HASH,
      actor: "operator",
    });
    const record = await deploymentForProvision(ctx.db, tenant, OWNER_ADDRESS, {
      members: [OWNER_KEY_HASH, "member-2"],
      threshold: 2,
    });
    expect(record.tenant).toBe("proto");
    expect(record.completed).toEqual([]);
    const stored = await getTenant(ctx.db, tenant.id);
    expect(stored?.deploymentPath).toBe("proto.json");
    const again = await deploymentForProvision(ctx.db, tenant, OWNER_ADDRESS);
    expect(again.tenant).toBe("proto");
  });

  it("derives signless steps and reports no pending transaction", async () => {
    const tenant = await createTenant(ctx.db, {
      name: "proto2",
      network: "preprod",
      ownerKeyHash: OWNER_KEY_HASH,
      actor: "operator",
    });
    const settingsSeed = { txHash: "aa", outputIndex: 0 };
    const walletSeed = { txHash: "bb", outputIndex: 0 };
    writeFileSync(
      join(deployments, "proto2.json"),
      JSON.stringify({
        version: 1,
        tenant: "proto2",
        network: "preprod",
        parameters: buildTenantParameters(tenant, OWNER_ADDRESS, {
          members: [OWNER_KEY_HASH, "member-2"],
          threshold: 2,
        }),
        scripts: {
          settings: { seed: settingsSeed, tokenName: "settings", policyId: "settings-policy" },
          wallet: {
            seed: walletSeed,
            tokenName: "fiscus-proto2",
            scriptHash: "wallet-hash",
            address: "addr_test1w",
          },
        },
        completed: ["settings", "wallet"],
        txs: { settings: "aa", wallet: "bb" },
      }),
    );

    const provider = {
      fetchAddressUTxOs: async () => [
        {
          input: { txHash: "bb", outputIndex: 0 },
          output: { address: "addr_test1w", amount: [{ unit: "lovelace", quantity: "2000000" }] },
        },
      ],
    } as unknown as ChainProvider;
    const prepared = await prepareProvision(ctx.db, provider, {
      tenantId: tenant.id,
      actor: "operator",
      ownerAddress: OWNER_ADDRESS,
    });
    expect(prepared.step).toBeNull();
    expect(prepared.completed).toEqual(
      expect.arrayContaining(["settings", "wallet", "spenders", "receipt", "done"]),
    );
  });

  it("refuses a submit for a step that is not pending", async () => {
    const tenant = await createTenant(ctx.db, {
      name: "proto3",
      network: "preprod",
      ownerKeyHash: OWNER_KEY_HASH,
      actor: "operator",
    });
    await deploymentForProvision(ctx.db, tenant, OWNER_ADDRESS, {
      members: [OWNER_KEY_HASH, "member-2"],
      threshold: 2,
    });
    await expect(
      submitProvision(ctx.db, fakeProvider, {
        tenantId: tenant.id,
        actor: "operator",
        step: "wallet",
        tx: "deadbeef",
      }),
    ).rejects.toMatchObject({ message: "expected_step_settings", status: 409 });
  });
});
