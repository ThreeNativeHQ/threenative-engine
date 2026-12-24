import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderNotices, sha256Of } from "../../packages/core/scripts/build-zero-build.mjs";
import { makeTempDirSync } from "../../test-support/temp-dir.js";
import {
  ALL_MODES,
  FAILURE_PROBES,
  failureProblems,
  guideExample,
  hardwareAdapter,
  jumped,
  parseGateArgs,
  parseModes,
  qualificationOf,
  requestAllowed,
  validateGateReport,
} from "../zero-build-gate.mjs";
import {
  type IZeroBuildObject,
  type IZeroBuildStore,
  WRITE_ONCE_PREREQUISITE,
  parseReleaseArgs,
  publishObjects,
  stage,
  uploadRefusals,
  withLocalLock,
} from "../zero-build-release.mjs";
import {
  EXPECTED,
  IDENTITY,
  NVIDIA,
  SHA,
  arm,
  probe,
  report,
} from "./fixtures/zero-build-report.js";

/**
 * The Zero Build release evidence must fail closed: a partial, tampered or software-only gate report
 * never qualifies a release, staging hashes the real bytes, and a published version is never
 * overwritten. These are the regressions Agy review 1 and the parent's guard probe reproduced.
 */
const withArm = (mode: string, extra: Record<string, unknown>) =>
  report({ arms: ALL_MODES.map((name) => (name === mode ? arm(name, extra) : arm(name))) });

describe("the Zero Build gate arguments", () => {
  it("accepts the four known modes, each once", () => {
    expect(parseModes("webgl2,webgpu,iframe,file")).toEqual([...ALL_MODES]);
    expect(parseGateArgs([]).modes).toEqual([...ALL_MODES]);
  });

  it.each(["", "wegbpu", "webgl2,webgl2", "webgl2,", " "])(
    "refuses the mode list '%s'",
    (value) => {
      expect(() => parseModes(value)).toThrow(/TN_ZERO_BUILD_GATE_BAD_MODES/u);
    },
  );

  it.each([
    [["--modes"]],
    [["--out", "--modes", "webgl2"]],
    [["--mode", "webgl2"]],
    [["--url", "https://cdn.example.com/x.mjs"]],
    [["--url", "https://cdn.example.com/x.mjs", "--expect-sha256", SHA]],
    [
      [
        "--url",
        "https://a.test/x.mjs",
        "--expect-sha256",
        SHA,
        "--expect-version",
        "1.2.3",
        "--artifact-dir",
        "d",
      ],
    ],
    [["--expect-sha256", SHA]],
  ])("refuses %j", (argv) => {
    expect(() => parseGateArgs(argv)).toThrow(/TN_ZERO_BUILD_GATE_BAD_(ARGS|MODES)/u);
  });

  it("labels any run without all four arms a diagnostic", () => {
    expect(qualificationOf([...ALL_MODES], false)).toBe("release");
    expect(qualificationOf([...ALL_MODES], true)).toBe("published");
    expect(qualificationOf(["webgl2", "iframe", "file"], false)).toBe("diagnostic");
  });
});

describe("the gate's network allowlist", () => {
  const allowed = new Set(["https://cdn.example.com", "http://localhost:4000"]);
  it("compares exact origins, so a lookalike host is blocked", () => {
    expect(requestAllowed("https://cdn.example.com/v/threenative.mjs", allowed)).toBe(true);
    expect(requestAllowed("https://cdn.example.com.attacker.example/x.mjs", allowed)).toBe(false);
    expect(requestAllowed("https://cdn.example.comevil.test/x.mjs", allowed)).toBe(false);
    expect(requestAllowed("http://localhost:40001/", allowed)).toBe(false);
    expect(requestAllowed("data:,", allowed)).toBe(true);
  });

  it("allows only the gate's own file page from file://", () => {
    expect(requestAllowed("file:///tmp/g/index.html", allowed, "file:///tmp/g/index.html")).toBe(
      true,
    );
    expect(requestAllowed("file:///etc/passwd", allowed, "file:///tmp/g/index.html")).toBe(false);
  });
});

describe("hardware adapter evidence", () => {
  it.each([
    [null],
    [{ vendor: "", architecture: "" }],
    [{ vendor: "google", architecture: "swiftshader" }],
    [{ vendor: "mesa", description: "llvmpipe (LLVM 19)" }],
    [{ vendor: "nvidia", isFallbackAdapter: true }],
  ])("rejects %j", (adapter) => {
    expect(hardwareAdapter(adapter)).toBe(false);
  });
  it("accepts a named GPU", () => expect(hardwareAdapter(NVIDIA)).toBe(true));
});

