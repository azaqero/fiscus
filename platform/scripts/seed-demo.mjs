// Local demo seed: give one wallet key hash a tenant + role so `/auth/login`
// succeeds and the role-scoped UI has something to show. Idempotent.
//
//   node scripts/seed-demo.mjs --address addr_test1... --name demo --role owner
//   node scripts/seed-demo.mjs --keyhash abcdef...  --name demo --role auditor
//
// Reads PLATFORM_DB_URL (defaults to the local fiscus database).

import { randomUUID } from "node:crypto";
import { argv } from "node:process";

import { paymentKeyHashOf } from "@fiscus/core";
import pg from "pg";

const DEFAULT_DB_URL = "postgres://fiscus:fiscus@localhost:5432/fiscus";

function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
}

function usage(message) {
  if (message) console.error(`error: ${message}\n`);
  console.error(
    "usage: node scripts/seed-demo.mjs (--address <addr> | --keyhash <hash>) " +
      "[--name demo] [--role owner] [--network preprod]",
  );
  process.exit(1);
}

const address = arg("address");
const keyHash = arg("keyhash") ?? (address ? paymentKeyHashOf(address) : null);
if (!keyHash) usage("pass --address or --keyhash");

const name = arg("name", "demo");
const role = arg("role", "owner");
const network = arg("network", "preprod");

const client = new pg.Client({
  connectionString: process.env.PLATFORM_DB_URL ?? DEFAULT_DB_URL,
});

await client.connect();
try {
  await client.query("begin");

  const existing = await client.query("select id from tenants where name = $1", [name]);
  let tenantId = existing.rows[0]?.id;
  if (!tenantId) {
    tenantId = randomUUID();
    await client.query(
      `insert into tenants (id, name, network, owner_key_hash, status, created_at)
       values ($1, $2, $3, $4, 'active', now())`,
      [tenantId, name, network, keyHash],
    );
  }

  await client.query(
    `insert into role_assignments (id, tenant_id, subject_key_hash, role, granted_by, granted_at)
     values ($1, $2, $3, $4, 'seed-demo', now())
     on conflict (tenant_id, subject_key_hash, role) do nothing`,
    [randomUUID(), tenantId, keyHash, role],
  );

  await client.query("commit");
  console.log(`seeded keyHash ${keyHash}`);
  console.log(`tenant "${name}" (${tenantId}) role=${role} network=${network}`);
} catch (error) {
  await client.query("rollback").catch(() => {});
  throw error;
} finally {
  await client.end();
}
