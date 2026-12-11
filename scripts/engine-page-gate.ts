// PRD-967 phase 2: the minimal template's own game runs as one HTML page on the full-engine folder,
// and its playtests pass the same as on the generated project. Run after `pnpm wasm:build` and
// `pnpm --filter threenative build`:
//   pnpm exec tsx scripts/engine-page-gate.ts [--out <dir>]
// It scaffolds the template from the local packages, runs every scenario on the project, builds the
// game as one module with the engine names external, writes the page, serves the folder from a second
// origin, runs the same scenarios on the page, and fails unless both runs pass every scenario.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { type Server, createServer } from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProject } from "../packages/create-threenative/src/index.js";
import { WEBGPU_BROWSER_ARGS } from "../packages/playtest/src/runner/browser.js";
import { provideDisplay } from "../packages/playtest/src/runner/captureEnvironment.js";
import { singlePageHtml } from "../packages/threenative/scripts/single-page.mjs";
import { runAsync } from "./lib/exec.js";
import { packageLocalFramework } from "./visual-gate.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILT_ENGINE = path.join(REPO, "packages/threenative/dist/engine");
const flag = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const TYPES: Record<string, string> = {
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".glb": "model/gltf-binary",
  ".md": "text/markdown",
};

/** Scenario name -> pass, from `threenative-playtest --summary` output lines. */
export function scenarioResults(output: string): Map<string, boolean> {
  const results = new Map<string, boolean>();
  for (const line of output.split("\n")) {
    const match = /"scenarioSummary":\{.*?"pass":(true|false),"scenario":"([^"]+)"/u.exec(line);
    if (match) results.set(match[2] as string, match[1] === "true");
  }
  return results;
}

/** What keeps the page from matching the project, as messages; empty means parity. */
export function parityProblems(
  project: Map<string, boolean>,
  page: Map<string, boolean>,
): string[] {
  const problems: string[] = [];
  if (project.size === 0) problems.push("the project ran no scenario");
  for (const [name, pass] of project) {
    if (!pass) problems.push(`${name} fails on the project`);
    if (!page.has(name)) problems.push(`${name} did not run on the page`);
    else if (pass && !page.get(name))
      problems.push(`${name} passes on the project but fails on the page`);
  }
  for (const name of page.keys())
    if (!project.has(name)) problems.push(`${name} ran on the page only`);
  return problems;
}

/** A static folder server with CORS, as a CDN would answer. */
function serveFolder(dir: string): Promise<Server> {
  const server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://cdn").pathname);
    const file = path.join(dir, pathname);
    if (!file.startsWith(dir) || !existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "access-control-allow-origin": "*",
    });
    response.end(await readFile(file));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function playtest(cwd: string, serverCommand: string, log: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "pnpm",
      [
        "exec",
        "threenative-playtest",
        "--scenario",
        "playtests/*.playtest.json",
        "--browser-recipe",
        "webgpu",
        "--headed",
        "--summary",
        "--server-command",
        serverCommand,
      ],
      { cwd, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", async () => {
      await writeFile(log, output);
      resolve(output);
    });
  });
}

/** The page's status line text after it loads from file://, or null once the game removed it. */
async function hostStatuses(page: string): Promise<Record<"file" | "iframe", string | null>> {
  const { chromium } = createRequire(path.join(REPO, "packages/playtest/package.json"))(
    "playwright",
  ) as typeof import("@playwright/test");
  // The playtests' own WebGPU launch on a private display: headless Chromium has no adapter here,
  // so it would take the Three.js fallback and never load the engine Wasm this probe is about.
  const display = await provideDisplay();
  const browser = await chromium.launch({
    headless: false,
    args: [...WEBGPU_BROWSER_ARGS],
    env: display.env as Record<string, string>,
  });
  // The page on 127.0.0.1, embedded by a host on localhost: a cross-origin iframe.
  const pageServer = await serveFolder(path.dirname(page));
  const host = createServer((_request, response) => {
    const at = pageServer.address();
    const port = at !== null && typeof at !== "string" ? at.port : 0;
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      `<!doctype html><title>host</title><iframe src="http://127.0.0.1:${port}/${path.basename(page)}" style="width:640px;height:480px;border:0"></iframe>`,
    );
  });
  await new Promise<void>((resolve) => host.listen(0, "localhost", () => resolve()));
  const statusOf = async (frame: import("@playwright/test").Frame): Promise<string | null> => {
    await frame
      .waitForFunction(
        () => document.getElementById("tn-status")?.textContent?.startsWith("Starting") !== true,
        null,
        { timeout: 60_000 },
      )
      .catch(() => undefined);
    return await frame.evaluate(() => document.getElementById("tn-status")?.textContent ?? null);
  };
  try {
    const fileTab = await browser.newPage();
    await fileTab.goto(`file://${page}`);
    const file = await statusOf(fileTab.mainFrame());
    const hostTab = await browser.newPage();
    const at = host.address();
    await hostTab.goto(`http://localhost:${at !== null && typeof at !== "string" ? at.port : 0}/`);
    const frame = await (await hostTab.waitForSelector("iframe")).contentFrame();
    const iframe = frame === null ? "the iframe did not load" : await statusOf(frame);
    return { file, iframe };
  } finally {
    await browser.close();
    host.close();
    pageServer.close();
    await display.release();
  }
}

