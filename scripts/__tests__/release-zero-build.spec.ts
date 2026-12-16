import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderNotices, sha256Of } from "../../packages/core/scripts/build-zero-build.mjs";
import { makeTempDirSync } from "../../test-support/temp-dir.js";
import { type IPublishPackage, zeroBuildPackFindings } from "../check-publish-state.js";
import {
  packedEngineFolder,
  packedZeroBuild,
  qualifyEnginePage,
  qualifyZeroBuild,
  validateZeroBuild,
} from "../release.js";
import { arm, report } from "./fixtures/zero-build-report.js";

const { resolveReceipts, receiptArtifact, receiptArtifactName } = await import(
  new URL("../release-gate-receipts.mjs", import.meta.url).href
);

/**
 * The npm release protects the Zero Build: the built and the packed artifact must be the bytes
 * their manifest claims for this cohort, and a full four-arm browser report for those bytes must
 * pass before any publish. Agy review 1 found the release path checking none of it.
 */
const BODY = "export const _tnPmremSwaps = 1;\n";
const ARTIFACT: IPublishPackage = {
  directory: "/nowhere",
  manifest: "/nowhere/package.json",
  name: "threenative",
  version: "0.3.37",
};
const CORE: IPublishPackage = { ...ARTIFACT, name: "@threenative/core" };

const THREE_LICENSE = "The MIT License\n\nCopyright © 2010-2026 three.js authors";
const NOTICES = renderNotices("0.3.37", [
  { name: "three", version: "0.187.0", license: "MIT", text: THREE_LICENSE },
]);

function manifest(body = BODY, extra: Record<string, unknown> = {}, notices = NOTICES): string {
  return JSON.stringify({
    name: "threenative-zero-build",
    version: "0.3.37",
    entry: "threenative.mjs",
    three: "0.187.0",
    threePatched: true,
    files: [
      {
        path: "THIRD-PARTY-NOTICES.txt",
        bytes: Buffer.byteLength(notices),
        sha256: sha256Of(notices),
      },
      { path: "threenative.mjs", bytes: Buffer.byteLength(body), sha256: sha256Of(body) },
    ],
    thirdParty: [
      {
        name: "three",
        version: "0.187.0",
        license: "MIT",
        licenseFiles: ["LICENSE"],
        sha256: sha256Of(THREE_LICENSE),
      },
    ],
    ...extra,
  });
}

/** A `threenative` package folder, optionally packed the way `pnpm pack` lays a tarball out. */
function corePackage(files: Record<string, string>): { directory: string; tarball: string } {
  const root = makeTempDirSync("tn-release-zero-build-");
  const directory = path.join(root, "package");
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    fs.writeFileSync(path.join(directory, name), body);
  }
  const tarball = path.join(root, "threenative.tgz");
  execFileSync("tar", ["-czf", tarball, "-C", root, "package"]);
  return { directory, tarball };
}

const BUILT = {
  "package.json": "{}",
  "dist/index.js": "export {};\n",
  "dist/threenative.mjs": BODY,
  "dist/manifest.json": manifest(),
  "dist/THIRD-PARTY-NOTICES.txt": NOTICES,
};
const verifiedReport = (sha256: string, overrides: Record<string, unknown> = {}) => {
  const base = report({ version: "0.3.37", expected: { sha256 } });
  return {
    ...base,
    artifact: { ...base.artifact, sha256 },
    arms: base.arms.map((item) => ({
      ...item,
      modules: [{ url: "u", sha256, bytes: 1, stub: false }],
    })),
    ...overrides,
  };
};

