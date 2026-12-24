#!/usr/bin/env node
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

// The package ships `src/`, which the native bundler compiles, so the JSDoc in `dist/*.js` is a second
// copy: 170 KB packed. A minifier would also drop the `@__PURE__` marks that let a game shed unused
// code, so this removes whole-line JSDoc blocks only, and fails if the program changes with them.
const dist = path.resolve(fileURLToPath(import.meta.url), "..", "..", "dist");
const code = (text) => transformSync(text, { minifyWhitespace: true }).code;

for (const name of readdirSync(dist, { recursive: true })) {
  if (!name.endsWith(".js")) continue;
  const file = path.join(dist, name);
  const before = readFileSync(file, "utf8");
  const after = before.replace(/^[ \t]*\/\*\*(?:(?!\*\/)[\s\S])*\*\/[ \t]*\n/gmu, "");
  if (code(after) !== code(before))
    throw new Error(`TN_CORE_DIST_COMMENTS: removing the comments changed the code of ${name}`);
  writeFileSync(file, after);
}
