import { hostDocument } from "./platform.js";

/**
 * The init record a game needs before it starts (owner, 2026-12-15: "game shouldnt even start if it
 * doesnt have this threenative.config.ts").
 *
 * `globalThis.__TN_INIT__` says which supported route set the page up:
 * - `{ route: "project", game }`: tooling that loaded `threenative.config.ts` wrote it. That is the
 *   `threenative()` Vite plugin (dev and build), `threenative build`, and the native bundlers when
 *   they are given the project directory.
 * - `{ route: "standalone", game }`: a one-file page with no project. The Zero Build file
 *   (`threenative.mjs`) writes it, and the no-build guide's page writes it by hand.
 *
 * It is a correctness check, not an authenticity check: JavaScript can write any global. It stops
 * the accident the owner hit, a game that only installed `@threenative/core` and took every default
 * in silence. `__TN_GAME__` alone is a telemetry name and does not count. A standalone start is
 * reported on every launch, so a project cannot take that route in silence.
 */
export const INIT_GLOBAL = "__TN_INIT__";

export interface IThreeNativeInit {
  readonly route: "project" | "standalone";
  readonly game: string;
}

// No copyable standalone line here: an agent on a core-only install would paste it and carry on.
// A one-file page reads its route in the guides.
const FIX =
  "Scaffold a project with `npm create threenative@latest my-game` (or `pnpm create threenative my-game`). A project that only installed @threenative/core moves its game code into that new project's src/; do not wire it by hand. A generated project that lost its setup restores threenative.config.ts at its root and threenative() first in the plugins of vite.config.ts, and a native build runs through `threenative build`. A one-file HTML page with no project and no npm install follows docs/guides/zero-build.md or docs/guides/no-build.md instead.";

/** Returns the page's init record, or throws `TN_CONFIG_MISSING` / `TN_CONFIG_INIT_INVALID` with the fix. */
export function assertThreeNativeInit(): IThreeNativeInit {
  const scope = globalThis as Record<string, unknown>;
  const record = scope[INIT_GLOBAL];
  if (record === undefined || record === null) {
    const named =
      typeof scope.__TN_GAME__ === "string"
        ? ` The page sets __TN_GAME__ (${JSON.stringify(scope.__TN_GAME__)}), which only names the game for telemetry and initializes nothing.`
        : "";
    throw new Error(
      `TN_CONFIG_MISSING: this game was not initialized through create-threenative, so it does not start (no globalThis.${INIT_GLOBAL} record).${named} ${FIX}`,
    );
  }
  const { route, game } = record as Partial<IThreeNativeInit>;
  if (
    typeof record !== "object" ||
    (route !== "project" && route !== "standalone") ||
    typeof game !== "string" ||
    game.trim().length === 0
  ) {
    let shown: string;
    try {
      shown = JSON.stringify(record) ?? String(record);
    } catch {
      shown = String(record);
    }
    throw new Error(
      `TN_CONFIG_INIT_INVALID: globalThis.${INIT_GLOBAL} is ${shown}, and it must be { route: "project" | "standalone", game: "<non-empty name>" }, so the game does not start. Do not write it by hand in a project: rebuild with threenative() in vite.config.ts or \`threenative build\`. ${FIX}`,
    );
  }
  // The one-file route inside a project: core came from npm and Vite serves or builds it. Where the package
  // manager skips install scripts, this line was the last way past the scaffold. An HTML page loads
  // core from a file no bundler touches, so it has no `import.meta.env.MODE`; the engine's own HTML folder blanks it
  // in its Vite config. The access stays literal, because Vite replaces exactly that expression
  // (see `game-dev-tools.ts`).
  if (
    route === "standalone" &&
    hostDocument() !== undefined &&
    (import.meta as ImportMeta & { env?: Record<"MODE", string | undefined> }).env?.MODE !==
      undefined
  )
    throw new Error(
      `TN_SCAFFOLD_REQUIRED: this page declares the one-file HTML route, but Vite runs it with @threenative/core from npm, so it is a project and the game does not start. ${FIX}`,
    );
  return { game, route };
}