describe("validateZeroBuild (after the release build)", () => {
  it("accepts the built bytes its manifest claims for this version", () => {
    const { directory } = corePackage(BUILT);
    expect(validateZeroBuild(directory, "0.3.37", "0.187.0").sha256).toBe(sha256Of(BODY));
  });

  it.each([
    ["a missing artifact", { "dist/threenative.mjs": undefined }, /is missing/u],
    [
      "an empty artifact",
      { "dist/threenative.mjs": "", "dist/manifest.json": manifest("") },
      /empty/u,
    ],
    ["changed bytes", { "dist/threenative.mjs": `${BODY}//\n` }, /on disk/u],
    [
      "a stale version",
      { "dist/manifest.json": manifest(BODY, { version: "0.3.36" }) },
      /expected 0.3.37/u,
    ],
    ["no patch", { "dist/threenative.mjs": "x", "dist/manifest.json": manifest("x") }, /patch/u],
    // The bundled third-party license notices ship whole, or the release stops.
    ["missing notices", { "dist/THIRD-PARTY-NOTICES.txt": undefined }, /missing or empty/u],
    [
      "empty notices",
      { "dist/THIRD-PARTY-NOTICES.txt": "", "dist/manifest.json": manifest(BODY, {}, "") },
      /missing or empty/u,
    ],
    [
      "notices that differ from the manifest's",
      { "dist/THIRD-PARTY-NOTICES.txt": NOTICES.replace("three.js authors", "nobody") },
      /not the file the manifest lists/u,
    ],
    [
      "a corrupted license text the manifest also claims",
      (() => {
        const bad = NOTICES.replace("three.js authors", "nobody");
        return {
          "dist/THIRD-PARTY-NOTICES.txt": bad,
          "dist/manifest.json": manifest(BODY, {}, bad),
        };
      })(),
      /changed the license text of three/u,
    ],
    [
      "a manifest without its third-party list",
      { "dist/manifest.json": manifest(BODY, { thirdParty: undefined }) },
      /lists no bundled third-party package/u,
    ],
  ])("refuses %s", (_name, change, problem) => {
    const files = Object.fromEntries(
      Object.entries({ ...BUILT, ...change }).filter(([, body]) => body !== undefined),
    ) as Record<string, string>;
    const { directory } = corePackage(files);
    expect(() => validateZeroBuild(directory, "0.3.37", "0.187.0")).toThrow(
      /TN_RELEASE_ZERO_BUILD/u,
    );
    expect(() => validateZeroBuild(directory, "0.3.37", "0.187.0")).toThrow(problem);
  });
});

// The 0.3.38 release qualified a folder it never unpacked: packedZeroBuild extracts only its three
// files, so the engine gate found no dist/engine in the packed tree.
describe("packedEngineFolder (the engine folder npm will serve)", () => {
  it("extracts the packed engine folder", () => {
    const { tarball } = corePackage({
      ...BUILT,
      "dist/engine/manifest.json": "{}",
      "dist/engine/a/x.wasm": "w",
    });
    const folder = packedEngineFolder(tarball, makeTempDirSync("tn-release-engine-x-"));
    expect(fs.readFileSync(path.join(folder, "manifest.json"), "utf8")).toBe("{}");
    expect(fs.readFileSync(path.join(folder, "a/x.wasm"), "utf8")).toBe("w");
  });

  it("refuses a tarball without the engine folder", () => {
    const { tarball } = corePackage(BUILT);
    expect(() => packedEngineFolder(tarball, makeTempDirSync("tn-release-engine-x-"))).toThrow(
      /TN_RELEASE_ENGINE_NOT_PACKED/u,
    );
  });
});

describe("packedZeroBuild (the threenative tarball npm will serve)", () => {
  it("extracts and verifies the packed artifact", () => {
    const { tarball } = corePackage(BUILT);
    const destination = makeTempDirSync("tn-release-zero-build-x-");
    const packed = packedZeroBuild(tarball, "0.3.37", destination, "0.187.0");
    expect(packed.verified.sha256).toBe(sha256Of(BODY));
    expect(fs.readFileSync(path.join(packed.directory, "threenative.mjs"), "utf8")).toBe(BODY);
  });

  it("refuses a tarball without the artifact, its manifest or its notices", () => {
    for (const missing of [
      "dist/threenative.mjs",
      "dist/manifest.json",
      "dist/THIRD-PARTY-NOTICES.txt",
    ]) {
      const { tarball } = corePackage(
        Object.fromEntries(Object.entries(BUILT).filter(([name]) => name !== missing)),
      );
      expect(() =>
        packedZeroBuild(tarball, "0.3.37", makeTempDirSync("tn-release-zero-build-x-"), "0.187.0"),
      ).toThrow(/TN_RELEASE_ZERO_BUILD_NOT_PACKED/u);
    }
  });
});

