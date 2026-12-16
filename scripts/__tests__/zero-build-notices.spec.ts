import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ZERO_BUILD_ENTRY,
  ZERO_BUILD_NOTICES,
  buildZeroBuild,
  bundledThirdParty,
  noticeProblems,
  renderNotices,
  sha256Of,
} from "../../packages/core/scripts/build-zero-build.mjs";
import { makeTempDirSync } from "../../test-support/temp-dir.js";

/**
 * `threenative` has no dependencies: it redistributes the third-party code it bundles. Its tarball
 * must carry each bundled package's name, version and full license text, derived from the build's
 * own input graph (Agy packaging review 1: the 0.3.37 tarball carried none for three-mesh-bvh or
 * zustand, and only an SPDX line for three).
 */
function tree(packages: Record<string, { pkg: object; files: Record<string, string> }>): string {
  const root = makeTempDirSync("tn-zero-build-notices-");
  for (const [dir, { pkg, files }] of Object.entries(packages)) {
    mkdirSync(path.join(root, dir), { recursive: true });
    writeFileSync(path.join(root, dir, "package.json"), JSON.stringify(pkg));
    for (const [name, body] of Object.entries(files))
      writeFileSync(path.join(root, dir, name), body);
  }
  return root;
}

const MIT = (who: string) =>
  `MIT License\r\n\r\nCopyright (c) ${who}\r\n\r\nPermission is hereby granted...\r\n`;

describe("bundledThirdParty (from the build's input graph)", () => {
  // Built inside each test, so the test's own cleanup removes it.
  const fixture = () =>
    tree({
      "node_modules/.pnpm/zed@2.0.0/node_modules/zed": {
        pkg: { name: "zed", version: "2.0.0", license: "MIT" },
        files: { LICENSE: MIT("Zed") },
      },
      "node_modules/@scope/lib": {
        pkg: { name: "@scope/lib", version: "1.0.0", license: "MIT" },
        files: { "LICENSE.md": MIT("Scope") },
      },
      "packages/first-party": { pkg: { name: "first", version: "0.0.1" }, files: {} },
    });
  const inputs = {
    "node_modules/.pnpm/zed@2.0.0/node_modules/zed/index.js": {},
    "node_modules/.pnpm/zed@2.0.0/node_modules/zed/lib/a.js": {},
    "node_modules/@scope/lib/dist/x.js": {},
    "packages/first-party/index.js": {},
  };

  it("lists each bundled package once, sorted, with its full license text and no first-party code", () => {
    const found = bundledThirdParty(inputs, fixture());
    expect(found.map((item) => `${item.name}@${item.version}`)).toEqual([
      "@scope/lib@1.0.0",
      "zed@2.0.0",
    ]);
    expect(found[1]).toMatchObject({ license: "MIT", licenseFiles: ["LICENSE"] });
    expect(found[1]?.text).toBe(
      "MIT License\n\nCopyright (c) Zed\n\nPermission is hereby granted...",
    );
  });

  it("stops the build when a bundled package ships no license file, or an empty one", () => {
    for (const files of [{}, { LICENSE: "  \n" }] as Record<string, string>[]) {
      const bare = tree({
        "node_modules/bare": { pkg: { name: "bare", version: "1.0.0" }, files },
      });
      expect(() => bundledThirdParty({ "node_modules/bare/index.js": {} }, bare)).toThrow(
        /TN_ZERO_BUILD_NOTICE_MISSING: bare@1.0.0/u,
      );
    }
    expect(() => bundledThirdParty({ "node_modules/ghost/index.js": {} }, fixture())).toThrow(
      /TN_ZERO_BUILD_NOTICE_MISSING: node_modules\/ghost/u,
    );
  });

  it("renders the same notices for the same graph", () => {
    const found = bundledThirdParty(inputs, fixture());
    expect(renderNotices("1.2.3", found)).toBe(
      renderNotices("1.2.3", [...found].reverse().reverse()),
    );
  });
});