describe("validateGateReport", () => {
  it("accepts complete, consistent four-arm release evidence", () => {
    expect(validateGateReport(report(), EXPECTED, "release")).toEqual([]);
  });

  it.each([
    ["no arms", report({ arms: [] }), /arm webgl2 is missing/u],
    ["a WebGL2-only report", report({ arms: [arm("webgl2")] }), /arm webgpu is missing/u],
    ["a missing published flag", report({ published: undefined }), /published is undefined/u],
    ["a published report", report({ published: true }), /published is true/u],
    ["a diagnostic label", report({ qualification: "diagnostic" }), /qualification diagnostic/u],
    ["another schema", report({ schema: "x" }), /schema x/u],
    ["another version", report({ version: "0.3.35" }), /version 0.3.35/u],
    ["another Three.js", report({ three: "0.186.0" }), /three 0.186.0/u],
    ["another artifact", report({ expected: { sha256: "b".repeat(64) } }), /report is for sha256/u],
    ["a failed artifact fetch", report({ artifact: { status: 404 } }), /artifact answered 404/u],
    [
      "a duplicate arm",
      report({ arms: [...ALL_MODES.map((m) => arm(m)), arm("file")] }),
      /duplicate arms/u,
    ],
    [
      "an unknown arm",
      report({ arms: [...ALL_MODES.map((m) => arm(m)), arm("wegbpu")] }),
      /unknown arm wegbpu/u,
    ],
    [
      "a tampered pass",
      withArm("file", { rendered: false, pass: true }),
      /file: the scene did not draw/u,
    ],
    [
      "a silent WebGL2 fallback",
      withArm("webgpu", { backend: { webgpu: 1, webgl2: 1 } }),
      /webgpu: WebGL2 contexts 1/u,
    ],
    ["no adapter", withArm("webgpu", { adapter: null }), /webgpu: no hardware adapter/u],
    [
      "a software adapter",
      withArm("webgpu", { adapter: { vendor: "google", architecture: "swiftshader" } }),
      /no hardware adapter/u,
    ],
    [
      "a fallback marker",
      withArm("webgpu", { fallbackMarkers: ["TN_RENDERER_FALLBACK: webgl2"] }),
      /renderer fallback/u,
    ],
    [
      "no identity",
      withArm("webgl2", { identity: undefined }),
      /webgl2: no single-THREE identity/u,
    ],
    [
      "two Three.js",
      withArm("webgpu", { identity: { ...IDENTITY, sceneIsTHREE: false } }),
      /identity sceneIsTHREE/u,
    ],
    [
      "a stalled loop",
      withArm("webgl2", { identity: { ...IDENTITY, stepsPerSecond: 0 } }),
      /loop ran 0/u,
    ],
    [
      "an iframe on WebGL2",
      withArm("iframe", { webgpuRequested: false, backend: { webgpu: 0, webgl2: 1 } }),
      /iframe arm did not run on WebGPU/u,
    ],
    [
      "other module bytes",
      withArm("webgl2", { modules: [{ url: "u", sha256: "c".repeat(64), stub: false }] }),
      /never loaded a module/u,
    ],
    [
      "a blocked request",
      withArm("iframe", { blocked: ["https://evil.test/"] }),
      /iframe: blocked/u,
    ],
    ["missing error lists", withArm("file", { errors: undefined }), /file: errors is missing/u],
  ])("refuses %s", (_name, candidate, problem) => {
    expect(validateGateReport(candidate, EXPECTED, "release").join("\n")).toMatch(problem);
  });

  it("accepts the latest stub beside the runtime it re-exports, in a published report", () => {
    const stub = {
      url: "https://cdn.test/latest/threenative.mjs",
      sha256: "d".repeat(64),
      stub: true,
    };
    const published = report({
      qualification: "published",
      published: true,
      artifact: {
        status: 200,
        contentType: "text/javascript",
        allowOrigin: "*",
        sha256: "d".repeat(64),
      },
      arms: ALL_MODES.map((mode) => arm(mode, { modules: [stub, arm(mode).modules[0]] })),
    });
    expect(validateGateReport(published, EXPECTED, "published")).toEqual([]);
  });
});

// The owner's report: a page showed a LAUNCH button while nothing behind it ran. The canonical page
// must name the failed stage on screen, and the release gate must prove it does.
const withProbe = (name: string, extra: Record<string, unknown>) =>
  report({
    failures: FAILURE_PROBES.map((each) => (each === name ? probe(each, extra) : probe(each))),
  });