describe("qualifyZeroBuild (browser gate before publish)", () => {
  const verified = {
    sha256: sha256Of(BODY),
    bytes: BODY.length,
    version: "0.3.37",
    three: "0.187.0",
  };
  const receipt = (body: unknown) => {
    const file = path.join(makeTempDirSync("tn-release-zero-build-r-"), "report.json");
    fs.writeFileSync(file, JSON.stringify(body));
    return file;
  };

  it("accepts a complete four-arm report for these bytes, run locally or as a receipt", () => {
    const good = verifiedReport(verified.sha256);
    expect(() => qualifyZeroBuild("d", verified, { env: {}, runGate: () => good })).not.toThrow();
    expect(() =>
      qualifyZeroBuild("d", verified, {
        env: { GITHUB_ACTIONS: "true", TN_ZERO_BUILD_GATE_REPORT: receipt(good) },
      }),
    ).not.toThrow();
  });

  it.each([
    ["no report", undefined],
    [
      "a software-only diagnostic",
      verifiedReport(sha256Of(BODY), { qualification: "diagnostic", arms: [arm("webgl2")] }),
    ],
    ["another artifact", verifiedReport("b".repeat(64))],
    ["a tampered pass", verifiedReport(sha256Of(BODY), { arms: [], pass: true })],
  ])("refuses %s", (_name, candidate) => {
    expect(() => qualifyZeroBuild("d", verified, { env: {}, runGate: () => candidate })).toThrow(
      /TN_RELEASE_ZERO_BUILD_GATE_RED/u,
    );
  });

  it("makes a hosted runner bring a hardware receipt instead of passing without one", () => {
    expect(() =>
      qualifyZeroBuild("d", verified, {
        env: { GITHUB_ACTIONS: "true" },
        runGate: () => verifiedReport(verified.sha256),
      }),
    ).toThrow(/TN_RELEASE_ZERO_BUILD_RECEIPT_REQUIRED/u);
    expect(() =>
      qualifyZeroBuild("d", verified, {
        env: { TN_ZERO_BUILD_GATE_REPORT: "/nonexistent/report.json" },
      }),
    ).toThrow(/TN_RELEASE_ZERO_BUILD_RECEIPT/u);
  });
});

describe("zeroBuildPackFindings (pnpm publish:check)", () => {
  const contents = (files: Record<string, string>) => ({
    entries: Object.keys(files).sort(),
    text: new Map(Object.entries(files)),
  });

  it("passes a threenative tarball that holds the verified artifact and manifest", () => {
    expect(zeroBuildPackFindings(ARTIFACT, contents(BUILT))).toEqual([]);
    expect(zeroBuildPackFindings({ ...ARTIFACT, name: "@threenative/ui" }, contents({}))).toEqual(
      [],
    );
  });

  // The core tarball is every scaffold's download and has a 4 MB budget: the artifact ships once.
  it("passes a lean core tarball and fails one that still carries the artifact", () => {
    expect(zeroBuildPackFindings(CORE, contents({ "dist/index.js": "" }))).toEqual([]);
    const findings = zeroBuildPackFindings(
      CORE,
      contents({
        "dist/index.js": "",
        "dist/zero-build/threenative.mjs": BODY,
        "dist/zero-build/manifest.json": manifest(),
      }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ package: "@threenative/core", severity: "fail" });
    expect(findings[0]?.detail).toMatch(/ships in the threenative package only/u);
  });

  it.each([
    [
      "no artifact",
      { "dist/threenative.mjs": undefined },
      /threenative.mjs is not in the tarball/u,
    ],
    ["no manifest", { "dist/manifest.json": undefined }, /manifest.json is not in the tarball/u],
    ["changed bytes", { "dist/threenative.mjs": `${BODY}//` }, /the packed manifest says \d+ B/u],
    [
      "another version",
      { "dist/manifest.json": manifest(BODY, { version: "0.3.36" }) },
      /says 0.3.36/u,
    ],
    ["no patch", { "dist/manifest.json": manifest(BODY, { threePatched: false }) }, /patch/u],
    ["no notices", { "dist/THIRD-PARTY-NOTICES.txt": undefined }, /missing or empty/u],
    [
      "corrupted notices",
      { "dist/THIRD-PARTY-NOTICES.txt": NOTICES.replace("three.js authors", "nobody") },
      /not the file the packed manifest lists/u,
    ],
    [
      "no third-party list",
      { "dist/manifest.json": manifest(BODY, { thirdParty: [] }) },
      /lists no bundled third-party package/u,
    ],
  ])("fails a threenative tarball with %s", (_name, change, problem) => {
    const files = Object.fromEntries(
      Object.entries({ ...BUILT, ...change }).filter(([, body]) => body !== undefined),
    ) as Record<string, string>;
    const findings = zeroBuildPackFindings(ARTIFACT, contents(files));
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.severity === "fail")).toBe(true);
    expect(findings.map((finding) => finding.detail).join("\n")).toMatch(problem);
  });
});

