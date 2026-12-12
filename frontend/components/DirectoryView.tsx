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
  const [busyId, setBusyId] = useState<string | null>(null);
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

  if (people.length === 0) {
    return (
      <div className="empty">
        No people in the directory yet. Add them through the platform API.
      </div>
    );
  }

  return (
    <section>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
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
                <button
                  className="secondary"
                  onClick={() => void save(person)}
                  disabled={!changed || busyId === person.id}
                >
                  {busyId === person.id ? "Saving…" : savedId === person.id ? "Saved" : "Save"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
