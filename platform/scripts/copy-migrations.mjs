// Copy SQL migrations next to the compiled server so `node dist/server.js` can
// apply them at startup (tsc does not copy non-TS files).
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src/db/migrations", import.meta.url));
const dest = fileURLToPath(new URL("../dist/db/migrations", import.meta.url));

rmSync(dest, { recursive: true, force: true });
if (existsSync(src)) {
  mkdirSync(fileURLToPath(new URL("../dist/db", import.meta.url)), { recursive: true });
  cpSync(src, dest, { recursive: true });
  console.log("copied migrations to dist/db/migrations");
}
