import { spawn } from "node:child_process";
import path from "node:path";

// Local-only demo runner: spawns `just demo` from the repository root and
// streams its stdout/stderr to the browser. This is the same script the CLI
// runs (ephemeral Yaci devnet, three throwaway keys, full flow). It must not be
// exposed on a remote deployment: it starts local processes.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  // Next runs from frontend/; the repo root is one level up.
  const repoRoot = path.resolve(process.cwd(), "..");

  // Force NODE_ENV=production for the child: the Next dev server runs with
  // NODE_ENV=development, and a child `next build` (if the demo chain includes
  // one) refuses to run under development. Production is the safe default for
  // the tools the demo invokes.
  const child = spawn("just", ["demo"], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: "production",
      NO_COLOR: "1",
      FORCE_COLOR: "0",
      TERM: "dumb",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const push = (buf: Buffer) => {
        try {
          controller.enqueue(encoder.encode(buf.toString("utf8")));
        } catch {
          /* stream closed */
        }
      };
      child.stdout.on("data", push);
      child.stderr.on("data", push);
      child.on("error", (err: Error) => {
        push(Buffer.from(`\n[error] could not start "just demo": ${err.message}\n`));
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
      child.on("close", (code: number | null) => {
        push(Buffer.from(`\n[demo exited with code ${code ?? "?"}]\n`));
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      child.kill("SIGTERM");
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