describe("the release order", () => {
  // `main` is not callable without a registry and a publish token, so the contract is its order:
  // verify after the build, then pack, verify the packed bytes and qualify them, before the
  // upgrade proof and the first publish.
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "release.ts"), "utf8");
  const main = source.slice(source.indexOf("async function main("));
  const at = (needle: string) => {
    const index = main.indexOf(needle);
    expect(index, needle).toBeGreaterThan(-1);
    return index;
  };

  it("verifies and browser-qualifies the packed Zero Build before anything is published", () => {
    expect(at('run("pnpm", ["build"]')).toBeLessThan(
      at("validateZeroBuild(artifactPackage.directory, core.version)"),
    );
    expect(at("TN_RELEASE_ZERO_BUILD_NOT_PACKED")).toBeLessThan(
      at("validateZeroBuild(artifactPackage"),
    );
    expect(at("TN_RELEASE_ZERO_BUILD_VERSION_SKEW")).toBeLessThan(
      at("validateZeroBuild(artifactPackage"),
    );
    expect(at("packReleaseSet(packages, packed)")).toBeLessThan(
      at("packedZeroBuild(artifactTarball, core.version"),
    );
    expect(at("const artifactTarball = tarballs.threenative;")).toBeLessThan(
      at("packedZeroBuild(artifactTarball"),
    );
    expect(at("packedZeroBuild(artifactTarball")).toBeLessThan(
      at("qualifyZeroBuild(zeroBuild.directory"),
    );
    expect(at("qualifyZeroBuild(zeroBuild.directory")).toBeLessThan(
      at("proveUpgradeFromLatest(packages, tarballs)"),
    );
    expect(at("qualifyZeroBuild(zeroBuild.directory")).toBeLessThan(at("await publishCohort("));
  });

  it("checks the Zero Build tarballs in publish:check", () => {
    const check = fs.readFileSync(
      path.join(import.meta.dirname, "..", "check-publish-state.ts"),
      "utf8",
    );
    expect(check).toMatch(/findings\.push\(\.\.\.zeroBuildPackFindings\(item, contents\)\)/u);
  });
});

// PRD-967: the full-engine folder is qualified the same way: the engine page gate (the minimal
// template on the project and as one page) must pass on these exact folder bytes before publish.
describe("qualifyEnginePage (engine page gate before publish)", () => {
  const folder = () => {
    const dir = makeTempDirSync("tn-release-engine-");
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ version: "0.3.38" }));
    return dir;
  };
  const gate = (dir: string, overrides: Record<string, unknown> = {}) => ({
    pass: true,
    scenarios: ["jump", "sky"],
    problems: [],
    hosts: { file: null, iframe: null },
    engine: {
      version: "0.3.38",
      manifestSha256: sha256Of(fs.readFileSync(path.join(dir, "manifest.json"))),
    },
    ...overrides,
  });

  it("accepts a passing report for this folder, run locally or as a receipt", () => {
    const dir = folder();
    expect(() => qualifyEnginePage(dir, { env: {}, runGate: () => gate(dir) })).not.toThrow();
    const file = path.join(makeTempDirSync("tn-release-engine-r-"), "engine-page-gate.json");
    fs.writeFileSync(file, JSON.stringify(gate(dir)));
    expect(() =>
      qualifyEnginePage(dir, { env: { GITHUB_ACTIONS: "true", TN_ENGINE_PAGE_GATE_REPORT: file } }),
    ).not.toThrow();
  });

  it.each([
    ["no report", () => undefined],
    ["a failing report", (dir: string) => gate(dir, { pass: false, problems: ["sky fails"] })],
    ["a report with no scenario", (dir: string) => gate(dir, { scenarios: [] })],
    [
      "another folder",
      (dir: string) => gate(dir, { engine: { version: "0.3.38", manifestSha256: "c".repeat(64) } }),
    ],
    [
      "a pass that hides problems",
      (dir: string) => gate(dir, { problems: ["from iframe the page says: x"] }),
    ],
  ])("refuses %s", (_name, make) => {
    const dir = folder();
    expect(() => qualifyEnginePage(dir, { env: {}, runGate: () => make(dir) })).toThrow(
      /TN_RELEASE_ENGINE_PAGE_GATE_RED/u,
    );
  });

  it("makes a hosted runner bring a receipt", () => {
    expect(() => qualifyEnginePage(folder(), { env: { GITHUB_ACTIONS: "true" } })).toThrow(
      /TN_RELEASE_ENGINE_PAGE_RECEIPT_REQUIRED/u,
    );
  });
});

