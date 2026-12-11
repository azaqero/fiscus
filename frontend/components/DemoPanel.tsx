"use client";

import { useRef, useState } from "react";

// Streams the real `just demo` output from the local Next server route.
// This is not a simulation: the server spawns the same script the CLI runs.
export default function DemoPanel() {
  const [log, setLog] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    setLog("");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/demo", {
        method: "POST",
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`demo route returned ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        setLog((prev) => prev + decoder.decode(value, { stream: true }));
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  return (
    <div className="stack">
      <div className="row">
        <button onClick={run} disabled={running}>
          {running ? "Running…" : "Run the real 2-of-3 demo"}
        </button>
        {running && (
          <button className="secondary" onClick={stop}>
            Stop
          </button>
        )}
        <span className="muted small">
          Spawns <code>just demo</code> locally (Yaci devnet). Takes a few minutes.
        </span>
      </div>
      {error && <p className="error small">⚠ {error}</p>}
      {log && <pre className="log">{log}</pre>}
      {!log && !running && (
        <p className="muted small">
          Tip: run <code>just demo</code> in a terminal for the same flow if you
          prefer.
        </p>
      )}
    </div>
  );
}
