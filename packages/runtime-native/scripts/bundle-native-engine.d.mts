/** Bundles a portable game entry against the native engine's imports (PRD-531). */
export function bundleNativeEngine(options: {
  entry: string;
  outfile: string;
  boot?: boolean;
  /** esbuild `define` substitutions (identifier to JSON text), for a script entry that is configured at build time. */
  define?: Record<string, string>;
  /** Install the player's core host (rAF, timers, `performance`, the canvas global) before a script entry; booted games always get it. */
  host?: boolean;
  /** The game's project directory. Its `threenative.config.ts` is loaded and validated by the project's own create-threenative (`loadConfig`); only then does the bundle carry the `__TN_INIT__` record `game.start()` checks. A missing, unloadable or invalid config rejects with its `TN_CONFIG_*` code. Without `project`, a bundle that starts a game fails with `TN_CONFIG_MISSING`. */
  project?: string;
  /** The game's name (default: the config's `app.name`), written to `__TN_GAME__` ahead of every module for error telemetry (PRD-905); omitted writes nothing. */
  gameName?: string;
  /** Prevents launch environment variables from enabling dev telemetry in the shipped bundle. */
  production?: boolean;
  /** The renderer engine's name, written to `__TN_ENGINE__` the same way (PRD-905). */
  engine?: string;
}): Promise<{ outfile: string; bytes: number; profile: { engine: "native"; gameRuntime: "v8" } }>;

/** Cooks a project's assets decoder-free into `<bundle dir>/native/assets.tnpk`; returns that path, or undefined when the game has no assets to pack. */
export function cookNativeEngineAssets(options: {
  project: string;
  outfile: string;
  /** Asset source dir; defaults to the project's `assets` config `source`. */
  source?: string;
  /** Whether the player that ships decodes packed animation clips; true by default. */
  acl?: boolean;
}): Promise<string | undefined>;

/** Whether `file` sits under `directory`, joined by `path.sep` (a Windows importer uses `\`). */
export function insideDirectory(file: string, directory: string, path?: { sep: string }): boolean;
