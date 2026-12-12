import { randomUUID } from "node:crypto";

import type { Role } from "@fiscus/core";
import { and, eq, ilike } from "drizzle-orm";

import type { PlatformDb } from "./db/client.js";
import {
  directoryAddresses,
  directoryPeople,
  type DirectoryAddressRow,
  type DirectoryPersonRow,
} from "./db/schema.js";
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

function toPerson(row: DirectoryPersonRow, addresses: DirectoryAddressRow[]): DirectoryPerson {
  return {
    id: row.id,
    tenantId: row.tenantId,
    displayName: row.displayName,
    email: row.email,
    entity: row.entity,
    department: row.department,
    roleHint: row.roleHint,
    addresses: addresses
      .filter((a) => a.personId === row.id)
      .map((a) => ({ id: a.id, address: a.address, network: a.network, label: a.label })),
  };
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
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
  db: PlatformDb,
  input: CreatePersonInput,
): Promise<DirectoryPerson> {
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.insert(directoryPeople).values({
    id,
    tenantId: input.tenantId,
    displayName: input.displayName,
    email: input.email ?? null,
    entity: input.entity ?? null,
    department: input.department ?? null,
    roleHint: input.roleHint ?? null,
    createdBy: input.actor,
    updatedAt: now,
  });
  for (const a of input.addresses ?? []) {
    try {
      await db.insert(directoryAddresses).values({
        id: randomUUID(),
        tenantId: input.tenantId,
        personId: id,
        address: a.address,
        network: a.network ?? null,
        label: a.label ?? null,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new DirectoryError("address_already_registered", 409);
      throw error;
    }
  }
  await writeAudit(db, { tenantId: input.tenantId, actor: input.actor, action: "directory.create", target: id });
  const person = await getPerson(db, input.tenantId, id);
  if (!person) throw new DirectoryError("not_found", 404);
  return person;
}

export async function getPerson(
  db: PlatformDb,
  tenantId: string,
  id: string,
): Promise<DirectoryPerson | null> {
  const [row] = await db
    .select()
    .from(directoryPeople)
    .where(and(eq(directoryPeople.tenantId, tenantId), eq(directoryPeople.id, id)))
    .limit(1);
  if (!row) return null;
  const addresses = await db
    .select()
    .from(directoryAddresses)
    .where(and(eq(directoryAddresses.tenantId, tenantId), eq(directoryAddresses.personId, id)));
  return toPerson(row, addresses);
}

export async function listPeople(
  db: PlatformDb,
  tenantId: string,
  search?: string,
): Promise<DirectoryPerson[]> {
  const where = search
    ? and(eq(directoryPeople.tenantId, tenantId), ilike(directoryPeople.displayName, `%${search}%`))
    : eq(directoryPeople.tenantId, tenantId);
  const people = await db
    .select()
    .from(directoryPeople)
    .where(where)
    .orderBy(directoryPeople.displayName);
  const addresses = await db
    .select()
    .from(directoryAddresses)
    .where(eq(directoryAddresses.tenantId, tenantId));
  return people.map((p) => toPerson(p, addresses));
}

export async function addAddress(
  db: PlatformDb,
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
    await db.insert(directoryAddresses).values({
      id: randomUUID(),
      tenantId: input.tenantId,
      personId: input.personId,
      address: input.address,
      network: input.network ?? null,
      label: input.label ?? null,
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DirectoryError("address_already_registered", 409);
    throw error;
  }
  await writeAudit(db, { tenantId: input.tenantId, actor: input.actor, action: "directory.add_address", target: input.personId });
  const updated = await getPerson(db, input.tenantId, input.personId);
  if (!updated) throw new DirectoryError("not_found", 404);
  return updated;
}

export async function resolveAddress(
  db: PlatformDb,
  tenantId: string,
  address: string,
): Promise<{ personId: string; displayName: string } | null> {
  const [row] = await db
    .select({
      personId: directoryAddresses.personId,
      displayName: directoryPeople.displayName,
    })
    .from(directoryAddresses)
    .innerJoin(
      directoryPeople,
      and(
        eq(directoryPeople.id, directoryAddresses.personId),
        eq(directoryPeople.tenantId, directoryAddresses.tenantId),
      ),
    )
    .where(
      and(eq(directoryAddresses.tenantId, tenantId), eq(directoryAddresses.address, address)),
    )
    .limit(1);
  return row ?? null;
}


export interface UpdatePersonInput {
  tenantId: string;
  id: string;
  actor: string;
  displayName?: string;
  email?: string | null;
  entity?: string | null;
  department?: string | null;
  roleHint?: string | null;
}

/** Rename or re-describe a directory person. Addresses have their own route. */
export async function updatePerson(
  db: PlatformDb,
  input: UpdatePersonInput,
): Promise<DirectoryPerson> {
  const person = await getPerson(db, input.tenantId, input.id);
  if (!person) throw new DirectoryError("not_found", 404);
  let displayName = person.displayName;
  if (input.displayName !== undefined) {
    const trimmed = input.displayName.trim();
    if (trimmed.length === 0 || trimmed.length > 120) {
      throw new DirectoryError("invalid_display_name");
    }
    displayName = trimmed;
  }

  await db
    .update(directoryPeople)
    .set({
      displayName,
      email: input.email === undefined ? person.email : input.email,
      entity: input.entity === undefined ? person.entity : input.entity,
      department: input.department === undefined ? person.department : input.department,
      roleHint: input.roleHint === undefined ? person.roleHint : input.roleHint,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(directoryPeople.id, input.id));
  await writeAudit(db, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "directory.update",
    target: input.id,
  });

  const updated = await getPerson(db, input.tenantId, input.id);
  if (!updated) throw new DirectoryError("not_found", 404);
  return updated;
}
