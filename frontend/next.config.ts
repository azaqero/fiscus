import type { NextConfig } from "next";
import path from "node:path";

// Local-first by default: the judged path uses the Next dev server and
// `just frontend`. Set STATIC_EXPORT=1 (or run `just build-static`) to emit a
// static `out/` directory for a host without Node/SSH.
//
// The off-chain package is a `file:` workspace dependency (symlinked to
// ../off-chain). Turbopack restricts resolution to the project root by default,
// so widen the root to the repository root and transpile the package's ESM.
const repoRoot = path.resolve(process.cwd(), "..");
const staticExport = process.env.STATIC_EXPORT === "1";
const staticConfig: Partial<NextConfig> = staticExport
  ? { output: "export", images: { unoptimized: true } }
  : {};

const nextConfig: NextConfig = {
  ...staticConfig,
  transpilePackages: ["@fiscus/core"],
  turbopack: { root: repoRoot },
  // Do not generate AGENTS.md/CLAUDE.md files inside the app on build.
  agentRules: false,
};

export default nextConfig;