describe("noticeProblems (built and packed notices against the manifest)", () => {
  const items = [
    {
      name: "three",
      version: "0.187.0",
      license: "MIT",
      licenseFiles: ["LICENSE"],
      text: "Copyright © three.js authors\nMIT",
    },
    {
      name: "zustand",
      version: "5.0.14",
      license: "MIT",
      licenseFiles: ["LICENSE"],
      text: "Copyright (c) 2019 Paul Henschel\nMIT",
    },
  ];
  const manifest = {
    three: "0.187.0",
    thirdParty: items.map(({ text, ...rest }) => ({ ...rest, sha256: sha256Of(text) })),
  };
  const notices = renderNotices("0.3.37", items);

  it("accepts whole notices", () => expect(noticeProblems(manifest, notices)).toEqual([]));

  it("keeps a license text whose own rule lines are longer than the section rule (LLVM)", () => {
    const llvm = {
      name: "compiler-rt",
      version: "emscripten 6.0.11",
      license: "Apache-2.0 WITH LLVM-exception",
      licenseFiles: ["compiler-rt.txt"],
      text: `${"=".repeat(78)}\nThe LLVM Project is under the Apache License v2.0\n${"=".repeat(78)}\nbody`,
    };
    const all = [...items, llvm];
    const claimed = {
      three: "0.187.0",
      thirdParty: all.map(({ text, ...rest }) => ({ ...rest, sha256: sha256Of(text) })),
    };
    expect(noticeProblems(claimed, renderNotices("0.3.37", all))).toEqual([]);
  });

  it.each([
    ["missing notices", manifest, undefined, /missing or empty/u],
    ["empty notices", manifest, "", /missing or empty/u],
    ["a manifest that lists nothing", { three: "0.187.0" }, notices, /lists no bundled/u],
    [
      "a changed license text",
      manifest,
      notices.replace("Paul Henschel", "Someone"),
      /changed the license text of zustand/u,
    ],
    [
      "an omitted section",
      manifest,
      renderNotices("0.3.37", items.slice(0, 1)),
      /no section for zustand@5.0.14/u,
    ],
    [
      "an extra section",
      { ...manifest, thirdParty: manifest.thirdParty.slice(0, 1) },
      notices,
      /does not list: zustand/u,
    ],
    [
      "an unlisted Three.js",
      { ...manifest, thirdParty: manifest.thirdParty.slice(1) },
      renderNotices("0.3.37", items.slice(1)),
      /omits the bundled three@0.187.0/u,
    ],
  ])("refuses %s", (_name, claimed, text, problem) => {
    expect(noticeProblems(claimed, text).join("\n")).toMatch(problem);
  });
});

// The real graph on this checkout: needs core's built dist (`pnpm --filter @threenative/core build`).
const CORE_DIST = path.resolve(import.meta.dirname, "../../packages/core/dist/index.js");
describe.skipIf(!existsSync(CORE_DIST))("the real Zero Build", () => {
  it("declares the standalone init record game.start() checks, because this route has no project", async () => {
    const outdir = makeTempDirSync("tn-zero-build-marker-");
    await buildZeroBuild({ outdir });
    const entry = readFileSync(path.join(outdir, ZERO_BUILD_ENTRY), "utf8");
    // The banner is the file's first statement, ahead of every bundled module.
    const banner = entry.split("\n")[0] ?? "";
    expect(banner).toMatch(/^globalThis\.__TN_INIT__\s*\?\?=\s*\{\s*route:\s*"standalone"/u);
    // Run it: an empty realm gets the standalone record, and a record the page wrote first is kept.
    const fresh: Record<string, unknown> = {};
    new Function("globalThis", banner)(fresh);
    expect(fresh.__TN_INIT__).toEqual({ route: "standalone", game: "zero-build" });
    const project = { route: "project", game: "fox" };
    const kept: Record<string, unknown> = { __TN_INIT__: project };
    new Function("globalThis", banner)(kept);
    expect(kept.__TN_INIT__).toBe(project);
    expect(entry).toContain("TN_CONFIG_MISSING");
    expect(entry).toContain("TN_CONFIG_STANDALONE");
  });

  it("packs every bundled package's full installed license text", async () => {
    const outdir = makeTempDirSync("tn-zero-build-real-");
    const manifest = await buildZeroBuild({ outdir });
    const notices = readFileSync(path.join(outdir, ZERO_BUILD_NOTICES), "utf8");
    expect(manifest.files.map((file) => file.path)).toEqual(
      [ZERO_BUILD_NOTICES, ZERO_BUILD_ENTRY].sort(),
    );
    expect(manifest.thirdParty.map((item) => item.name)).toEqual(
      expect.arrayContaining(["three", "three-mesh-bvh", "zustand"]),
    );
    const coreRequire = path.resolve(import.meta.dirname, "../../packages/core/node_modules");
    for (const item of manifest.thirdParty) {
      const installed = readFileSync(
        path.join(coreRequire, item.name, item.licenseFiles[0] ?? "LICENSE"),
        "utf8",
      )
        .replace(/\r\n?/gu, "\n")
        .trimEnd();
      expect(notices).toContain(`${item.name}@${item.version} (${item.license})`);
      expect(notices).toContain(installed);
    }
    expect(noticeProblems(manifest, notices)).toEqual([]);
  }, 120_000);
});
