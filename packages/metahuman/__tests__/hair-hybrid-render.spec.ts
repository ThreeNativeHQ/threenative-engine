import {
  BoxGeometry,
  BufferGeometry,
  LessDepth,
  LessEqualDepth,
  Mesh,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "three";
import { MeshBasicNodeMaterial, WGSLNodeBuilder, WebGPURenderer } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import {
  HairGroom3D,
  expandPortraitPalette,
  prepareHairGroom,
  readPortraitArchive,
  strandShadow,
  writePortraitArchive,
} from "../src/hair/index.js";

import { positionLocal, vec3 } from "three/tsl";
import {
  createGroomMaterial,
  groomShadowTransmission,
} from "../../create-threenative/templates/starter/src/render/effects/hair.js";

import { bakeLockAtlas, cardRowCoverage, hybridCoverage } from "../src/hair/groom/cards-atlas.js";
import { viewDirections } from "../src/hair/groom/exposure.js";

function compile(mesh: Mesh) {
  const renderer = new WebGPURenderer({ canvas: new EventTarget() as HTMLCanvasElement });
  Reflect.set(renderer.backend, "renderer", renderer);
  vi.spyOn(Reflect.get(renderer.backend, "capabilities"), "getUniformBufferLimit").mockReturnValue(
    65536,
  );
  vi.spyOn(renderer, "hasFeature").mockReturnValue(false);
  Reflect.set(renderer, "hasCompatibility", () => true);
  Reflect.set(renderer, "_bindings", { getSharedBindGroup: (group: unknown) => group });
  const builder = new WGSLNodeBuilder(mesh, renderer) as unknown as {
    camera: PerspectiveCamera;
    scene: Scene;
    build(): void;
    vertexShader: string;
    fragmentShader: string;
  };
  builder.camera = new PerspectiveCamera();
  builder.scene = new Scene();

  builder.build();
  return builder;
}

function fibers(): Float32Array {
  return Float32Array.from({ length: 4 * 72 }, (_, i) => {
    const station = Math.floor(i / 3) % 24;
    const fiber = Math.floor(i / 72);
    return [fiber * 0.0001, 1.5 - station * 0.003, 0.03 + station ** 2 * 0.00002][i % 3] as number;
  });
}

/** Four tight clumps of 60 fibers: dense enough for solid lock coverage in the middle rows. */
function clumps(): Float32Array {
  const out = new Float32Array(240 * 72);
  for (let fiber = 0; fiber < 240; fiber++) {
    const clump = fiber % 4;
    const spread = ((fiber * 0.618) % 1) - 0.5;
    for (let station = 0; station < 24; station++) {
      const t = station / 23;
      out.set(
        [clump * 0.03 + spread * 0.002 * (1 + 4 * t), 1.6 - t * 0.2, 0.08 + clump * 0.002],
        fiber * 72 + station * 3,
      );
    }
  }
  return out;
}

/** Bilinear coverage of atlas mip 0 at a card's u, v, as the GPU filters it. */
function sampleCoverage(
  groom: ReturnType<typeof prepareHairGroom>,
  card: number,
  u: number,
  v: number,
) {
  const level = groom.atlas.levels[0] as { width: number; height: number; data: Uint8Array };
  const [s, t] = groom.atlas.uv(card, u, v);
  const x = s * level.width - 0.5;
  const y = t * level.height - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const at = (i: number, j: number) => level.data[4 * (i + j * level.width)] as number;
  const fx = x - x0;
  const fy = y - y0;
  return (
    ((at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) +
      (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy) /
    255
  );
}

describe("hybrid groom", () => {
  it("respects seams and produces orthonormal Bishop frames and all 66 views", () => {
    const groom = prepareHairGroom(fibers(), { seams: [0, 0, 1, 1], fineLimit: 2, parentLimit: 2 });
    expect(() => prepareHairGroom(fibers(), { seams: [0, 0, 1, 1], fineLimit: 1 })).toThrow(
      /hard seams/u,
    );
    expect(groom.locks.map((lock) => lock.members)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(groom.parents.map((parent) => parent.members)).toEqual([[0], [1]]);
    for (const lock of groom.locks) {
      const n = new Vector3().fromArray(lock.normals);
      const b = new Vector3().fromArray(lock.binormals);
      const t = new Vector3().fromArray(lock.tangents);
      expect(n.clone().cross(b).distanceTo(t)).toBeLessThan(1e-6);
    }
    expect(viewDirections()).toHaveLength(66);
    expect(groom.exposure).toHaveLength(66);
    expect(groom.optics.values.some((value) => value > 0)).toBe(true);
  });

  it("caps coverage and replicates each tile edge at every mip", () => {
    const atlas = bakeLockAtlas([new Float32Array(256).fill(100), new Float32Array(256)]);
    for (const level of atlas.levels) {
      const tile = level.width / 2;
      expect(level.data[0] as number).toBe(254);
      expect(level.data[(tile - 1) * 4] as number).toBe(254);
      expect(level.data[tile * 4] as number).toBe(0);
      expect(level.data.every((value, i) => i % 4 !== 0 || value < 255)).toBe(true);
    }
    expect(atlas.levels).toHaveLength(4);
  });

  it("bakes each atlas mip as the box average of the one above, so a generated chain matches", () => {
    const depths = Float32Array.from({ length: 256 }, (_, i) => ((i * 37) % 23) / 7);
    const atlas = bakeLockAtlas([depths, depths.map((d) => d * 0.3)]);
    for (let mip = 1; mip < atlas.levels.length; mip++) {
      const fine = atlas.levels[mip - 1] as { width: number; data: Uint8Array };
      const coarse = atlas.levels[mip] as { width: number; height: number; data: Uint8Array };
      // Content texels only: the gutter is (8 >> mip) texels wide and each tile is 32 >> mip.
      const pad = 8 >> mip;
      const size = 32 >> mip;
      for (let y = 0; y < coarse.height; y++) {
        for (let x = 0; x < coarse.width; x++) {
          const tx = x % size;
          const ty = y % size;
          if (tx < pad || tx >= size - pad || ty < pad || ty >= size - pad) continue;
          let sum = 0;
          for (const [dx, dy] of [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ] as const)
            sum += fine.data[4 * (2 * x + dx + (2 * y + dy) * fine.width)] as number;
          expect(
            Math.abs((coarse.data[4 * (x + y * coarse.width)] as number) - sum / 4),
          ).toBeLessThanOrEqual(1);
        }
      }
    }
    // The solid mask samples the atlas: an engine that ignores supplied levels still builds a chain.
    const hair = new HairGroom3D(prepareHairGroom(fibers()), () => new MeshBasicNodeMaterial());
    const seen = new Set<unknown>();
    const textures: { generateMipmaps: boolean; mipmaps: unknown[] }[] = [];
    const walk = (node: unknown): void => {
      if (node === null || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      const value = (node as { isTextureNode?: boolean; value?: unknown }).value;
      if ((node as { isTextureNode?: boolean }).isTextureNode) textures.push(value as never);
      for (const child of Object.values(node)) walk(child);
    };
    walk(hair.solid.material.maskNode);
    const atlasTexture = textures.find((texture) => texture.mipmaps?.length === 4);
    expect(atlasTexture?.generateMipmaps).toBe(true);
  });

  it("keeps exact opaque depth and conserves fringe optical depth", () => {
    const result = hybridCoverage(0.8, 0.25);
    expect(result.solid).toBe(false);
    expect(1 - (1 - result.fringe) * (1 - result.fine)).toBeCloseTo(0.8);
    expect(hybridCoverage(0.92, 0.9)).toEqual({ solid: true, fringe: 0, fine: 0 });
    const groom = new HairGroom3D(
      prepareHairGroom(fibers(), { fineLimit: 1, parentLimit: 1 }),
      () => new MeshBasicNodeMaterial(),
    );
    expect(groom.solid.geometry.getAttribute("position")).toBe(
      groom.fringe.geometry.getAttribute("position"),
    );
    expect(groom.solid.geometry).toBeInstanceOf(BufferGeometry);
    expect(groom.solid.material.depthWrite).toBe(true);
    expect(groom.fringe.material.depthWrite).toBe(false);
    // The fringe never blends level with an opaque lock texel: a strict test rejects those fragments before shading.
    expect(groom.fringe.material.depthFunc).toBe(LessDepth);
    expect(groom.solid.material.depthFunc).toBe(LessEqualDepth);
    expect(groom.fine.material.depthWrite).toBe(false);
    // A transparent DoubleSide material draws twice unless forced to one pass.
    expect(groom.fringe.material.forceSinglePass).toBe(true);
    expect(groom.fine.material.forceSinglePass).toBe(true);
    expect(groom.fine.geometry.instanceCount).toBeGreaterThan(0);
    groom.suspend();
    expect(groom.fine.visible).toBe(false);
    groom.updateView(new Vector3(0, 0, 1));
    groom.resume();
    expect(groom.fine.visible).toBe(true);
    expect(groom.fine.geometry.instanceCount).toBeGreaterThan(0);
    groom.dispose();
  });

  it("rasterizes only the card rows each pass mask can draw", () => {
    const prepared = prepareHairGroom(clumps());
    const hair = new HairGroom3D(prepared, () => new MeshBasicNodeMaterial());
    const rows = (geometry: BufferGeometry) => {
      const index = geometry.getIndex()?.array ?? [];
      const set = new Set<number>();
      for (let i = 0; i < index.length; i += 6) set.add(index[i + 2] as number);
      return set;
    };
    const solid = rows(hair.solid.geometry);
    const fringe = rows(hair.fringe.geometry);
    let all = 0;
    prepared.locks.forEach((_, id) => {
      for (let side = 0; side < 2; side++) {
        for (let j = 1; j < 24; j++) {
          all++;
          // The row's first vertex: two per station, 48 per card.
          const vertex = (id * 2 + side) * 48 + j * 2;
          let low = 1;
          let high = 0;
          for (let a = 0; a <= 16; a++) {
            for (let b = 0; b <= 8; b++) {
              const c = sampleCoverage(prepared, id * 2 + side, a / 16, (j - 1 + b / 8) / 23);
              low = Math.min(low, c);
              high = Math.max(high, c);
            }
          }
          if (!solid.has(vertex)) expect(high).toBeLessThan(0.92);
          if (!fringe.has(vertex)) expect(high === 0 || low >= 0.92).toBe(true);
        }
      }
    });
    expect(solid.size).toBeGreaterThan(0);
    expect(solid.size).toBeLessThan(all);
    expect(fringe.size).toBeGreaterThan(0);
    // A lone solid texel reaches the rows a mip can blur it into, and no further.
    const depths = new Float32Array(256);
    depths[8 * 16 + 8] = 50;
    const atlas = bakeLockAtlas([depths]);
    expect(cardRowCoverage(atlas, 0, 8 / 15, 9 / 15).max).toBe(254);
    // Mip 3 averages the texel into the root rows: counted, yet far below the solid cut.
    expect(cardRowCoverage(atlas, 0, 0, 0.05).max).toBeGreaterThan(0);
    expect(cardRowCoverage(atlas, 0, 0, 0.05).max).toBeLessThan(235);
    expect(cardRowCoverage(atlas, 0, 0, 1).min).toBe(0);
    hair.dispose();
  });

  it("drives the lock frames from a UHP1 palette", () => {
    const prepared = prepareHairGroom(clumps());
    const hair = new HairGroom3D(prepared, () => new MeshBasicNodeMaterial());
    const rest = Float32Array.from(hair.framesMap.image.data as Float32Array);
    const pose = readPortraitArchive(writePortraitArchive(prepared));
    (hair.framesMap.image.data as Float32Array).fill(0);
    hair.updatePalette(expandPortraitPalette(pose, 0));
    const moved = hair.framesMap.image.data as Float32Array;
    for (let i = 0; i < rest.length; i++) expect(moved[i]).toBeCloseTo(rest[i] as number, 4);
    expect(() => hair.updatePalette(new Float32Array(12))).toThrow(/UHP1 palette/u);
    // A per-tick caller expands the same pose every frame; a new pose is still checked in full.
    expect(expandPortraitPalette(pose, 0.5)).toEqual(expandPortraitPalette(pose, 0.5));
    const corrupt = { ...pose, data: pose.data.slice() };
    corrupt.data.fill(0, 0, 8);
    expect(() => expandPortraitPalette(corrupt, 0)).toThrow(/UHP1 pose sample/u);
    hair.dispose();
  });

  it("updates exposure for the viewer and ignores shadow-map cameras", () => {
    const hair = new HairGroom3D(prepareHairGroom(fibers()), () => new MeshBasicNodeMaterial());
    const scene = new Scene();
    const camera = new PerspectiveCamera();
    camera.position.set(0, 0, -2);
    const update = vi.spyOn(hair, "updateView");
    const material = new MeshBasicNodeMaterial();
    scene.overrideMaterial = material;
    const draw = () =>
      hair.solid.onBeforeRender(
        {} as never,
        scene,
        camera,
        hair.solid.geometry,
        hair.solid.material,
        null as never,
      );
    draw();
    expect(update).not.toHaveBeenCalled();
    scene.overrideMaterial = null;
    draw();
    expect(update).toHaveBeenCalledOnce();
    hair.dispose();
    material.dispose();
  });

  it("generates all three WebGPU shaders with the starter's editable Marschner graph", () => {
    const prepared = prepareHairGroom(fibers(), { fineLimit: 1, parentLimit: 1 });
    const hair = new HairGroom3D(prepared, (surface) =>
      createGroomMaterial(surface, {
        color: 0x48331b,
        rootColor: 0x20150a,
        lightColor: 0xffffff,
        lightDirection: new Vector3(1, 1, 1),
        roughness: 0.5,
        rootLength: 0.1,
        rootFeather: 0.15,
        ambient: 0.2,
      }),
    );
    for (const pass of [hair.solid, hair.fringe, hair.fine]) {
      const builder = compile(pass);
      expect(builder.vertexShader).toContain("textureLoad");
      expect(builder.fragmentShader).toContain("asin(");
      // The represented fraction is a vertex fetch: the fringe fragment reads no frame texture.
      if (pass === hair.fringe) expect(builder.vertexShader).toMatch(/i32\( clamp\( round\(/u);
      if (pass === hair.fringe) expect(builder.fragmentShader).not.toMatch(/textureLoad/u);
      // A fine vertex reads one Hermite span: four control points of three frame texels each, plus
      // the section's light reach. Five points and a fifth reread were 16.
      if (pass === hair.fine)
        expect(builder.vertexShader.match(/textureLoad\(/gu)?.length).toBeLessThanOrEqual(13);
      // No per-vertex matrix inverse, and no per-fragment model-view product for the tangent.
      expect(builder.vertexShader).not.toMatch(/inverse/iu);
      expect(builder.fragmentShader).not.toMatch(/cameraViewMatrix|modelWorldMatrix/u);
    }
    hair.dispose();
  });

  it("widens fine strands for a single-sample target and rejects a sub-pixel width", () => {
    const prepared = prepareHairGroom(fibers());
    const material = () => new MeshBasicNodeMaterial();
    for (const strandPixels of [0.5, Number.NaN, 9])
      expect(() => new HairGroom3D(prepared, material, { strandPixels })).toThrow(/strand width/u);
    const narrow = compile(new HairGroom3D(prepared, material).fine).vertexShader;
    const wide = compile(
      new HairGroom3D(prepared, material, { strandPixels: 2 }).fine,
    ).vertexShader;
    // The pixel half-width doubles (0.5 to 1.0 of a pixel); opacity follows from the same radius.
    expect(wide).not.toBe(narrow);
    expect(wide).toMatch(/\b1\.0?\b/u);
  });

  it("strips volumetric shadow before binding over the sampler limit", () => {
    const { optics } = prepareHairGroom(fibers(), { fineLimit: 1, parentLimit: 1 });
    expect(strandShadow(16, 16, optics)).toBeNull();
    const shadow = strandShadow(15, 16, optics);
    expect(shadow?.isData3DTexture).toBe(true);
    const geometry = new BoxGeometry();
    const material = new MeshBasicNodeMaterial();
    const mesh = new Mesh(geometry, material);
    for (const field of [null, shadow]) {
      material.colorNode = vec3(
        groomShadowTransmission(
          field,
          positionLocal,
          vec3(0, 0, 1),
          optics.origin,
          new Vector3(...optics.size).multiplyScalar(optics.cell),
        ),
      );
      const { fragmentShader } = compile(mesh);
      expect(fragmentShader.includes("texture_3d<f32>")).toBe(field !== null);
    }
    geometry.dispose();
    material.dispose();
    shadow?.dispose();
  });
});
