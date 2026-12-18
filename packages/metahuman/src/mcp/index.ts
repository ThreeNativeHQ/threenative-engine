#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createCharacterServer } from "./server.js";

/**
 * Starts a stdio MCP server over headless character recipes in one local workspace.
 * @situation use character MCP tools to inspect and edit realistic human meshes without opening an editor
 * @constraint Only runs on Node.js. The root bounds all project reads and writes.
 * @override root: use an explicit existing workspace instead of the current directory.
 * @requires npm i @threenative/metahuman
 * @example runCharacterServer("/path/to/character-projects");
 */
export function runCharacterServer(root = process.cwd()): void {
  serveStdio(() => createCharacterServer(root));
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runCharacterServer(process.argv[2]);
}
