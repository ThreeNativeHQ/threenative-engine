import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir } from "../../test-support/temp-dir.js";
import { sealedProofHash } from "../make-sandbox";
import {
  PROOF_SERVER_TIMEOUT_MS,
  SWEEP_PROOF_REPORT_MAX_BYTES,
  ensureArchiveIndex,
  proofArtifactDirectory,
  reportFromOutput,
  runBufferedRunner,
  verifySealedProof,
} from "../sweep-proof";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function manifestRoot(
  proofHash = sealedProofHash(process.cwd(), "platformer"),
): Promise<string> {
  const root = await makeTempDir("threenative-proof-manifest-");
  temporaryRoots.push(root);
  await writeFile(
    path.join(root, "sweep.json"),
    `${JSON.stringify(
      {
        arm: "framework",
        genre: "platformer",
        briefHash: "a".repeat(64),
        proofHash,
        template: "platformer",
        date: "2099-01-01T00:00:00.000Z",
        frameworkVersion: "0.1.0",
        sourceLines: 0,
      },
      null,
      2,
    )}\n`,
  );
  return root;
}

describe("sealed proof runner", () => {
  it("gives a fresh scaffold's first asset cook time to open its dev server", () => {
    // The shooter kit's first `pnpm dev` cooks its GLBs and textures before Vite accepts a
    // connection; a 30 s server-ready timeout killed the pristine control before its first frame.
    expect(PROOF_SERVER_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
  });

  it("keeps proof artifacts under the source with one directory per scenario", async () => {
    const root = await makeTempDir("threenative-proof-artifacts-");
    temporaryRoots.push(root);
    expect(proofArtifactDirectory(root)).toBe(path.join(root, "proof-artifacts"));
    expect(proofArtifactDirectory(root, 2)).toBe(path.join(root, "proof-artifacts", "2"));
  });

  it("adds an index entry for archived main.tsx without changing an existing index", async () => {
    const root = await makeTempDir("threenative-proof-entry-");
    temporaryRoots.push(root);
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "src", "main.tsx"), "export {}\n");
    ensureArchiveIndex(root);
    await expect(readFile(path.join(root, "index.html"), "utf8")).resolves.toMatch(
      /<div id="root"><\/div><script type="module" src="\/src\/main\.tsx"><\/script>/,
    );
    await writeFile(path.join(root, "index.html"), "keep\n");
    ensureArchiveIndex(root);
    await expect(readFile(path.join(root, "index.html"), "utf8")).resolves.toBe("keep\n");
  });

  it("verifies the manifest hash before attempting to boot a server", async () => {
    const root = await manifestRoot();
    expect(verifySealedProof(path.join(root, "sweep.json"))).not.toHaveLength(0);
  });

  it("fails closed when a sandbox has a stale proof hash", async () => {
    const root = await manifestRoot("0".repeat(64));
    expect(() => verifySealedProof(path.join(root, "sweep.json"))).toThrow(/Proof hash mismatch/);
  });

  it.each([
    ["missing assertion results", { pass: true, diagnostics: [] }],
    ["empty assertion results", { pass: true, assertionResults: [], diagnostics: [] }],
    [
      "contradictory failed assertion",
      { pass: true, assertionResults: [{ id: "failed", pass: false }], diagnostics: [] },
    ],
    [
      "contradictory error diagnostic",
      {
        pass: true,
        assertionResults: [{ id: "ok", pass: true }],
        diagnostics: [{ code: "TN_FAILURE", message: "failed", severity: "error" }],
      },
    ],
    [
      "malformed pass",
      { pass: "true", assertionResults: [{ id: "ok", pass: true }], diagnostics: [] },
    ],
    [
      "malformed assertion verdict",
      { pass: true, assertionResults: [{ id: "ok", pass: "true" }], diagnostics: [] },
    ],
    [
      "malformed runner verdict",
      {
        pass: true,
        verdict: "fail",
        assertionResults: [{ id: "ok", pass: true }],
        diagnostics: [],
      },
    ],
    [
      "malformed diagnostics",
      { pass: true, assertionResults: [{ id: "ok", pass: true }], diagnostics: [{}] },
    ],
  ])("fails closed for %s", (_label, report) => {
    expect(reportFromOutput("fixture", JSON.stringify(report), "", true)).toMatchObject({
      assertions: [],
      name: "fixture",
      verdict: "fail",
    });
  });

  it("preserves a missing-capability preflight without fabricating assertion results", () => {
    const result = reportFromOutput(
      "fixture",
      JSON.stringify({
        diagnostics: [
          {
            code: "TN_PLAYTEST_CAPABILITY_MISSING",
            message: "Scenario requires missing capability 'runtime.physics'.",
            severity: "error",
          },
        ],
        pass: false,
      }),
      "",
      false,
    );
    expect(result).toEqual({
      assertions: [],
      diagnostics: [
        {
          code: "TN_PLAYTEST_CAPABILITY_MISSING",
          message: "Scenario requires missing capability 'runtime.physics'.",
          severity: "error",
        },
      ],
      name: "fixture",
      verdict: "fail",
    });
  });

  it("accepts only a structurally valid runner report", () => {
    expect(
      reportFromOutput(
        "fixture",
        JSON.stringify({
          pass: true,
          assertionResults: [{ id: "movement.player", pass: true }],
          diagnostics: [],
        }),
        "",
        true,
      ),
    ).toMatchObject({ assertions: [{ id: "movement.player", pass: true }], verdict: "pass" });
  });

  it("keeps a structured runner failure as runner evidence", () => {
    const result = reportFromOutput(
      "fixture",
      JSON.stringify({
        diagnostics: [
          { code: "TN_PLAYTEST_BRIDGE_MISSING", message: "bridge missing", severity: "error" },
        ],
        pass: false,
      }),
      "",
      false,
    );
    expect(result).toMatchObject({
      assertions: [],
      diagnostics: [
        { code: "TN_PLAYTEST_BRIDGE_MISSING", message: "bridge missing", severity: "error" },
      ],
      verdict: "fail",
    });
  });

  it("keeps runner reports larger than Node's default one MiB child-process buffer parseable", async () => {
    const root = await makeTempDir("threenative-proof-buffer-");
    temporaryRoots.push(root);
    const fixture = path.join(root, "large-report.mjs");
    await writeFile(
      fixture,
      `process.stdout.write(JSON.stringify({ pass: true, assertionResults: [{ id: "movement.player", pass: true }], diagnostics: [], padding: "${"x".repeat(1_100_000)}" }));\n`,
    );

    const output = runBufferedRunner(process.execPath, [fixture], root, { cwd: root });
    expect(Buffer.byteLength(output.stdout)).toBeGreaterThan(1024 * 1024);
    expect(
      reportFromOutput("fixture", output.stdout, output.stderr, output.status === 0),
    ).toMatchObject({
      assertions: [{ id: "movement.player", pass: true }],
      verdict: "pass",
    });
  });

  it("fails closed and retains the artifact when runner output exceeds the explicit limit", async () => {
    const root = await makeTempDir("threenative-proof-limit-");
    temporaryRoots.push(root);
    const fixture = path.join(root, "oversize-report.mjs");
    await writeFile(
      fixture,
      `process.stdout.write("x".repeat(${SWEEP_PROOF_REPORT_MAX_BYTES + 1}));\n`,
    );

    expect(() => runBufferedRunner(process.execPath, [fixture], root, { cwd: root })).toThrow(
      /fail-closed limit/u,
    );
    await expect(readFile(path.join(root, "runner-report.json"))).resolves.toHaveLength(
      SWEEP_PROOF_REPORT_MAX_BYTES + 1,
    );
  });
});