describe("a Zero Build failure is never a blank page", () => {
  it("accepts the three failure probes that behaved", () => {
    for (const name of FAILURE_PROBES) expect(failureProblems(probe(name))).toEqual([]);
  });

  it.each([
    ["no probes", report({ failures: [] }), /failure probe no-graphics is missing/u],
    ["no probe list", report({ failures: undefined }), /failure probe adapter-denied is missing/u],
    [
      "a duplicate probe",
      report({ failures: [...FAILURE_PROBES.map((n) => probe(n)), probe("no-graphics")] }),
      /duplicate probes/u,
    ],
    [
      "an unknown probe",
      report({ failures: [...FAILURE_PROBES.map((n) => probe(n)), probe("wegbpu")] }),
      /unknown failure probe wegbpu/u,
    ],
    [
      "a blank page with no graphics (the LAUNCH-shell class)",
      withProbe("no-graphics", { status: "", statusVisible: false }),
      /no-graphics: the status line is not visible/u,
    ],
    [
      "a button instead of the renderer error",
      withProbe("no-graphics", { status: "LAUNCH" }),
      /no-graphics: the status line shows "LAUNCH"/u,
    ],
    [
      "a blocked module that leaves the start line",
      withProbe("module-blocked", { status: "Starting ThreeNative. If this line stays, ..." }),
      /module-blocked: the status line shows/u,
    ],
    [
      "a probe that drew anyway",
      withProbe("no-graphics", { rendered: true }),
      /no-graphics: the scene drew/u,
    ],
    [
      "a denied adapter that did not fall back",
      withProbe("adapter-denied", { rendered: false, backend: { webgpu: 0, webgl2: 0 } }),
      /adapter-denied: the scene did not draw on WebGL2/u,
    ],
    [
      "a silent fallback",
      withProbe("adapter-denied", { fallbackMarkers: [] }),
      /adapter-denied: the engine logged no TN_RENDERER_FALLBACK line/u,
    ],
    [
      "a fallback that left an error on the status line",
      withProbe("adapter-denied", { status: "The game did not start: x" }),
      /adapter-denied: the status line shows/u,
    ],
    [
      "an arm whose status line still shows text",
      withArm("webgl2", { status: "Starting ThreeNative." }),
      /webgl2: the status line shows/u,
    ],
  ])("refuses %s", (_name, candidate, problem) => {
    expect(validateGateReport(candidate, EXPECTED, "release").join("\n")).toMatch(problem);
  });

  it("lets a diagnostic run skip the probes", () => {
    const diagnostic = report({ qualification: "diagnostic", arms: [arm("webgl2")], failures: [] });
    expect(validateGateReport(diagnostic, EXPECTED, "diagnostic")).toEqual([]);
  });

  it("keeps the guide's page honest about each stage", () => {
    const page = guideExample();
    expect(page).toMatch(/<p id="status" role="status">Starting ThreeNative\. If this line stays/u);
    expect(page).toMatch(
      /await import\(url\)\.catch\(\(error\) =>\s+fail\(`ThreeNative did not load from \$\{url\}`/u,
    );
    expect(page).toMatch(
      /onLaunchFailure\(\(failure\) => \{\s+status\.textContent = failure\.message;/u,
    );
    expect(page).toMatch(
      /await game\.start\(\);\s+status\.textContent = "";\s+\} catch \(error\) \{\s+fail\("The game did not start", error\);/u,
    );
    expect(page).not.toMatch(/<button|\blaunch\b/iu);
  });
});

const temp = (): string => makeTempDirSync("tn-zero-build-spec-");

function artifactDir(
  body = "export const _tnPmremSwaps = 1;\n",
  manifest: Record<string, unknown> = {},
) {
  const dir = temp();
  const license = "MIT License\n\nCopyright © 2010-2026 three.js authors";
  const notices = renderNotices("0.3.37", [
    { name: "three", version: "0.187.0", license: "MIT", text: license },
  ]);
  writeFileSync(path.join(dir, "threenative.mjs"), body);
  writeFileSync(path.join(dir, "THIRD-PARTY-NOTICES.txt"), notices);
  writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({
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
          sha256: sha256Of(license),
        },
      ],
      ...manifest,
    }),
  );
  return dir;
}
const stageFrom = (dir: string) =>
  stage({
    artifactDir: dir,
    stageDir: path.join(temp(), "stage"),
    version: "0.3.37",
    three: "0.187.0",
  });

describe("Zero Build staging", () => {
  it("stages verified bytes and hashes the staged copy", () => {
    const { verified, plan } = stageFrom(artifactDir());
    expect(verified).toMatchObject({
      version: "0.3.37",
      sha256: sha256Of("export const _tnPmremSwaps = 1;\n"),
    });
    expect(plan.map((object) => [object.key, object.immutable])).toEqual([
      ["0.3.37/threenative.mjs", true],
      ["0.3.37/manifest.json", true],
      ["0.3.37/THIRD-PARTY-NOTICES.txt", true],
      ["latest/threenative.mjs", false],
      ["latest/version.json", false],
    ]);
    expect(plan[0]?.sha256).toBe(verified.sha256);
    expect(readFileSync(plan[3]?.file ?? "", "utf8")).toBe(
      'export * from "../0.3.37/threenative.mjs";\n',
    );
  });

  it.each([
    [
      "changed bytes",
      () => {
        const dir = artifactDir();
        writeFileSync(path.join(dir, "threenative.mjs"), "export const _tnPmremSwaps = 2;\n");
        return dir;
      },
      /sha256 .* on disk/u,
    ],
    [
      "truncated bytes",
      () => {
        const dir = artifactDir();
        writeFileSync(path.join(dir, "threenative.mjs"), "export");
        return dir;
      },
      /size 6 B on disk/u,
    ],
    ["an empty artifact", () => artifactDir(""), /the artifact is empty/u],
    [
      "a stale version",
      () => artifactDir(undefined, { version: "0.3.36" }),
      /manifest version 0.3.36, expected 0.3.37/u,
    ],
    [
      "another Three.js",
      () => artifactDir(undefined, { three: "0.186.0" }),
      /manifest three 0.186.0/u,
    ],
    ["stock Three.js", () => artifactDir("export const x = 1;\n"), /lacks the Three.js patch/u],
    ["no patch claim", () => artifactDir(undefined, { threePatched: false }), /does not claim/u],
  ])("refuses %s", (_name, make, problem) => {
    expect(() => stageFrom(make())).toThrow(problem);
  });
});

describe("Zero Build upload approval", () => {
  const verified = { ...EXPECTED, bytes: 10 };
  const env = { TN_ZERO_BUILD_UPLOAD_APPROVED: "0.3.36" };
  // The three reports the parent's guard probe showed the old guard accepting.
  it.each([
    ["empty arms", { pass: true, published: false, artifact: { sha256: SHA }, arms: [] }],
    [
      "WebGL2 only",
      {
        pass: true,
        published: false,
        artifact: { sha256: SHA, pass: true },
        arms: [{ mode: "webgl2", pass: true }],
      },
    ],
    ["no published flag", { pass: true, artifact: { sha256: SHA } }],
  ])("refuses a %s report", (_name, candidate) => {
    const refusals = uploadRefusals({ verified, bucket: "b", report: candidate, env });
    expect(refusals.some((refusal) => refusal.startsWith("gate report:"))).toBe(true);
  });

  it("still refuses a complete report: no create-only remote writer exists", () => {
    expect(uploadRefusals({ verified, bucket: "b", report: report(), env })).toEqual([
      WRITE_ONCE_PREREQUISITE,
    ]);
  });

  it.each([
    [["--local", "--upload"]],
    [["--upload", "--local"]],
    [["--bucket"]],
    [["--bucket", "--upload"]],
    [["--gate-report", ""]],
    [["--remote"]],
  ])("refuses the flags %j", (argv) => {
    expect(() => parseReleaseArgs(argv)).toThrow(/TN_ZERO_BUILD_RELEASE_BAD_ARGS/u);
  });
});

/** A store whose `createOnly` is atomic, like R2's `If-None-Match: *`. */
function memoryStore(
  initial: Record<string, string> = {},
  faults: { failCreate?: boolean; corrupt?: boolean } = {},
) {
  const objects = new Map(Object.entries(initial).map(([key, value]) => [key, Buffer.from(value)]));
  const writes: string[] = [];
  const store: IZeroBuildStore = {
    get: async (key) => {
      await Promise.resolve();
      const bytes = objects.get(key);
      return faults.corrupt === true && bytes !== undefined ? Buffer.from("corrupt") : bytes;
    },
    createOnly: async (object) => {
      await Promise.resolve();
      if (faults.failCreate === true)
        throw new Error("TN_ZERO_BUILD_RELEASE_WRITE_FAILED: network");
      if (objects.has(object.key)) return "exists";
      objects.set(object.key, readFileSync(object.file));
      writes.push(object.key);
      return "created";
    },
    put: async (object) => {
      objects.set(object.key, readFileSync(object.file));
      writes.push(object.key);
    },
  };
  return { store, objects, writes };
}

function planFor(files: Record<string, string>): (IZeroBuildObject & { sha256: string })[] {
  const dir = temp();
  return Object.entries(files).map(([key, body]) => {
    const file = path.join(dir, key.replaceAll("/", "_"));
    writeFileSync(file, body);
    return {
      key,
      file,
      type: "t",
      cache: "c",
      immutable: !key.startsWith("latest/"),
      sha256: sha256Of(body),
    };
  });
}
const PLAN = {
  "9.9.9/threenative.mjs": "runtime",
  "9.9.9/manifest.json": "{}",
  "latest/threenative.mjs": "stub",
};

describe("write-once publication", () => {
  it("creates missing versioned keys, verifies them, then moves latest", async () => {
    const { store, writes } = memoryStore();
    const log = await publishObjects(store, planFor(PLAN));
    expect(log.map((entry) => entry.action)).toEqual(["created", "created", "moved"]);
    expect(writes).toEqual([
      "9.9.9/threenative.mjs",
      "9.9.9/manifest.json",
      "latest/threenative.mjs",
    ]);
  });

  it("skips an identical existing version, so a retry is idempotent", async () => {
    const { store, writes } = memoryStore({
      "9.9.9/threenative.mjs": "runtime",
      "9.9.9/manifest.json": "{}",
    });
    const log = await publishObjects(store, planFor(PLAN));
    expect(log.map((entry) => entry.action)).toEqual(["skipped", "skipped", "moved"]);
    expect(writes).toEqual(["latest/threenative.mjs"]);
  });

  it("refuses to replace a version that holds other bytes, and leaves latest alone", async () => {
    const { store, objects, writes } = memoryStore({ "9.9.9/threenative.mjs": "older runtime" });
    await expect(publishObjects(store, planFor(PLAN))).rejects.toThrow(
      /TN_ZERO_BUILD_IMMUTABLE_EXISTS/u,
    );
    expect(objects.get("9.9.9/threenative.mjs")?.toString()).toBe("older runtime");
    expect(writes).toEqual([]);
  });

  it("does not move latest when a versioned write fails", async () => {
    const { store, writes } = memoryStore({}, { failCreate: true });
    await expect(publishObjects(store, planFor(PLAN))).rejects.toThrow(/WRITE_FAILED/u);
    expect(writes).toEqual([]);
  });

  it("does not move latest when a versioned key reads back wrong", async () => {
    const { store, writes } = memoryStore({}, { corrupt: true });
    await expect(publishObjects(store, planFor(PLAN))).rejects.toThrow(
      /TN_ZERO_BUILD_RELEASE_VERIFY_FAILED/u,
    );
    expect(writes).not.toContain("latest/threenative.mjs");
  });

  it("lets overlapping publishers of the same bytes both finish, writing each key once", async () => {
    const { store, writes } = memoryStore();
    const plan = planFor(PLAN);
    await Promise.all([publishObjects(store, plan), publishObjects(store, plan)]);
    expect(writes.filter((key) => key === "9.9.9/threenative.mjs")).toHaveLength(1);
  });

  it("stops one of two overlapping publishers of different bytes", async () => {
    const { store, objects } = memoryStore();
    const results = await Promise.allSettled([
      publishObjects(store, planFor(PLAN)),
      publishObjects(store, planFor({ ...PLAN, "9.9.9/threenative.mjs": "other runtime" })),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(["runtime", "other runtime"]).toContain(
      objects.get("9.9.9/threenative.mjs")?.toString(),
    );
  });

  it("lets one local publisher hold the store at a time", async () => {
    const dir = temp();
    mkdirSync(dir, { recursive: true });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = withLocalLock(dir, () => held);
    expect(() => withLocalLock(dir, () => undefined)).toThrow(/TN_ZERO_BUILD_RELEASE_LOCKED/u);
    release();
    await first;
    await expect(withLocalLock(dir, () => "again")).resolves.toBe("again");
  });
});

describe("the tap evidence", () => {
  it("counts a jump only when the box stands more than 10 pixels higher", () => {
    expect(jumped({ pixels: 900, y: 144 }, { pixels: 900, y: 120 })).toBe(true);
    expect(jumped({ pixels: 900, y: 144 }, { pixels: 900, y: 137 })).toBe(false);
    expect(jumped({ pixels: 900, y: 144 }, { pixels: 0 })).toBe(false);
  });
});
