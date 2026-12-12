import { config as loadDotenv } from "dotenv";
import { defineConfig } from "vitest/config";

// The treasury integration test needs a live Yaci devnet (INDEXER_URL). When no
// devnet is configured, keep the file out of the run instead of reporting a
// confusing "[skipped]" entry; `just -f devnet/Justfile dev` writes INDEXER_URL
// into ../.env and the test is collected automatically.
for (const path of ["../.env", ".env.local", ".env"]) {
  loadDotenv({ path, override: false });
}

const hasDevnet = (process.env.INDEXER_URL ?? "").trim() !== "";

export default defineConfig({
  test: {
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      ...(hasDevnet ? [] : ["src/treasury.integration.test.ts"]),
    ],
  },
});
