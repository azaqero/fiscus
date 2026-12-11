// drizzle-kit hardcodes `"public"."table"` in FK references, which breaks
// schema-scoped tests (temp schema + search_path). Strip the schema prefix so
// foreign keys resolve relative to the active search_path.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../src/db/migrations", import.meta.url));
let patched = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
  const path = join(dir, file);
  const source = readFileSync(path, "utf-8");
  const next = source.replace(/"public"\./g, "");
  if (next !== source) {
    writeFileSync(path, next);
    patched += 1;
  }
}
console.log(`patched ${patched} migration file(s)`);
