// The two AST call sites in this package (PRD-942). The TypeScript 6 compiler cost 4.3 MB in every
// scaffolded game to find import declarations and property positions; `@babel/parser` parses the
// same TypeScript — `satisfies`, `as const` and `import type` included — for half a megabyte that
// is already in the tree. Both sites read only node kinds, names and `start`/`end`.
import { type ParserPlugin, parse } from "@babel/parser";
import type { Node, Program } from "@babel/types";

/**
 * The program `source` parses to. `errorRecovery` keeps the partial tree the compiler's parser also
 * returned, so a syntax error in a game file is reported by Vite against that file rather than here.
 */
export function parseProgram(source: string, file: string): Program {
  // A `.tsx` game file (the kits' React HUD) needs JSX on top of the TypeScript plugin.
  const plugins: ParserPlugin[] = ["typescript"];
  if (/\.[jt]sx$/u.test(file)) plugins.push("jsx");
  return parse(source, { errorRecovery: true, plugins, sourceType: "module" }).program;
}

/**
 * A node's source offset. Babel's types mark `start`/`end` optional while the parser fills both on
 * every node, so an absent one is a broken parser contract: throwing names it instead of silently
 * editing the file at byte 0.
 */
export function offset(node: Node, which: "start" | "end"): number {
  const value = node[which];
  if (typeof value !== "number")
    throw new Error(`TN_AST_SPAN: a ${node.type} node has no ${which} offset`);
  return value;
}
