"use client";

import { useCallback, useEffect, useState } from "react";

import { api, type DirectoryPerson } from "@/lib/api";
import { short } from "@/components/widgets";

export default function DirectoryView({
  tenantId,
  canWrite,
}: {
  tenantId: string;
  canWrite: boolean;
}) {
  const [people, setPeople] = useState<DirectoryPerson[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [addressDrafts, setAddressDrafts] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await api.directory(tenantId);
      setPeople(rows);
      setDrafts(Object.fromEntries(rows.map((row) => [row.id, row.displayName])));
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (person: DirectoryPerson) => {
    const name = (drafts[person.id] ?? "").trim();
    if (!name || name === person.displayName) return;
    setBusyId(person.id);
    setError(null);
    try {
      await api.updatePerson(tenantId, person.id, name);
      setSavedId(person.id);
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const create = async () => {
    const displayName = newName.trim();
    if (!displayName) return;
    setCreating(true);
    setError(null);
    try {
      await api.createPerson(tenantId, { displayName });
      setNewName("");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const addAddress = async (person: DirectoryPerson) => {
    const address = (addressDrafts[person.id] ?? "").trim();
    if (!address) return;
    setBusyId(person.id);
    setError(null);
    try {
      await api.addAddress(tenantId, person.id, { address });
      setAddressDrafts((current) => ({ ...current, [person.id]: "" }));
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const addPersonForm = canWrite ? (
    <div className="row directory-add">
      <input
        className="grow"
        aria-label="New person name"
        placeholder="New person name"
        value={newName}
        onChange={(event) => setNewName(event.target.value)}
      />
      <button onClick={() => void create()} disabled={creating || !newName.trim()}>
        {creating ? "Adding…" : "Add person"}
      </button>
    </div>
  ) : null;

  return (
    <section>
      {addPersonForm}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {people.length === 0 ? (
        <div className="empty">
          No people in the directory yet.
          {canWrite ? " Add the first person above." : " Ask an owner or payroll manager to add people."}
        </div>
      ) : (
        <ul className="directory-list">
          {people.map((person) => {
            const draft = drafts[person.id] ?? person.displayName;
            const changed = draft.trim() !== person.displayName;
            return (
              <li className="directory-row" key={person.id}>
                <div className="directory-main">
                  {canWrite ? (
                    <input
                      className="grow"
                      aria-label={`Name for ${person.displayName}`}
                      value={draft}
                      onChange={(event) =>
                        setDrafts((current) => ({ ...current, [person.id]: event.target.value }))
                      }
                    />
                  ) : (
                    <span className="directory-name">{person.displayName}</span>
                  )}
                  <span className="member-tags">
                    {person.addresses.map((entry) => (
                      <em className="tag" key={entry.id} title={entry.address}>
                        {short(entry.address, 8, 6)}
                      </em>
                    ))}
                  </span>
                </div>
                {canWrite && (
                  <div className="row directory-row-actions">
                    <input
                      className="grow"
                      aria-label={`New address for ${person.displayName}`}
                      placeholder="addr_test1…"
                      value={addressDrafts[person.id] ?? ""}
                      onChange={(event) =>
                        setAddressDrafts((current) => ({
                          ...current,
                          [person.id]: event.target.value,
                        }))
                      }
                    />
                    <button
                      className="secondary"
                      onClick={() => void addAddress(person)}
                      disabled={busyId === person.id || !(addressDrafts[person.id] ?? "").trim()}
                    >
                      Add address
                    </button>
                    <button
                      className="secondary"
                      onClick={() => void save(person)}
                      disabled={!changed || busyId === person.id}
                    >
                      {busyId === person.id
                        ? "Saving…"
                        : savedId === person.id
                          ? "Saved"
                          : "Save"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
