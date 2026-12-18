import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, stat, symlink, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bakeRayMaps } from "../scripts/bake-ray-maps.mjs";
import { runStageCli } from "../scripts/stage-character.mjs";

const surface = {
  positions: Float32Array.of(
    0,
    0,
    0,
    0.02,
    0,
    0,
    0,
    0.02,
    0,
    -0.1,
    -0.1,
    -0.01,
    0.1,
    -0.1,
    -0.01,
    0,
    0.1,
    -0.01,
    -0.1,
    -0.1,
    0.02,
    0.1,
    -0.1,
    0.02,
    0,
    0.1,
    0.02,
  ),
  normals: Float32Array.from({ length: 27 }, (_, i) => (i % 3 === 2 ? (i < 9 ? 1 : -1) : 0)),
  // Duplicate the small two-sided fixture so the synthetic bake traverses internal BVH nodes.
  triangles: Uint32Array.from(Array.from({ length: 4 }, () => [0, 1, 2, 3, 5, 4, 6, 8, 7]).flat()),
};

describe("local character staging", () => {
  it("bakes stable AO and thickness on workers, with the same bytes on CUDA when available", async () => {
    const cpu = await bakeRayMaps(surface, { backend: "cpu", workers: 2 });
    const serial = await bakeRayMaps(surface, { backend: "cpu", workers: 1 });
    expect(cpu.ao).toEqual(serial.ao);
    expect(cpu.skin).toEqual(serial.skin);
    expect(cpu.ao.length).toBe(18);
    expect(cpu.skin.length).toBe(18);
    expect(cpu.ao[0]).toBeLessThan(255);
    expect(cpu.skin[1]).toBeLessThan(255);

    const automatic = await bakeRayMaps(surface);
    expect(automatic.ao).toEqual(cpu.ao);
    expect(automatic.skin).toEqual(cpu.skin);
    if (process.env.TN_TEST_CUDA === "1") expect(automatic.backend).toBe("cuda");
  }, 60_000);

  it("falls back to CPU when nvcc is absent", async () => {
    const root = await makeTempDir("tn-metahuman-no-nvcc-");
    vi.stubEnv("PATH", root);
    try {
      const result = await bakeRayMaps(surface);
      expect(result.backend).toBe("cpu");
      expect(result.skin[1]).toBeLessThan(255);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses invalid triangles and normals before spawning workers", async () => {
    await expect(bakeRayMaps({ ...surface, triangles: Uint32Array.of(0, 1, 9) })).rejects.toThrow(
      /triangle/,
    );
    await expect(
      bakeRayMaps({ ...surface, normals: new Float32Array(surface.normals.length) }),
    ).rejects.toThrow(/normal/);
  });
});

const proofBytes = Buffer.from("synthetic fixture");
const pin = {
  bytes: proofBytes.length,
  sha256: createHash("sha256").update(proofBytes).digest("hex"),
};
const stageNames = ["body", "head", "rig", "dna", "maps"];
const aoPin = {
  bytes: 18,
  sha256: "6a056c6f37037f2071d25163001876674ec08ef2d522075288e2707fdf678b5c",
};
const skinPin = {
  bytes: 18,
  sha256: "650d2ad871215c27c4aefd127f9ccfdc301a86f8ab863dd2ad79a417ce66e340",
};
const recipe = {
  revision: "synthetic",
  inputs: { model: { path: "fixture.data", ...pin } },
  stages: Object.fromEntries(
    stageNames.map((stage) => [
      stage,
      {
        inputs: stage === "maps" ? [] : ["model"],
        outputs:
          stage === "maps"
            ? { "baked/epic.ao": aoPin, "baked/epic.skin": skinPin }
            : { [`baked/${stage}.bin`]: pin },
      },
    ]),
  ),
};
const convert = async (stage: string) => {
  if (stage !== "maps") return [proofBytes];
  const { ao, skin } = await bakeRayMaps(surface, { backend: "cpu", workers: 2 });
  return [ao, skin];
};

describe("character provenance", () => {
  it("runs all five stages, seals identical bytes on repeat, and rejects changed inputs and outputs", async () => {
    const root = await makeTempDir("tn-metahuman-staging-");
    const first = join(root, "first");
    const second = join(root, "second");
    const source = join(root, "fixture.data");
    await writeFile(source, proofBytes);
    const seen: string[] = [];
    const result = await runStageCli(["stage", root, first], recipe, async (stage) => {
      seen.push(stage);
      return convert(stage);
    });
    expect(seen).toEqual(stageNames);
    await expect(runStageCli(["stage", root, second], recipe, convert)).resolves.toEqual(result);
    await expect(runStageCli(["verify", root, first], recipe)).resolves.toEqual(result);
    expect(await readFile(join(first, "provenance.json"))).toEqual(
      await readFile(join(second, "provenance.json")),
    );
    await writeFile(join(first, "baked/body.bin"), Buffer.alloc(proofBytes.length));
    await expect(runStageCli(["verify", root, first], recipe)).rejects.toThrow(/hash.*body/);
    await writeFile(source, Buffer.alloc(proofBytes.length));
    await expect(
      runStageCli(["stage", root, join(root, "third")], recipe, convert),
    ).rejects.toThrow(/hash.*fixture/);
    await expect(runStageCli(["verify", root, second], recipe)).rejects.toThrow(/hash.*fixture/);
  });

  it("keeps existing destinations and removes partial output after conversion fails", async () => {
    const root = await makeTempDir("tn-metahuman-stage-rollback-");
    await writeFile(join(root, "fixture.data"), proofBytes);
    const destination = join(root, "result");
    const keep = join(root, "keep");
    await mkdir(keep);
    await writeFile(join(keep, "original"), proofBytes);
    await expect(runStageCli(["stage", root, keep], recipe, convert)).rejects.toThrow(/EEXIST/);
    expect(await readFile(join(keep, "original"))).toEqual(proofBytes);
    await expect(
      runStageCli(["stage", root, destination], recipe, async (stage) => {
        if (stage === "rig") return [Buffer.alloc(proofBytes.length)];
        return convert(stage);
      }),
    ).rejects.toThrow(/provenance verification/);
    await expect(stat(destination)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects ledger edits and symlinked inputs before conversion", async () => {
    const root = await makeTempDir("tn-metahuman-ledger-check-");
    const destination = join(root, "result");
    await writeFile(join(root, "fixture.data"), proofBytes);
    await runStageCli(["stage", root, destination], recipe, convert);
    const path = join(destination, "provenance.json");
    const ledger = JSON.parse(await readFile(path, "utf8"));
    ledger.stages.maps.dependsOn = [];
    await writeFile(path, JSON.stringify(ledger));
    await expect(runStageCli(["verify", root, destination], recipe)).rejects.toThrow(/inventory/);
    await rename(join(root, "fixture.data"), join(root, "actual.data"));
    await symlink("actual.data", join(root, "fixture.data"));
    await expect(
      runStageCli(["stage", root, join(root, "second")], recipe, convert),
    ).rejects.toThrow(/local regular file/);
  });

  it("keeps pinned Epic inputs and all generated archives out of tracked files", () => {
    const pinned = JSON.parse(
      readFileSync(new URL("../scripts/character-pins.json", import.meta.url), "utf8"),
    );
    const files = execFileSync("git", ["ls-files", "-z"], {
      cwd: fileURLToPath(new URL("../../..", import.meta.url)),
      encoding: "utf8",
    }).split("\0");
    const sourceNames = new Set(Object.keys(pinned.inputs));
    const outputNames = Object.values(pinned.stages as Record<string, { outputs: object }>).flatMap(
      (stage) => Object.keys(stage.outputs),
    );
    expect(
      files.filter(
        (path) =>
          sourceNames.has(posix.basename(path)) ||
          outputNames.some((name) => path === name || path.endsWith(`/${name}`)),
      ),
    ).toEqual([]);
  });
});
