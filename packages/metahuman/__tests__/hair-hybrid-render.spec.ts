import { BoxGeometry, BufferGeometry, Mesh, PerspectiveCamera, Scene, Vector3 } from "three";
import { MeshBasicNodeMaterial, WGSLNodeBuilder, WebGPURenderer } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import { HairGroom3D, prepareHairGroom, strandShadow } from "../src/hair/index.js";

import { positionLocal, vec3 } from "three/tsl";
import {
  createGroomMaterial,
  groomShadowTransmission,
} from "../../create-threenative/templates/starter/src/render/effects/hair.js";

import { bakeLockAtlas, hybridCoverage } from "../src/hair/groom/cards-atlas.js";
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

  it("keeps exact opaque depth and conserves fringe optical depth", () => {
    const result = hybridCoverage(0.8, 0.25);
    expect(result.solid).toBe(false);
    expect(1 - (1 - result.fringe) * (1 - result.fine)).toBeCloseTo(0.8);
    expect(hybridCoverage(0.92, 0.9)).toEqual({ solid: true, fringe: 0, fine: 0 });
    const groom = new HairGroom3D(
      prepareHairGroom(fibers(), { fineLimit: 1, parentLimit: 1 }),
      () => new MeshBasicNodeMaterial(),
    );
    expect(groom.solid.geometry).toBe(groom.fringe.geometry);
    expect(groom.solid.geometry).toBeInstanceOf(BufferGeometry);
    expect(groom.solid.material.depthWrite).toBe(true);
    expect(groom.fringe.material.depthWrite).toBe(false);
    expect(groom.fine.material.depthWrite).toBe(false);
    expect(groom.fine.geometry.instanceCount).toBeGreaterThan(0);
    groom.suspend();
    expect(groom.fine.visible).toBe(false);
    groom.updateView(new Vector3(0, 0, 1));
    groom.resume();
    expect(groom.fine.visible).toBe(true);
    expect(groom.fine.geometry.instanceCount).toBeGreaterThan(0);
    groom.dispose();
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
      if (pass === hair.fringe) expect(builder.fragmentShader).toMatch(/i32\( clamp\( round\(/u);
    }
    hair.dispose();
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