// PRD-987: seven of the last eight releases failed after 6-19 minutes of setup with
// TN_RELEASE_ZERO_BUILD_RECEIPT_REQUIRED. `npm-release.yml` resolves the promotion proof's GPU
// receipt for this exact source tree before any setup step, and a missing one fails in seconds.
describe("the npm release resolves the promotion proof's gate receipts", () => {
  const TREE = "d".repeat(40);

  function artifact(overrides: Record<string, unknown> = {}) {
    return {
      created_at: "2026-12-15T00:00:00Z",
      expired: false,
      id: 99,
      name: receiptArtifactName(TREE),
      workflow_run: { id: 42 },
      ...overrides,
    };
  }

  function resolve({
    listed,
    files = ["zero-build-report.json", "engine-page-report.json"],
  }: { listed?: unknown; files?: string[] } = {}) {
    const outDir = makeTempDirSync("tn-release-gate-receipts-");
    const calls: string[][] = [];
    const env: NodeJS.ProcessEnv = { GITHUB_ENV: path.join(outDir, "github-env") };
    const result = resolveReceipts({
      tree: TREE,
      repository: "ThreeNativeHQ/threenative-engine",
      outDir,
      env,
      log: { log: () => undefined },
      run: (args: string[]) => {
        calls.push(args);
        if (args[0] === "api") return JSON.stringify(listed ?? { artifacts: [artifact()] });
        for (const file of files) fs.writeFileSync(path.join(outDir, file), "{}");
        return "";
      },
    });
    return { calls, env, outDir, result };
  }

  it("takes the newest unexpired receipt for the tree and exports both paths", () => {
    expect(
      receiptArtifact(
        {
          artifacts: [
            artifact({ created_at: "2026-12-14T00:00:00Z", id: 1 }),
            artifact({ created_at: "2026-12-15T00:00:00Z", id: 2 }),
            artifact({ created_at: "2026-12-16T00:00:00Z", expired: true, id: 3 }),
            artifact({ name: receiptArtifactName("e".repeat(40)) }),
          ],
        },
        TREE,
      ),
    ).toMatchObject({ id: 2, workflow_run: { id: 42 } });
    const { calls, env, outDir, result } = resolve();
    expect(result).toEqual({
      enginePage: path.join(outDir, "engine-page-report.json"),
      zeroBuild: path.join(outDir, "zero-build-report.json"),
    });
    expect(calls[0]).toEqual([
      "api",
      `repos/ThreeNativeHQ/threenative-engine/actions/artifacts?name=${receiptArtifactName(TREE)}&per_page=10`,
    ]);
    expect(calls[1]).toEqual([
      "run",
      "download",
      "42",
      "--repo",
      "ThreeNativeHQ/threenative-engine",
      "-n",
      receiptArtifactName(TREE),
      "-D",
      outDir,
    ]);
    expect(fs.readFileSync(String(env.GITHUB_ENV), "utf8")).toContain(
      `TN_ZERO_BUILD_GATE_REPORT=${path.join(outDir, "zero-build-report.json")}`,
    );
    expect(fs.readFileSync(String(env.GITHUB_ENV), "utf8")).toContain(
      `TN_ENGINE_PAGE_GATE_REPORT=${path.join(outDir, "engine-page-report.json")}`,
    );
  });

  it("fails before any download when the tree has no receipt", () => {
    const outDir = makeTempDirSync("tn-release-gate-receipts-");
    expect(() =>
      resolveReceipts({
        tree: TREE,
        repository: "ThreeNativeHQ/threenative-engine",
        outDir,
        env: {},
        log: { log: () => undefined },
        run: (args: string[]) => {
          if (args[0] === "api")
            return JSON.stringify({ artifacts: [artifact({ expired: true })] });
          throw new Error("must not download");
        },
      }),
    ).toThrow(/TN_RELEASE_GATE_RECEIPTS_MISSING/u);
  });

  it("refuses an artifact that does not carry both reports", () => {
    expect(() => resolve({ files: ["zero-build-report.json"] })).toThrow(
      /TN_RELEASE_GATE_RECEIPTS_INCOMPLETE/u,
    );
  });

  it("accepts receipts a caller supplied, without asking GitHub", () => {
    const dir = makeTempDirSync("tn-release-gate-receipts-supplied-");
    const zeroBuild = path.join(dir, "z.json");
    const enginePage = path.join(dir, "e.json");
    fs.writeFileSync(zeroBuild, "{}");
    fs.writeFileSync(enginePage, "{}");
    expect(
      resolveReceipts({
        tree: TREE,
        repository: "ThreeNativeHQ/threenative-engine",
        outDir: dir,
        env: { TN_ZERO_BUILD_GATE_REPORT: zeroBuild, TN_ENGINE_PAGE_GATE_REPORT: enginePage },
        log: { log: () => undefined },
        run: () => {
          throw new Error("must not call GitHub");
        },
      }),
    ).toEqual({ enginePage, zeroBuild });
  });
});
