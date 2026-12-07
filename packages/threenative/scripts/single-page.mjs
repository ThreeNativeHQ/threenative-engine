// One HTML file that runs a game on the full-engine folder (PRD-967): an import map from the
// folder's importmap.json, made absolute against the folder URL, then the game's CSS and module
// inline. `<base>` points at the folder's `game/` assets, where the engine resolves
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

export function singlePageHtml({ folderUrl, importMap, css, js, title = "ThreeNative game" }) {
  if (!folderUrl.endsWith("/")) throw new Error(`folderUrl must end with "/": ${folderUrl}`);
  const map = JSON.stringify(absoluteImportMap(importMap, folderUrl), null, 1);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<base href="${new URL("game/", folderUrl).href}">
<link rel="icon" href="favicon.svg">
<style>${css.replaceAll("</style", "<\\/style")}</style>
<script type="importmap">${inline(map)}</script>
</head>
<body>
<main id="app"></main>
<script type="module">
${inline(js)}
</script>
</body>
</html>
`;
}
