#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { startCalibratorView } from "./calibrator-view.js";
import { createCharacterServer } from "./server.js";
import { CharacterSession } from "./session.js";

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

/**
 * Serves the read-only calibrator page for one recipe and closes it on SIGINT or SIGTERM.
 * @situation inspect a character's height ruler, tapes, outline gaps and conform landmarks in a browser while an agent edits it
 * @constraint Only runs on Node.js and binds 127.0.0.1. The page pairs with the code in the printed URL fragment and cannot edit.
 * @override project: open this recipe instead of the first one in the workspace.
 * @requires npm i @threenative/metahuman
 * @example await runCalibratorView("/path/to/character-projects", "hero.tnchar");
 */
export async function runCalibratorView(root = process.cwd(), project?: string): Promise<void> {
  const session = new CharacterSession(root);
  const name = project ?? session.list(0).files[0];
  if (!name) throw new Error("The workspace holds no .tnchar or .humanoit recipe");
  session.open(name);
  const view = await startCalibratorView(session, { root });
  process.stdout.write(`Calibrator view: ${view.url}\n`);
  const stop = () => {
    view.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv[2] === "--view") {
    if (process.argv[3] !== "calibrator") {
      process.stderr.write("Usage: threenative-character-mcp --view calibrator [root] [project]\n");
      process.exit(2);
    }
    runCalibratorView(process.argv[4], process.argv[5]).catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    });
  } else {
    runCharacterServer(process.argv[2]);
  }
}
