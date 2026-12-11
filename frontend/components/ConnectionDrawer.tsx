"use client";

import { useEffect, useState } from "react";

/** The one place to change the chain provider, shared by both surfaces. */
export default function ConnectionDrawer({
  open,
  initial,
  onClose,
  onSave,
}: {
  open: boolean;
  initial: string;
  onClose: () => void;
  onSave: (url: string) => void;
}) {
  const [value, setValue] = useState(initial);

  useEffect(() => {
    if (open) setValue(initial);
  }, [open, initial]);

  if (!open) return null;

  const save = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSave(trimmed);
    onClose();
  };

  return (
    <div className="provider-drawer" role="dialog" aria-label="Chain connection">
      <label className="field-label" htmlFor="provider-url">
        Blockfrost-compatible provider
      </label>
      <div className="row">
        <input
          id="provider-url"
          className="grow"
          placeholder="https://<key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && save()}
        />
        <button onClick={save} disabled={!value.trim()}>
          Save
        </button>
        <button className="secondary" onClick={onClose}>
          Cancel
        </button>
      </div>
      <p className="hint">Stored in this browser. Nothing secret is bundled.</p>
    </div>
  );
}
