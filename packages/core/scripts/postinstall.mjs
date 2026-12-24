#!/usr/bin/env node
import { applyThreePatch } from "./apply-three-patch.mjs";
import { runMcpSetup } from "./ensure-mcp.mjs";
import { requireScaffold } from "./require-scaffold.mjs";

try {
  requireScaffold();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
await applyThreePatch();
runMcpSetup();
