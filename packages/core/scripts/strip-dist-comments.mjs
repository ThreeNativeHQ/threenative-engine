#!/usr/bin/env node
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import ts from "typescript";

// The package ships `src/`, which the native bundler compiles, so the comments in `dist/*.js` are a
// second copy: 193 KB packed. A minifier would also drop the `@__PURE__` marks that let a game shed
// unused code, so this removes whole-line comments only, and fails if the program changes with them.
const dist = path.resolve(fileURLToPath(import.meta.url), "..", "..", "dist");
// License notices (`/*!`) stay in the file and out of the comparison: only their indentation changes.
const code = (text) => transformSync(text, { legalComments: "none", minifyWhitespace: true }).code;

/** Drops whole-line `//` comments. A `//` line of a shader string is code, so halving finds and keeps it. */
function stripLineComments(text) {
  const want = code(text);
  const lines = text.split("\n");
  const dropped = new Set();
  const without = (more) => lines.filter((_, at) => !dropped.has(at) && !more.has(at)).join("\n");
  const drop = (found) => {
    if (found.length === 0) return;
    if (code(without(new Set(found))) === want) for (const at of found) dropped.add(at);
    else if (found.length > 1) {
      const half = found.length >> 1;
      drop(found.slice(0, half));
      drop(found.slice(half));
    }
  };
  drop(lines.flatMap((line, at) => (/^[ \t]*\/\/(?![#@])/u.test(line) ? [at] : [])));
  return without(new Set());
}

/** Drops the indentation outside multi-line template strings: 40 KB packed. */
function stripIndentation(text) {
  const source = ts.createSourceFile("dist.js", text, ts.ScriptTarget.Latest);
  const inString = new Set();
  const visit = (node) => {
    if (ts.isTemplateLiteralToken(node)) {
      const last = source.getLineAndCharacterOfPosition(node.end).line;
      let line = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
      while (line < last) inString.add(++line);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return text
    .split("\n")
    .map((line, at) => (inString.has(at) ? line : line.replace(/^[ \t]+/u, "")))
    .join("\n");
}

for (const name of readdirSync(dist, { recursive: true })) {
  if (!name.endsWith(".js")) continue;
  const file = path.join(dist, name);
  const before = readFileSync(file, "utf8");
  const after = before.replace(/^[ \t]*\/\*\*(?:(?!\*\/)[\s\S])*\*\/[ \t]*\n/gmu, "");
  if (code(after) !== code(before))
    throw new Error(`TN_CORE_DIST_COMMENTS: removing the comments changed the code of ${name}`);
  const text = stripLineComments(after);
  const flat = stripIndentation(text);
  if (code(flat) !== code(text))
    throw new Error(`TN_CORE_DIST_COMMENTS: removing the indentation changed the code of ${name}`);
  writeFileSync(file, flat);
}
