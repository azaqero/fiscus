import type { NextConfig } from "next";
import path from "node:path";

// Local-first: the frontend runs with the Next dev server (no static export).
// The demo runner uses a server route that spawns the local `just demo`.
//
// The off-chain package is a `file:` workspace dependency (symlinked to
// ../off-chain). Turbopack restricts resolution to the project root by default,
// so widen the root to the repository root and transpile the package's ESM.
const repoRoot = path.resolve(process.cwd(), "..");

const nextConfig: NextConfig = {
  transpilePackages: ["@fiscus/core"],
  turbopack: { root: repoRoot },
  // Do not generate AGENTS.md/CLAUDE.md files inside the app on build.
  agentRules: false,
};

export default nextConfig;
