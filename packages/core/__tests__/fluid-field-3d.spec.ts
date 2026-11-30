import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Group } from "three";
import { vec3 } from "three/tsl";
import { describe, expect, it, vi } from "vitest";
import { FluidField3D } from "../src/fluid-field-3d.js";
import type { IRendererLike } from "../src/renderer.js";

/** A sampler is an element node over the field's storage buffer; `.node` is outside three's typings. */
const storageOf = (sample: unknown) =>
  (sample as { node: { storageBufferNode: { access: string } } }).node.storageBufferNode;

describe("FluidField3D", () => {
  it("publishes stable read-only density, temperature and velocity samplers", () => {
    const field = new FluidField3D({ resolution: 32, pressureIterations: 2 });
    const gpu = { kind: "webgpu", compute: vi.fn() } as unknown as IRendererLike;
    const point = vec3(0.5);
    const density = field.density.sample(point);
    const parent = new Group();
    parent.add(field);
    field.attachRenderer(gpu);
    field.splat({ x: 0.5, y: 0.1, z: 0.5 }, { x: 0, y: 0, z: 0 }, 1, 2);
    for (let i = 0; i < 4; i += 1) field.process();
    expect(field.steps).toBe(4);
    const passes = vi
      .mocked(gpu.compute)
      .mock.calls.map(([node]) => (node as { name: string }).name);
    expect(passes.slice(0, 12)).toEqual([
      "fluid3d.splat",
      "fluid3d.curl",
      "fluid3d.forces",
      "fluid3d.divergence",
      "fluid3d.pressure.0",
      "fluid3d.pressure.1",
      "fluid3d.pressure.0",
      "fluid3d.pressure.1",
      "fluid3d.project",
      "fluid3d.advect",
      "fluid3d.publish",
      "fluid3d.curl",
    ]);
    expect(field.splatsApplied).toBe(1);
    expect(field.density.sample(point)).toMatchObject({
      node: { storageBufferNode: storageOf(density) },
    });
    expect(storageOf(field.temperature.sample(point)).access).toBe("readOnly");
    expect(storageOf(field.velocity.sample(point)).access).toBe("readOnly");
    parent.remove(field);
    expect(field.released).toBe(true);
    expect(() => field.attachRenderer(gpu)).toThrow(/release/u);
  });

  it("rejects malformed GPU readbacks", async () => {
    const field = new FluidField3D({ resolution: 2 });
    const gpu = {
      kind: "webgpu",
      compute: vi.fn(),
      readback: vi.fn(async () => new ArrayBuffer(0)),
    } as unknown as IRendererLike;
    field.attachRenderer(gpu);
    await expect(field.readback()).rejects.toThrow(/stepped/u);
    field.process();
    await expect(field.readback()).rejects.toThrow(/volume size/u);
    field.detach();
  });

  it("rejects invalid options, splats and renderers", () => {
    expect(() => new FluidField3D({ resolution: 1 })).toThrow(/resolution/u);
    expect(() => new FluidField3D({ resolution: 32, timeStep: 0 })).toThrow(/timeStep/u);
    expect(() => new FluidField3D({ resolution: 32, pressureIterations: 1.5 })).toThrow(
      /pressureIterations/u,
    );
    const field = new FluidField3D({ resolution: 32 });
    expect(() => field.process()).toThrow(/attached/u);
    expect(() => field.attachRenderer({ kind: "webgl2" } as IRendererLike)).toThrow(/WebGPU/u);
    expect(() => field.splat({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1, Number.NaN)).toThrow(
      /finite/u,
    );
    field.detach();
  });
});

// The regular unit lane stubs WebGPU. Set the smoke page URL to run the same numerical
// assertions on actual GPU readback through the shipped browser playtest runner.
const smokeUrl = process.env.TN_SMOKE_3D_PLAYTEST_URL;
it.runIf(smokeUrl !== undefined)(
  "keeps 32³ divergence below 0.0025 and contains rising gas",
  async () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const artifacts = await mkdtemp(join(tmpdir(), "tn-smoke-3d-"));
    try {
      await promisify(execFile)(
        process.execPath,
        [
          "packages/playtest/dist/runner/cli.js",
          "examples/prd249-fluid-field/playtests/smoke-room.playtest.json",
          "--url",
          smokeUrl ?? "",
          "--browser-recipe",
          "webgpu",
          "--artifacts",
          artifacts,
          "--timeout",
          "90000",
        ],
        { cwd: root, timeout: 110_000, maxBuffer: 4 * 1024 * 1024 },
      );
    } finally {
      await rm(artifacts, { recursive: true, force: true });
    }
  },
  120_000,
);
