import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "tsx/esm/api";

// Plain-JS entry so source trees (tests, tsx) can run the TypeScript gather worker. The built
// package never uses this file: lightmap-bake.ts points at the emitted lightmap-gather-worker.js.
const here = dirname(fileURLToPath(import.meta.url));
register();
await import(`${pathToFileURL(here).href}/lightmap-gather-worker.ts`);
