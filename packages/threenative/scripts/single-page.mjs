// One HTML file that runs a game on the full-engine folder (PRD-967): an import map from the
// folder's importmap.json, made absolute against the folder URL, then the game's CSS and module
// inline. `<base>` points at the game's assets (by default the folder's `game/`), where the engine resolves
// assets.manifest.json; the icon link keeps the browser from asking the page's host for one.

/** The import map with every entry resolved against `folderUrl` (which ends with "/"). */
export function absoluteImportMap(importMap, folderUrl) {
  return {
    imports: Object.fromEntries(
      Object.entries(importMap.imports).map(([name, entry]) => [
        name,
        new URL(entry, folderUrl).href,
      ]),
    ),
  };
}

/** `</script` inside inline code would end the element early. */
const inline = (code) => code.replaceAll("</script", "<\\/script");

export function singlePageHtml({
  folderUrl,
  importMap,
  css,
  js,
  title = "ThreeNative game",
  assetsUrl = new URL("game/", folderUrl).href,
}) {
  if (!folderUrl.endsWith("/")) throw new Error(`folderUrl must end with "/": ${folderUrl}`);
  const map = JSON.stringify(absoluteImportMap(importMap, folderUrl), null, 1);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<base href="${assetsUrl}">
<link rel="icon" href="favicon.svg">
<style>${css.replaceAll("</style", "<\\/style")}</style>
<style>#tn-status{position:fixed;top:1rem;left:1rem;right:1rem;margin:0;color:#f2f2f2;font:15px/1.4 system-ui,sans-serif;white-space:pre-wrap;z-index:1}</style>
<script type="importmap">${inline(map)}</script>
</head>
<body>
<main id="app"></main>
<p id="tn-status" role="status">Starting ThreeNative. If this line stays, this page cannot run module scripts or reach ${folderUrl}.</p>
<script type="module">
document.getElementById("tn-status")?.remove();
${inline(js)}
</script>
<script>
// Say which stage failed, on the page, instead of leaving it blank. This classic script runs
// while the page parses, before the deferred module above runs: a file of the engine folder
// that did not download fails the module above (its error event); an engine that stopped while
// it loaded throws before the game's first line. The game's own first line removes this status.
(() => {
  const status = document.getElementById("tn-status");
  const show = (text) => { if (status.isConnected) status.textContent = text; };
  document.currentScript.previousElementSibling.addEventListener("error", () =>
    show("ThreeNative did not load from ${folderUrl}: a file did not download (network, content security policy or host)."));
  addEventListener("error", (event) => show("The game did not start: " + event.message));
  addEventListener("unhandledrejection", (event) =>
    show("The game did not start: " + (event.reason?.message ?? event.reason)));
})();
</script>
</body>
</html>
`;
}