async function main(): Promise<void> {
  // --engine <dir>: another folder (the RED runs use a broken copy). --project <dir>: reuse a
  // finished project run from an earlier --out, so a page-only rerun takes minutes.
  const ENGINE = path.resolve(flag("--engine") ?? BUILT_ENGINE);
  const reuse = flag("--project");
  const out = flag("--out")
    ? path.resolve(flag("--out") as string)
    : await mkdtemp(path.join(os.tmpdir(), "tn-engine-page-gate-"));
  await mkdir(out, { recursive: true });
  // --folder-url <url>: the published folder (jsDelivr) instead of a local one; only the game's
  // own assets are then served from here.
  const folderUrlFlag = flag("--folder-url");
  const published =
    folderUrlFlag === undefined ? undefined : new URL(folderUrlFlag.replace(/\/?$/u, "/")).href;
  const read = async (file: string): Promise<Buffer> => {
    if (published === undefined) return await readFile(path.join(ENGINE, file));
    const response = await fetch(new URL(file, published));
    if (!response.ok)
      throw new Error(
        `TN_ENGINE_PAGE_GATE: ${new URL(file, published).href} answered ${response.status}.`,
      );
    return Buffer.from(await response.arrayBuffer());
  };
  if (published === undefined && !existsSync(path.join(ENGINE, "importmap.json")))
    throw new Error(
      `TN_ENGINE_PAGE_GATE: ${ENGINE} is not built. Run \`pnpm wasm:build\`, then \`pnpm --filter threenative build\`.`,
    );
  const importMap = JSON.parse((await read("importmap.json")).toString("utf8"));

  // The project, from the local packages, exactly as `pnpm create threenative` makes it.
  const project = path.join(reuse ? path.resolve(reuse) : out, "minimal");
  const projectLog = path.join(path.dirname(project), "project-playtest.log");
  let projectOutput: string;
  if (reuse) projectOutput = await readFile(projectLog, "utf8");
  else {
    const packageSources = await packageLocalFramework(out);
    await createProject({ install: true, packageSources, target: project, template: "minimal" });
    await runAsync("pnpm", ["build:web"], project);
    projectOutput = await playtest(
      project,
      "pnpm exec vite preview --host 127.0.0.1 --port $PORT --strictPort",
      projectLog,
    );
  }

  // The same game as one module, with every name the folder provides left external.
  await writeFile(
    path.join(project, "vite.single.config.mjs"),
    `import { defineConfig } from "vite";
export default defineConfig({
  build: {
    outDir: "single", emptyOutDir: true, cssCodeSplit: false, minify: false,
    lib: { entry: "src/main.ts", formats: ["es"], fileName: () => "game.mjs" },
    rollupOptions: { external: ${JSON.stringify(Object.keys(importMap.imports))} },
  },
});
`,
  );
  await runAsync("pnpm", ["exec", "vite", "build", "-c", "vite.single.config.mjs"], project);
  const single = path.join(project, "single");
  const cssFile = (await readdir(single)).find((file) => file.endsWith(".css"));

  // The folder as a CDN serves it: the engine, plus the game's cooked assets under game/.
  const cdn = path.join(out, "cdn");
  if (published === undefined) await cp(ENGINE, cdn, { recursive: true });
  const dist = path.join(project, "dist");
  await mkdir(path.join(cdn, "game"), { recursive: true });
  for (const entry of await readdir(dist, { withFileTypes: true }))
    if (entry.isFile() && entry.name !== "index.html")
      await cp(path.join(dist, entry.name), path.join(cdn, "game", entry.name));
  const server = await serveFolder(cdn);
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no CDN port");
  const pageDir = path.join(out, "page");
  await mkdir(pageDir, { recursive: true });
  await writeFile(
    path.join(pageDir, "index.html"),
    singlePageHtml({
      folderUrl: published ?? `http://127.0.0.1:${address.port}/`,
      assetsUrl: `http://127.0.0.1:${address.port}/game/`,
      importMap,
      css: cssFile ? await readFile(path.join(single, cssFile), "utf8") : "",
      js: await readFile(path.join(single, "game.mjs"), "utf8"),
      title: "minimal",
    }),
  );
  await writeFile(
    path.join(out, "serve-page.mjs"),
    `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const page = readFileSync(${JSON.stringify(path.join(pageDir, "index.html"))});
createServer((request, response) => {
  if (new URL(request.url, "http://page").pathname !== "/") return response.writeHead(404).end();
  response.writeHead(200, { "content-type": "text/html" }).end(page);
}).listen(Number(process.argv[2]), "127.0.0.1");
`,
  );
  try {
    const pageOutput = await playtest(
      project,
      `node ${path.join(out, "serve-page.mjs")} $PORT`,
      path.join(out, "page-playtest.log"),
    );
    const projectResults = scenarioResults(projectOutput);
    const problems = parityProblems(projectResults, scenarioResults(pageOutput));
    // The page from file:// and in a cross-origin iframe: the status line goes away once the
    // engine loaded, or says what failed.
    const hosts = await hostStatuses(path.join(pageDir, "index.html"));
    for (const [where, status] of Object.entries(hosts))
      if (status !== null) problems.push(`from ${where} the page says: ${status}`);
    // Which folder this report qualifies: the release re-checks it against the packed manifest.
    const engineManifest = await read("manifest.json");
    const report = {
      engine: {
        url: published ?? null,
        version: (JSON.parse(engineManifest.toString("utf8")) as { version?: string }).version,
        manifestSha256: createHash("sha256").update(engineManifest).digest("hex"),
      },
      pass: problems.length === 0,
      scenarios: [...projectResults.keys()],
      hosts,
      problems,
      out,
    };
    await writeFile(
      path.join(out, "engine-page-gate.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    console.log(JSON.stringify(report, null, 2));
    if (problems.length > 0) process.exitCode = 1;
  } finally {
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main();
