import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { bundleNativeEngine } from "../scripts/bundle-native-engine.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const coreSrc = join(root, "packages/core/src");

// The native bundler swaps every core import of `./assets.js` for the player's `core-assets.mjs`,
// so a value core imports from there and the shim lacks fails the desktop build at link time.
// Read as text: importing the shim needs the engine's global `tn` and its three classes.
it("the player's core-assets shim exports every value core imports from ./assets.js", () => {
  const shimSource = readFileSync(
    join(root, "packages/runtime-native/src/engine/player/core-assets.mjs"),
    "utf8",
  );
  const shim = new Set(
    [...shimSource.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/gm)].map(
      ([, name]) => name,
    ),
  );
  const wanted = new Set();
  for (const file of readdirSync(coreSrc, { recursive: true })) {
    if (!String(file).endsWith(".ts")) continue;
    const source = readFileSync(join(coreSrc, String(file)), "utf8");
    for (const [, names] of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.{1,2}\/(?:[\w-]+\/)*assets\.js"/g))
      for (const name of names.split(",").map((part) => part.trim()))
        if (name && !name.startsWith("type ")) wanted.add(name.split(/\s+as\s+/)[0]);
  }
  expect(wanted.size).toBeGreaterThan(0);
  expect([...wanted].filter((name) => !shim.has(name))).toEqual([]);
});

// The shim refuses an option it does not know. Core once sent an option before the shim knew it, so every
// desktop game stopped at start with TN_NATIVE_ASSET_OPTIONS_UNSUPPORTED.
it("the player's core-assets shim accepts every option core itself passes to createAssetLoader", () => {
  const shimSource = readFileSync(
    join(root, "packages/runtime-native/src/engine/player/core-assets.mjs"),
    "utf8",
  );
  const known = shimSource.match(/!\[([^\]]*)\]\.includes\(key\)/)?.[1].match(/\w+/g) ?? [];
  const call = readFileSync(join(coreSrc, "game-startup.ts"), "utf8").match(
    /createAssetLoader\(\s*\{([^}]*)\}/,
  )?.[1];
  const sent = [...(call ?? "").matchAll(/(?:^|,)\s*(\w+)\s*(?=[:,]|$)/g)].map(([, name]) => name);
  expect(sent).toContain("renderer");
  expect(sent.filter((name) => !known.includes(name))).toEqual([]);
});

// A game imports these from "@threenative/core" itself. The bundler sent them to core's browser loader, and
// a game with `fetchAsset` could not be built for desktop: "No matching export ... compressedFormatFor".
it("a game can import every value that core's index exports from ./assets.js", async () => {
  const index = readFileSync(join(coreSrc, "index.ts"), "utf8");
  const names = [...index.matchAll(/^export \{([^}]*)\} from "\.\/assets\.js"/gm)]
    .flatMap(([, list]) => list.split(","))
    .map((name) => name.trim())
    .filter(Boolean);
  expect(names).toContain("fetchAsset");
  const dir = mkdtempSync(join(tmpdir(), "tn-assets-import-"));
  try {
    for (const name of names) {
      const entry = join(dir, `${name}.mjs`);
      writeFileSync(entry, `import { ${name} } from "@threenative/core"; globalThis.used = ${name};\n`);
      const outfile = join(dir, `${name}.js`);
      await bundleNativeEngine({ entry, outfile, boot: false, host: false });
      expect(readFileSync(outfile, "utf8"), name).not.toContain("core/src/assets.ts");
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
