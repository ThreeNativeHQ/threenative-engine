// `game.start()` refuses a page with no init record (TN_CONFIG_MISSING). The engine folder is an
// official one-file route with no project, so loading its core entry declares the standalone route,
// which core reports on each start (TN_CONFIG_STANDALONE). A record written first is kept.
globalThis.__TN_INIT__ ??= {
  route: "standalone",
  game: globalThis.__TN_GAME__ ?? "engine-folder",
};
export * from "@threenative/core";
