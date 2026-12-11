import { randomUUID } from "node:crypto";

import type { Role } from "@fiscus/core";

import type { Queryable } from "./db/client.js";
import { writeAudit } from "./repo.js";

export class DirectoryError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export interface DirectoryAddress {
  id: string;
  address: string;
  network: string | null;
  label: string | null;
}

export interface DirectoryPerson {
  id: string;
  tenantId: string;
  displayName: string;
  email: string | null;
  entity: string | null;
  department: string | null;
  roleHint: string | null;
  addresses: DirectoryAddress[];
}

/** Person view filtered by the viewer's roles: full PII only for owner/payroll. */
export interface DirectoryPersonView {
  id: string;
  displayName: string;
  roleHint: string | null;
  addresses: DirectoryAddress[];
  email?: string | null;
  entity?: string | null;
  department?: string | null;
}

export function serializePerson(person: DirectoryPerson, roles: Role[]): DirectoryPersonView {
  const view: DirectoryPersonView = {
    id: person.id,
    displayName: person.displayName,
    roleHint: person.roleHint,
    addresses: person.addresses,
  };
  if (roles.includes("owner") || roles.includes("payroll")) {
    view.email = person.email;
    view.entity = person.entity;
    view.department = person.department;
  }
  return view;
}

interface PersonRow {
  id: string;
  tenant_id: string;
  display_name: string;
  email: string | null;
  entity: string | null;
  department: string | null;
  role_hint: string | null;
}

interface AddressRow {
  id: string;
  person_id: string;
  address: string;
  network: string | null;
  label: string | null;
}

function toPerson(row: PersonRow, addresses: AddressRow[]): DirectoryPerson {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    displayName: row.display_name,
    email: row.email,
    entity: row.entity,
    department: row.department,
    roleHint: row.role_hint,
    addresses: addresses
      .filter((a) => a.person_id === row.id)
      .map((a) => ({ id: a.id, address: a.address, network: a.network, label: a.label })),
  };
}

export interface CreatePersonInput {
  tenantId: string;
  displayName: string;
  email?: string | null;
  entity?: string | null;
  department?: string | null;
  roleHint?: string | null;
  addresses?: { address: string; network?: string | null; label?: string | null }[];
  actor: string;
}

export async function createPerson(
  db: Queryable,
  input: CreatePersonInput,
): Promise<DirectoryPerson> {
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.query(
    `INSERT INTO directory_people
       (id, tenant_id, display_name, email, entity, department, role_hint, created_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      input.tenantId,
      input.displayName,
      input.email ?? null,
      input.entity ?? null,
      input.department ?? null,
      input.roleHint ?? null,
      input.actor,
      now,
    ],
  );
  for (const a of input.addresses ?? []) {
    try {
      await db.query(
        `INSERT INTO directory_addresses (id, tenant_id, person_id, address, network, label)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), input.tenantId, id, a.address, a.network ?? null, a.label ?? null],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new DirectoryError("address_already_registered", 409);
      }
      throw error;
    }
  }
  await writeAudit(db, { tenantId: input.tenantId, actor: input.actor, action: "directory.create", target: id });
  const person = await getPerson(db, input.tenantId, id);
  if (!person) throw new DirectoryError("not_found", 404);
  return person;
}

export async function getPerson(
  db: Queryable,
  tenantId: string,
  id: string,
): Promise<DirectoryPerson | null> {
  const { rows } = await db.query(
    "SELECT * FROM directory_people WHERE tenant_id = $1 AND id = $2",
    [tenantId, id],
  );
  const row = rows[0] as unknown as PersonRow | undefined;
  if (!row) return null;
  const { rows: addrRows } = await db.query(
    "SELECT id, person_id, address, network, label FROM directory_addresses WHERE tenant_id = $1 AND person_id = $2",
    [tenantId, id],
  );
  return toPerson(row, addrRows as unknown as AddressRow[]);
}

export async function listPeople(
  db: Queryable,
  tenantId: string,
  search?: string,
): Promise<DirectoryPerson[]> {
  const { rows } = await db.query(
    search
      ? "SELECT * FROM directory_people WHERE tenant_id = $1 AND display_name ILIKE $2 ORDER BY display_name"
      : "SELECT * FROM directory_people WHERE tenant_id = $1 ORDER BY display_name",
    search ? [tenantId, `%${search}%`] : [tenantId],
  );
  const people = rows as unknown as PersonRow[];
  const { rows: addrRows } = await db.query(
    "SELECT id, person_id, address, network, label FROM directory_addresses WHERE tenant_id = $1",
    [tenantId],
  );
  const addresses = addrRows as unknown as AddressRow[];
  return people.map((p) => toPerson(p, addresses));
}

export async function addAddress(
  db: Queryable,
  input: {
    tenantId: string;
    personId: string;
    address: string;
    network?: string | null;
    label?: string | null;
    actor: string;
  },
): Promise<DirectoryPerson> {
  const person = await getPerson(db, input.tenantId, input.personId);
  if (!person) throw new DirectoryError("not_found", 404);
  try {
    await db.query(
      `INSERT INTO directory_addresses (id, tenant_id, person_id, address, network, label)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), input.tenantId, input.personId, input.address, input.network ?? null, input.label ?? null],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new DirectoryError("address_already_registered", 409);
    }
    throw error;
  }
  await writeAudit(db, { tenantId: input.tenantId, actor: input.actor, action: "directory.add_address", target: input.personId });
  const updated = await getPerson(db, input.tenantId, input.personId);
  if (!updated) throw new DirectoryError("not_found", 404);
  return updated;
}

export async function resolveAddress(
  db: Queryable,
  tenantId: string,
  address: string,
): Promise<{ personId: string; displayName: string } | null> {
  const { rows } = await db.query(
    `SELECT p.id AS person_id, p.display_name
       FROM directory_addresses a
       JOIN directory_people p ON p.id = a.person_id AND p.tenant_id = a.tenant_id
      WHERE a.tenant_id = $1 AND a.address = $2`,
    [tenantId, address],
  );
  const row = rows[0] as { person_id: string; display_name: string } | undefined;
  return row ? { personId: row.person_id, displayName: row.display_name } : null;
}
