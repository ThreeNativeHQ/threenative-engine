/// <reference path="../../assets/__tests__/draco3dgltf.d.ts" />
import { gunzipSync, gzipSync } from "node:zlib";
import { Document, NodeIO } from "@gltf-transform/core";
import {
  Bone,
  type BufferAttribute,
  BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  Group,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
  Vector4,
} from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Fn, vec4 } from "three/tsl";
import { MeshStandardNodeMaterial, WGSLNodeBuilder } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { sparseMorphsPass } from "../../assets/src/passes/sparse-morphs.js";
import { applyMultiWeightBoneTransform, enableFullSkin } from "../../core/src/multi-skin.js";
import { decodeFaceDna, encodeFaceDna } from "../src/dna/face-dna.js";
import { createDescriptor, descriptor } from "../src/dna/format.js";
import { type IDnaPartData, encodeTopologyLayer, encodeUvLayer } from "../src/dna/geometry.js";
import { type IDnaDefinition, encodeDefinition, parseDefinition } from "../src/dna/rig.js";
import { bodyMotionBasis, fitBodyWeights } from "../src/rig/body-fit.js";
import { joinRig } from "../src/rig/combined.js";
import { reduceGameRig } from "../src/rig/game.js";
import {
  ARK1_HEADER_BYTES,
  ARK1_SHAPE_STRIDE,
  decodeShapes,
  fittedShapes,
  poseRaw,
  poses,
  transientShapes,
} from "../src/rig/morphs.js";
import { multiWeightLayout } from "../src/rig/multi.js";
import { mixamoNames } from "../src/rig/posing/retarget-data.js";
import { bestFour, reduceWeights } from "../src/rig/reduce.js";
import { chunks, compactGlb, writeGlb } from "../src/rig/sparse.js";
import { shapeNormals } from "../src/rig/surface.js";
import { facialTransfer } from "../src/rig/transfer.js";

// GLTFLoader reads the global `self` while it parses. Node has none.
Object.assign(globalThis, { self: globalThis });

function close(actual: number, expected: number, epsilon = 1e-8): void {
  expect(Math.abs(actual - expected)).toBeLessThan(epsilon);
}

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`missing ${label}`);
  return value;
}

describe("multi-weight JOINTS_0..N skinning", () => {
  function fixture(extra = true) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0], 3));
    geometry.setAttribute("skinIndex", new Uint16BufferAttribute([0, 1, 2, 3], 4));
    geometry.setAttribute("skinWeight", new Float32BufferAttribute([0.25, 0.25, 0.25, 0.25], 4));
    if (extra) {
      geometry.setAttribute("joints_1", new Uint16BufferAttribute([4, 0, 0, 0], 4));
      geometry.setAttribute("weights_1", new Float32BufferAttribute([0.125, 0, 0, 0], 4));
    }
    const bones = Array.from({ length: 5 }, () => new Bone());
    for (const bone of bones) bone.updateMatrixWorld(true);
    const material = new MeshStandardMaterial();
    const mesh = new SkinnedMesh(geometry, material);
    const skeleton = new Skeleton(bones);
    mesh.bind(skeleton);
    mesh.updateMatrixWorld(true);
    required(bones[1], "bone 1").position.set(0.5, 0, 0);
    required(bones[2], "bone 2").position.set(0, 0.25, 0);
    required(bones[4], "bone 4").position.set(0, 0, 2);
    for (const bone of bones) bone.updateMatrixWorld(true);
    const root = new Group();
    root.add(mesh);
    return { geometry, bones, material, mesh, skeleton, root };
  }

  it("reconstructs a moving fifth influence after loader normalization", () => {
    const { geometry, mesh, material, root } = fixture();
    expect(enableFullSkin(root)).toBe(1);
    expect(enableFullSkin(root)).toBe(0);
    const firstWeight = required(geometry.attributes.skinWeight, "skinWeight");
    close(firstWeight.getX(0), 0.21875, 1e-7);
    expect(firstWeight.getX(0)).toBeLessThan(0.25);

    const viaMethod = mesh.applyBoneTransform(0, new Vector3());
    close(viaMethod.z, 0.25, 1e-7);
    const out = applyMultiWeightBoneTransform(mesh, 0, new Vector3());
    close(out.z, 0.25, 1e-7);
    close(mesh.getVertexPosition(0, new Vector3()).z, 0.25, 1e-7);
    expect(mesh.material).not.toBe(material);
    const patched = mesh.material as MeshStandardMaterial & {
      positionNode?: unknown;
      castShadowPositionNode?: unknown;
      setupPosition?: unknown;
      customProgramCacheKey(): string;
      onBeforeCompile(shader: { vertexShader: string }, renderer: unknown): void;
    };
    expect(patched.positionNode).toBeNull();
    expect((patched.castShadowPositionNode as { isNode?: boolean } | undefined)?.isNode).toBe(true);
    expect(typeof patched.setupPosition).toBe("function");
    expect(patched.customProgramCacheKey()).toContain("joined-2");
    expect(mesh.customDepthMaterial).toBeDefined();
    expect(mesh.customDistanceMaterial).toBeDefined();
    expect((mesh as unknown as { boundingBox: unknown }).boundingBox).toBeNull();
    expect((mesh as unknown as { boundingSphere: unknown }).boundingSphere).toBeNull();
    const shader = {
      vertexShader:
        "#include <skinbase_vertex>\n#include <skinnormal_vertex>\n#include <skinning_vertex>",
    };
    patched.onBeforeCompile(shader, {});
    expect(shader.vertexShader).toContain("joinedSkin");
    expect(shader.vertexShader).toContain("weights_1");
  });

  it("leaves owned-engine materials to the engine skin shader and keeps the CPU reference", () => {
    const { geometry, mesh, material, root } = fixture();
    // The owned engine marks every Object3D with its world-matrix hook (engine-hooks.ts).
    Object.assign(mesh, { __tnCopyMatrixWorld: () => undefined });
    expect(enableFullSkin(root)).toBe(1);
    expect(mesh.material).toBe(material);
    expect(mesh.customDepthMaterial).toBeUndefined();
    close(required(geometry.attributes.skinWeight, "skinWeight").getX(0), 0.21875, 1e-7);
    close(mesh.applyBoneTransform(0, new Vector3()).z, 0.25, 1e-7);
  });

  it("skins WebGPU morph targets before displacement in main and shadow nodes", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0], 3));
    geometry.setAttribute("normal", new Float32BufferAttribute([0, 0, 1], 3));
    geometry.setAttribute("uv", new Float32BufferAttribute([0.5, 0.5], 2));
    geometry.setAttribute("skinIndex", new Uint16BufferAttribute([0, 1, 2, 3], 4));
    geometry.setAttribute("skinWeight", new Float32BufferAttribute([0.25, 0.25, 0.25, 0.25], 4));
    geometry.setAttribute("joints_1", new Uint16BufferAttribute([4, 0, 0, 0], 4));
    geometry.setAttribute("weights_1", new Float32BufferAttribute([0.125, 0, 0, 0], 4));
    geometry.morphAttributes.position = [new Float32BufferAttribute([0.1, 0, 0], 3)];
    geometry.morphAttributes.normal = [new Float32BufferAttribute([0, 1, 0], 3)];
    const bones = Array.from({ length: 5 }, () => new Bone());
    for (const bone of bones) bone.updateMatrixWorld(true);
    const material = new MeshStandardNodeMaterial();
    material.displacementMap = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    material.displacementScale = 0.01;
    const mesh = new SkinnedMesh(geometry, material);
    mesh.morphTargetInfluences = [1];
    mesh.bind(new Skeleton(bones));
    const deforming = required(bones[4], "bone 4");
    deforming.position.z = 2;
    deforming.updateMatrixWorld(true);
    expect(enableFullSkin(mesh)).toBe(1);
    const patched = mesh.material as MeshStandardNodeMaterial & {
      setupPosition?: (builder: unknown) => unknown;
    };
    expect(patched.positionNode).toBeNull();
    expect(patched.castShadowPositionNode).not.toBeNull();
    const renderer = {
      isRenderer: true,
      backend: {
        capabilities: { getUniformBufferLimit: () => 65536 },
        utils: { getTextureSampleData: () => ({ primarySamples: 1, samples: 1 }) },
      },
      debug: { diagnostics: { keywords: false } },
      getMRT: () => null,
      hasFeature: () => false,
    };
    const compile = (node: unknown, output: string) => {
      const builder = new WGSLNodeBuilder(mesh, renderer as never) as WGSLNodeBuilder & {
        setShaderStage(stage: string): void;
        flowStagesNode(node: unknown, output: string): { code: string; result?: string };
      };
      builder.setShaderStage("vertex");
      return builder.flowStagesNode(node, output).code;
    };
    const mainCode = compile(
      Fn((_inputs: unknown, b: WGSLNodeBuilder) => {
        Reflect.get(patched, "setupPosition").call(patched, b);
        return vec4(1, 1, 1, 1);
      })(),
      "vec4",
    );
    const mainMorph = mainCode.indexOf("textureLoad");
    const mainSkin = mainCode.indexOf("weights_1");
    expect(mainMorph).toBeGreaterThanOrEqual(0);
    expect(mainSkin).toBeGreaterThan(mainMorph);
    expect(mainCode.match(/textureLoad/gu)?.length).toBeGreaterThanOrEqual(3);
    expect(mainCode.indexOf("normalize( normalLocal )")).toBeGreaterThan(mainSkin);
    const shadowCode = compile(patched.castShadowPositionNode, "vec3");
    const shadowMorph = shadowCode.indexOf("textureLoad");
    const shadowSkin = shadowCode.indexOf("weights_1");
    expect(shadowMorph).toBeGreaterThanOrEqual(0);
    expect(shadowSkin).toBeGreaterThan(shadowMorph);
    expect(shadowCode.indexOf("normalize( normalLocal )")).toBeGreaterThan(shadowSkin);
  });

  it("matches the weighted bone sum on positions and direction vectors", () => {
    const { mesh, root } = fixture();
    enableFullSkin(root);
    for (let vertex = 0; vertex < 1; vertex += 1) {
      const position = new Vector3();
      applyMultiWeightBoneTransform(mesh, vertex, position);
      // bones 0..3 carry .21875 each, bone 4 carries .125 at z=2
      const expectedSkinMatrixX = 0.21875 * 0.5;
      close(position.x, expectedSkinMatrixX, 1e-7);
      close(position.y, 0.21875 * 0.25, 1e-7);
      close(position.z, 0.25, 1e-7);
      const direction = new Vector4(0, 0, 1, 0);
      applyMultiWeightBoneTransform(mesh, vertex, direction);
      close(direction.z, 1, 1e-7);
    }
    const single = fixture(false);
    enableFullSkin(single.root);
    const singleOut = applyMultiWeightBoneTransform(single.mesh, 0, new Vector3());
    close(singleOut.z, 0, 1e-7);
  });

  it("rejects invalid weights and a material that already owns its vertex position", () => {
    const negative = fixture();
    required(negative.geometry.attributes.skinWeight, "skinWeight").setX(0, -1);
    expect(() => enableFullSkin(negative.root)).toThrow("Invalid skin weights.");
    const tail = fixture();
    required(tail.geometry.attributes.weights_1, "weights_1").setX(0, 1.2);
    expect(() => enableFullSkin(tail.root)).toThrow("Invalid GLB influence distribution.");
    const owned = fixture();
    const material = owned.mesh.material as MeshStandardMaterial & { positionNode?: unknown };
    material.positionNode = { isNode: true } as never;
    expect(() => enableFullSkin(owned.root)).toThrow("TN_MULTI_SKIN_POSITION_NODE");
  });
});

describe("QP bestFour skin weight reduction", () => {
  it("solves the constrained simplex including boundary optima", () => {
    const check = (prior: readonly number[], expected: readonly number[]) => {
      const n = prior.length;
      const G = Float64Array.from({ length: n * n }, (_, q) => {
        const i = Math.floor(q / n);
        const j = q % n;
        return (i === j ? 1 : 0) - (prior[i] as number) - (prior[j] as number);
      });
      const result = bestFour(G, n);
      for (let i = 0; i < n; i += 1) close(result[i] as number, expected[i] as number);
      close(
        Array.from(result)
          .slice(0, n)
          .reduce((a, b) => a + b, 0),
        1,
      );
    };
    check([0.1, 0.6, 0.3], [0.1, 0.6, 0.3]);
    check([-0.5, 1.2, 0.3], [0, 0.95, 0.05]);
    check([0.36, 0.26, 0.23, 0.09, 0.06], [0.375, 0.275, 0.245, 0.105, 0]);
    check([0, 0, 0, 1, 0], [0, 0, 0, 1, 0]);
  });

  function syntheticRig() {
    const poseCount = poses.length;
    const stride = 12 * poseCount;
    const bodyBoneCount = 3;
    const boneCount = 9;
    const poseWorld = new Float32Array(boneCount * stride);
    for (let bone = 0; bone < boneCount; bone += 1) {
      for (let p = 0; p < poseCount; p += 1) {
        const ampx = bone < bodyBoneCount ? 8 : 1;
        const angle = ampx * 0.3 * Math.sin(0.61 * p + 1.27 * bone + 0.4);
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const tx = ampx * 0.03 * Math.sin(0.37 * p + 0.83 * bone);
        const ty = ampx * 0.03 * Math.cos(0.29 * p + 1.13 * bone + 0.7);
        const tz = ampx * 0.05 * Math.sin(0.23 * p + 0.57 * bone + 1.9);
        const base = bone * stride + p * 12;
        poseWorld[base] = c - 1;
        poseWorld[base + 1] = -s;
        poseWorld[base + 2] = 0;
        poseWorld[base + 3] = tx;
        poseWorld[base + 4] = s;
        poseWorld[base + 5] = c - 1;
        poseWorld[base + 6] = 0;
        poseWorld[base + 7] = ty;
        poseWorld[base + 8] = 0;
        poseWorld[base + 9] = 0;
        poseWorld[base + 10] = 0;
        poseWorld[base + 11] = tz;
      }
    }
    const vertices = new Float32Array([0.04, 0.12, 0.01, 0.02, 0.15, -0.02, 0.03, 0.1, 0.02]);
    const influences: (readonly [number, number][])[] = [
      [
        [0, 0.05],
        [3, 0.28],
        [4, 0.24],
        [5, 0.2],
        [6, 0.15],
        [7, 0.08],
      ],
      [
        [3, 0.24],
        [4, 0.21],
        [5, 0.19],
        [6, 0.16],
        [7, 0.12],
        [8, 0.08],
      ],
      [
        [0, 0.6],
        [1, 0.4],
      ],
    ];
    const dim = 3 * poseCount;
    const reference = new Float32Array(3 * dim);
    const displacement = (
      vertex: number,
      bone: number,
      p: number,
    ): readonly [number, number, number] => {
      const x = vertices[vertex * 3] as number;
      const y = vertices[vertex * 3 + 1] as number;
      const z = vertices[vertex * 3 + 2] as number;
      const base = bone * stride + p * 12;
      return [
        (poseWorld[base] as number) * x +
          (poseWorld[base + 1] as number) * y +
          (poseWorld[base + 2] as number) * z +
          (poseWorld[base + 3] as number),
        (poseWorld[base + 4] as number) * x +
          (poseWorld[base + 5] as number) * y +
          (poseWorld[base + 6] as number) * z +
          (poseWorld[base + 7] as number),
        (poseWorld[base + 8] as number) * x +
          (poseWorld[base + 9] as number) * y +
          (poseWorld[base + 10] as number) * z +
          (poseWorld[base + 11] as number),
      ];
    };
    for (let vertex = 0; vertex < 3; vertex += 1) {
      for (let p = 0; p < poseCount; p += 1) {
        let x = 0;
        let y = 0;
        let z = 0;
        for (const [bone, weight] of influences[vertex] as readonly [number, number][]) {
          const [dx, dy, dz] = displacement(vertex, bone, p);
          x += dx * weight;
          y += dy * weight;
          z += dz * weight;
        }
        const at = vertex * dim + p * 3;
        reference[at] = x;
        reference[at + 1] = y;
        reference[at + 2] = z;
      }
    }
    const errorOf = (vertex: number, row: readonly (readonly [number, number])[]) => {
      let sum = 0;
      for (let p = 0; p < poseCount; p += 1) {
        let x = 0;
        let y = 0;
        let z = 0;
        for (const [bone, weight] of row) {
          const [dx, dy, dz] = displacement(vertex, bone, p);
          x += dx * weight;
          y += dy * weight;
          z += dz * weight;
        }
        const at = vertex * dim + p * 3;
        sum +=
          (x - (reference[at] as number)) ** 2 +
          (y - (reference[at + 1] as number)) ** 2 +
          (z - (reference[at + 2] as number)) ** 2;
      }
      return Math.sqrt(sum / (poseCount * 3));
    };
    const naive = (row: readonly (readonly [number, number])[]) => {
      const sorted = [...row].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = sorted.reduce((total, entry) => total + entry[1], 0);
      return sorted.map(([bone, weight]) => [bone, weight / sum] as const);
    };
    return {
      poseCount,
      bodyBoneCount,
      poseWorld,
      vertices,
      influences,
      reference,
      errorOf,
      naive,
    };
  }

  it("beats naive top-4 truncation across 51 ARKit/finger poses and keeps the neck seam", async () => {
    const rig = syntheticRig();
    expect(rig.poseCount).toBe(51);
    const result = await reduceWeights({
      vertices: rig.vertices,
      influences: rig.influences,
      poseWorld: rig.poseWorld,
      poseCount: rig.poseCount,
      bodyBoneCount: rig.bodyBoneCount,
      headVertexCount: 2,
      reference: rig.reference,
      fit: 1,
      lambda: 1,
    });
    expect(result.changed).toBe(2);
    expect(result.omitted).toBe(0);
    expect(result.weights[2]).toBeUndefined();
    const seam = result.weights[0];
    const face = result.weights[1];
    expect(seam).toBeDefined();
    expect(face).toBeDefined();
    if (seam === undefined || face === undefined) return;
    expect(seam.length).toBeLessThanOrEqual(4);
    expect(face.length).toBeLessThanOrEqual(4);
    close(
      seam.reduce((total, entry) => total + entry[1], 0),
      1,
      1e-7,
    );
    close(
      face.reduce((total, entry) => total + entry[1], 0),
      1,
      1e-7,
    );
    const bodyWeight = seam.find(([bone]) => bone < rig.bodyBoneCount)?.[1] ?? 0;
    expect(bodyWeight).toBeGreaterThan(0.02);
    const seamSource = required(rig.influences[0], "seam influences");
    const faceSource = required(rig.influences[1], "face influences");
    expect(rig.errorOf(0, seam)).toBeLessThan(rig.errorOf(0, rig.naive(seamSource)));
    expect(rig.errorOf(1, face)).toBeLessThan(rig.errorOf(1, rig.naive(faceSource)));
  });
});

describe("multi-weight layout", () => {
  it("budgets each facial branch to its body ancestor and writes extra attribute sets", () => {
    const layout = multiWeightLayout({
      parents: [-1, -1, -1, 1, 3, 2, 3, 4, 3],
      bodyBoneCount: 3,
      skin: {
        offsets: [0, 2, 4, 5],
        weights: [0.6, 0.4, 0.6, 0.4, 1, 0],
        jointIds: [1, 2, 1, 2, 0, 0],
      },
      full: [
        [
          [3, 0.5],
          [4, 0.25],
          [5, 0.4],
          [1, 0.25],
          [2, 0.4],
        ],
        [
          [3, 0.2],
          [2, 0.1],
        ],
        [
          [3, 0.25],
          [7, 0.2],
          [8, 0.2],
          [6, 0.2],
          [4, 0.15],
        ],
      ],
      anchorVertexCount: 3,
      headVertexCount: 2,
    });
    const bodyRow = layout.body(0);
    expect(bodyRow.map(([bone]) => bone)).toEqual([1, 2]);
    close(required(bodyRow[0], "body weight")[1], 0.6);
    const seam = layout.face(0);
    expect(seam.map(([bone]) => bone).sort((a, b) => a - b)).toEqual([3, 4, 5]);
    const seamByBone = new Map(seam);
    close(seamByBone.get(3) as number, 0.4);
    close(seamByBone.get(4) as number, 0.2);
    close(seamByBone.get(5) as number, 0.4);
    const mixed = layout.face(1);
    expect(mixed.map(([bone]) => bone).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    const mixedByBone = new Map(mixed);
    close(mixedByBone.get(1) as number, 0.4);
    close(mixedByBone.get(2) as number, 0.4);
    close(mixedByBone.get(3) as number, 0.2);
    const head = layout.face(2);
    expect(head.map(([bone]) => bone).sort((a, b) => a - b)).toEqual([3, 4, 6, 7, 8]);
    close(
      head.reduce((total, entry) => total + entry[1], 0),
      1,
      1e-7,
    );
    const attributes = new Map<string, BufferAttribute>();
    layout.apply(
      {
        setAttribute(name: string, attribute: BufferAttribute) {
          attributes.set(name, attribute);
          return undefined;
        },
      },
      [-1, 1, 2],
      [0, 0, 0],
    );
    expect(layout.maximum).toBe(5);
    expect(layout.sets).toBe(2);
    expect(attributes.has("skinIndex")).toBe(true);
    expect(attributes.has("skinWeight")).toBe(true);
    expect(attributes.has("joints_1")).toBe(true);
    expect(attributes.has("weights_1")).toBe(true);
    const indices = required(attributes.get("joints_1"), "joints_1").array as Uint16Array;
    const values = required(attributes.get("weights_1"), "weights_1").array as Float32Array;
    expect(indices[2 * 4]).toBe(4);
    close(values[2 * 4] as number, 0.15, 1e-6);
    const firstWeights = required(attributes.get("skinWeight"), "skinWeight").array as Float32Array;
    close((firstWeights[0] as number) + (firstWeights[1] as number), 1, 1e-6);
    expect(() =>
      multiWeightLayout({
        parents: [-1, -1, -1, 1],
        bodyBoneCount: 3,
        skin: { offsets: [0, 1], weights: [0, 1], jointIds: [0, 0] },
        full: [[[3, 1]]],
        anchorVertexCount: 1,
        headVertexCount: 1,
      }).body(1),
    ).toThrow(/outside|Invalid/u);
  });

  it("rejects an empty or non-finite vertex row", () => {
    expect(() =>
      multiWeightLayout({
        parents: [-1],
        bodyBoneCount: 1,
        skin: { offsets: [0, 1], weights: [0], jointIds: [0] },
        full: [[]],
        anchorVertexCount: 1,
        headVertexCount: 1,
      }).body(0),
    ).toThrow("Invalid multi-weight vertex.");
    expect(() =>
      multiWeightLayout({
        parents: [-1, 0],
        bodyBoneCount: 1,
        skin: { offsets: [0, 1], weights: [1], jointIds: [0] },
        full: [[[1, Number.NaN]]],
        anchorVertexCount: 1,
        headVertexCount: 1,
      }).face(0),
    ).toThrow("Invalid multi-weight vertex.");
  });
});

describe("ARK1 51-ARKit shapes", () => {
  it("has 51 distinct poses without mouthClose and rejects incompatible archives", () => {
    expect(new Set(poses.map((pose) => pose.name)).size).toBe(51);
    expect(poses.some((pose) => pose.name === "mouthClose")).toBe(false);
    expect(() => decodeShapes(new Uint8Array(88))).toThrow(/Incompatible expression shape data/u);
    expect(() => poseRaw(["jawOpen"], { nope: 1 })).toThrow("Missing mapped control nope");
  });

  it("fits, filters sub-micrometre noise and decodes the full archive", async () => {
    const rawControls = poses.map((pose) => pose.name);
    const head = {
      rawControls,
      previewPose: () => (raw: Float32Array, target?: Float32Array) => {
        const out = target ?? new Float32Array(ARK1_SHAPE_STRIDE);
        let active = -1;
        for (let i = 0; i < raw.length; i += 1) {
          if ((raw[i] as number) > 0) {
            active = i;
            break;
          }
        }
        out.fill(0);
        if (active >= 0) {
          out[0] = 0.005 * (active + 1);
          out[3] = 1e-7;
          out[ARK1_SHAPE_STRIDE - 1] = -0.001 * (active + 1);
        }
        return out;
      },
    };
    let progressCalls = 0;
    const archive = await fittedShapes(head, {}, (done, total) => {
      progressCalls += 1;
      expect(total).toBe(51);
      expect(done).toBeGreaterThan(0);
    });
    expect(progressCalls).toBeGreaterThan(0);
    const shapes = decodeShapes(archive);
    expect(shapes).toHaveLength(51);
    expect(shapes.map((shape) => shape.name)).toEqual(poses.map((pose) => pose.name));
    for (const [index, shape] of shapes.entries()) {
      close(shape.delta[0] as number, 0.005 * (index + 1), 1e-7);
      expect(shape.delta[3]).toBe(0);
      close(shape.delta[ARK1_SHAPE_STRIDE - 1] as number, -0.001 * (index + 1), 1e-7);
    }
    const corrupted = gunzipSync(archive);
    corrupted.writeFloatLE(Number.NaN, ARK1_HEADER_BYTES);
    expect(() => decodeShapes(gzipSync(corrupted))).toThrow(/Incompatible expression shape data/u);
    const transient = await transientShapes(head, {});
    expect(transient).toHaveLength(51);
    close(required(transient[3], "transient pose 3").delta[0] as number, 0.02, 1e-7);
    const unstable = await fittedShapes(
      {
        rawControls,
        previewPose: () => (_raw: Float32Array, target?: Float32Array) => {
          const out = target ?? new Float32Array(ARK1_SHAPE_STRIDE);
          out.fill(0);
          return out;
        },
      },
      {},
    ).catch((error: unknown) => error);
    expect(String(unstable)).toContain("Unstable pose");
  });
});

describe("sparse GLB compaction", () => {
  it("preserves nonzero components and 4-byte alignment", () => {
    const pos = new Float32Array(300);
    pos[50] = 0.81;
    pos[170] = 0.15;
    const data = writeGlb(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: 1200 }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 1200, byteStride: 12 }],
        accessors: [{ componentType: 5126, type: "VEC3", count: 100, bufferView: 0 }],
        meshes: [{ primitives: [{ targets: [{ POSITION: 0 }] }] }],
        scenes: [{ nodes: [] }],
      },
      new Uint8Array(pos.buffer),
    );
    const out = compactGlb(data);
    const { json, bin } = chunks(out);
    expect(out.length).toBeLessThan(data.length);
    const firstAccessor = required(required(json.accessors, "accessors")[0], "accessor 0");
    expect((firstAccessor.sparse as { count: number }).count).toBe(2);
    expect(firstAccessor.bufferView).toBeUndefined();
    expect(
      required(json.bufferViews, "bufferViews").every((view) => (view.byteOffset ?? 0) % 4 === 0),
    ).toBe(true);
    expect([...new Uint16Array(bin.buffer, bin.byteOffset, 2)]).toEqual([16, 56]);
    close(
      new Float32Array(bin.buffer, bin.byteOffset + 4, 6)[2] as number,
      pos[50] as number,
      1e-6,
    );
  });

  it("hoists skinned roots and aliases identical animation clocks", () => {
    const clock = new Float32Array([0, 0.5, 1]);
    const output = new Float32Array([0, 0, 0, 1, 1, 1, 2, 2, 2]);
    const bin = new Uint8Array(clock.byteLength * 2 + output.byteLength * 2);
    bin.set(new Uint8Array(clock.buffer), 0);
    bin.set(new Uint8Array(clock.buffer), 12);
    bin.set(new Uint8Array(output.buffer), 24);
    bin.set(new Uint8Array(output.buffer), 60);
    const glb = writeGlb(
      {
        buffers: [{ byteLength: bin.byteLength }],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: 12 },
          { buffer: 0, byteOffset: 12, byteLength: 12 },
          { buffer: 0, byteOffset: 24, byteLength: 36 },
          { buffer: 0, byteOffset: 60, byteLength: 36 },
        ],
        accessors: [
          { componentType: 5126, type: "SCALAR", count: 3, bufferView: 0, min: [0], max: [1] },
          { componentType: 5126, type: "SCALAR", count: 3, bufferView: 1, min: [0], max: [1] },
          { componentType: 5126, type: "VEC3", count: 3, bufferView: 2 },
          { componentType: 5126, type: "VEC3", count: 3, bufferView: 3 },
        ],
        nodes: [
          { name: "root", children: [1] },
          { skin: 0, mesh: 0 },
        ],
        scenes: [{ nodes: [0] }],
        animations: [
          { samplers: [{ input: 0, output: 2 }] },
          { samplers: [{ input: 1, output: 3 }] },
        ],
      },
      bin,
    );
    const out = compactGlb(glb);
    const { json, bin: compacted } = chunks(out);
    expect(out.length).toBeLessThan(glb.length);
    const scene0 = required(required(json.scenes, "scenes")[0], "scene 0");
    expect(scene0.nodes).toContain(1);
    expect(required(required(json.nodes, "nodes")[0], "node 0").children).toBeUndefined();
    expect(scene0.name).toBe("root");
    const bufferViews = required(json.bufferViews, "bufferViews");
    expect(required(bufferViews[0], "view 0").byteOffset).toBe(
      required(bufferViews[1], "view 1").byteOffset,
    );
    close(new Float32Array(compacted.buffer, compacted.byteOffset, 3)[1] as number, 0.5, 1e-7);
  });

  it("compacts a skinned morph document and loads cleanly through GLTFLoader", async () => {
    const document = new Document();
    const buffer = document.createBuffer();
    const positions = new Float32Array(300);
    for (let i = 0; i < 300; i += 1) positions[i] = (i % 3) * 0.01;
    const target = new Float32Array(300);
    target[50 * 3 + 2] = 0.81;
    target[56 * 3 + 2] = 0.15;
    const positionAccessor = document
      .createAccessor("positions")
      .setBuffer(buffer)
      .setType("VEC3")
      .setArray(positions);
    const targetAccessor = document
      .createAccessor("target")
      .setBuffer(buffer)
      .setType("VEC3")
      .setArray(target);
    const primitive = document
      .createPrimitive()
      .setAttribute("POSITION", positionAccessor)
      .addTarget(document.createPrimitiveTarget("blink").setAttribute("POSITION", targetAccessor));
    const node = document
      .createNode("head")
      .setMesh(document.createMesh("head").addPrimitive(primitive));
    document.createScene("scene").addChild(node);
    const clock = () => document.createAccessor().setBuffer(buffer).setType("SCALAR");
    const animation = (name: string, clockAccessor: ReturnType<typeof clock>) => {
      const output = document
        .createAccessor()
        .setBuffer(buffer)
        .setType("VEC3")
        .setArray(new Float32Array([0, 0, 0, 1, 1, 1]));
      const sampler = document.createAnimationSampler().setInput(clockAccessor).setOutput(output);
      const clip = document.createAnimation(name).addSampler(sampler);
      clip.addChannel(
        document
          .createAnimationChannel()
          .setSampler(sampler)
          .setTargetNode(node)
          .setTargetPath("translation"),
      );
    };
    animation("a", clock().setArray(new Float32Array([0, 1])));
    animation("b", clock().setArray(new Float32Array([0, 1])));
    const dense = Buffer.from(await new NodeIO().writeBinary(document));
    const denseJson = JSON.parse(
      dense.subarray(20, 20 + dense.readUInt32LE(12)).toString("utf8"),
    ) as { accessors: unknown[] };
    const result = await sparseMorphsPass().apply(dense, "head.glb");
    const compacted = Buffer.isBuffer(result) ? result : result.buffer;
    expect(compacted.length).toBeLessThan(dense.length);
    const json = JSON.parse(
      compacted.subarray(20, 20 + compacted.readUInt32LE(12)).toString("utf8"),
    ) as {
      accessors: { sparse?: { count: number }; bufferView?: number }[];
      animations: { samplers: { input: number }[] }[];
    };
    const sparseAccessor = json.accessors.find((accessor) => accessor.sparse !== undefined);
    expect(sparseAccessor?.sparse?.count).toBe(2);
    expect(sparseAccessor?.bufferView).toBeUndefined();
    expect(json.accessors.length).toBeLessThan(denseJson.accessors.length);
    const animations = required(json.animations, "animations");
    const firstAnimation = required(animations[0], "animation 0");
    const secondAnimation = required(animations[1], "animation 1");
    expect(required(firstAnimation.samplers[0], "sampler 0").input).toBe(
      required(secondAnimation.samplers[0], "sampler 0").input,
    );
    const gltf = await new Promise<{
      scene: { traverse(callback: (object: unknown) => void): void };
    }>((resolve, reject) => {
      new GLTFLoader().parse(
        compacted.buffer.slice(
          compacted.byteOffset,
          compacted.byteOffset + compacted.byteLength,
        ) as ArrayBuffer,
        "",
        resolve,
        reject,
      );
    });
    let deltas: Float32Array | undefined;
    gltf.scene.traverse((object) => {
      const mesh = object as {
        geometry?: { morphAttributes?: { position?: { array: Float32Array }[] } };
      };
      const first = mesh.geometry?.morphAttributes?.position?.[0];
      if (first !== undefined) deltas = first.array;
    });
    if (deltas === undefined) throw new Error("morph target missing after load");
    close(deltas[50 * 3 + 2] as number, 0.81, 1e-6);
    close(deltas[56 * 3 + 2] as number, 0.15, 1e-6);
    expect(deltas[0]).toBe(0);
  });
});

function syntheticDefinition(names: string[], face: boolean): IDnaDefinition {
  const levels = { ids: Array.from({ length: face ? 8 : 4 }, () => 0), lists: [[0]] };
  const parents = new Uint16Array(names.length);
  const translation = new Float32Array(names.length * 3);
  for (let i = 1; i < names.length; i++) {
    parents[i] = i < 27 ? 0 : face ? (i === 28 ? 27 : 1) : 0;
    translation[3 * i + 1] = i < 27 ? 10 : 2;
  }
  return parseDefinition(
    encodeDefinition({
      joints: levels,
      levels,
      mapsA: levels,
      mapsB: levels,
      lists: [[], [], names, [], [], []],
      parents,
      translation,
      rotation: new Float32Array(3 * names.length),
    }),
    face,
  );
}

function syntheticPart(name: string, joint: number): IDnaPartData {
  return {
    name,
    positions: Float32Array.of(0, 10, 0, 1, 10, 0, 0, 11, 0),
    normals: Float32Array.of(0, 0, 1),
    uv: encodeUvLayer(Float32Array.of(0, 0, 0, 0, 0, 0)),
    topology: encodeTopologyLayer({
      vertex: [0, 1, 2],
      texture: [0, 1, 2],
      direction: [0, 0, 0],
      polygons: [[0, 1, 2]],
    }),
    skin: {
      offsets: Uint32Array.of(0, 1, 2, 3),
      jointIds: Uint16Array.of(joint, joint, joint),
      weights: Float32Array.of(1, 1, 1),
    },
  };
}

async function exportRig(root: Group): Promise<ArrayBuffer> {
  // The standard Three.js browser exporter only needs Blob.arrayBuffer for binary output.
  class BinaryReader {
    result: ArrayBuffer | undefined;
    onloadend: (() => void) | undefined;
    readAsArrayBuffer(blob: Blob): void {
      void blob.arrayBuffer().then((bytes) => {
        this.result = bytes;
        this.onloadend?.();
      });
    }
  }
  const saved = Object.getOwnPropertyDescriptor(globalThis, "FileReader");
  Object.defineProperty(globalThis, "FileReader", { configurable: true, value: BinaryReader });
  try {
    const result = await new GLTFExporter().parseAsync(root, { binary: true });
    if (!(result instanceof ArrayBuffer)) throw new Error("Expected a binary glTF");
    return result;
  } finally {
    if (saved === undefined) Reflect.deleteProperty(globalThis, "FileReader");
    else Object.defineProperty(globalThis, "FileReader", saved);
  }
}

describe("DNA-backed combined and Mixamo export", () => {
  it("binds 1,185 joints and all parts, then exports 52 Mixamo joints with ARKit shapes", async () => {
    const bodyNames = Object.keys(mixamoNames);
    bodyNames.push(...Array.from({ length: 342 - bodyNames.length }, (_, i) => `body_helper_${i}`));
    const facial = Array.from({ length: 843 }, (_, i) => `FACIAL_${i}`);
    const body = syntheticDefinition(bodyNames, false);
    const face = syntheticDefinition([...bodyNames.slice(0, 27), ...facial], true);
    const parts = ["face", "teeth", "eyeLeft", "eyeRight", "brows", "lashes"].map((name, i) =>
      syntheticPart(name, 27 + i),
    );
    face.lists[5].push(...parts.map(({ name }) => name));
    const name = "Synthetic combined-rig head";
    const decoded = decodeFaceDna(
      encodeFaceDna({
        name,
        descriptor: descriptor(createDescriptor({ name, lods: 8 }), 8),
        definition: face,
        parts,
        layers: new Map([
          ["bhvr", { key: "bhvr", revision: 0x10001, payload: Uint8Array.of(1, 2, 3, 4) }],
        ]),
      }),
    );
    const morphs = poses.map(({ name }) => ({
      name,
      delta: Float32Array.of(0.01, 0, 0, 0.01, 0, 0, 0.01, 0, 0),
    }));
    const material = new MeshStandardMaterial();
    const rig = joinRig({
      body,
      face: decoded.definition,
      bodyParts: [{ part: syntheticPart("body", 0), material }],
      faceParts: decoded.parts.map((part) => ({
        part,
        material,
        morphs,
        neckSkin:
          part.name === "lashes"
            ? {
                offsets: Uint32Array.of(0, 2, 4, 6),
                jointIds: Uint16Array.of(0, 1, 0, 1, 0, 1),
                weights: Float32Array.of(0.25, 0.75, 0.25, 0.75, 0.25, 0.75),
              }
            : undefined,
      })),
    });
    expect(rig.skeleton.bones).toHaveLength(1185);
    expect(rig.meshes).toHaveLength(7);
    for (const mesh of rig.meshes) {
      expect(mesh.skeleton).toBe(rig.skeleton);
      expect(mesh.getVertexPosition(0, new Vector3()).y).toBeCloseTo(0.1, 6);
      const tangent = mesh.geometry.getAttribute("tangent");
      expect(new Vector3().fromBufferAttribute(tangent, 0).length()).toBeCloseTo(1, 6);
    }
    const lashSkin = required(rig.meshes[6], "lash mesh").geometry;
    expect(lashSkin.getAttribute("skinIndex").getX(0)).toBe(rig.faceMap[32]);
    expect(lashSkin.getAttribute("skinWeight").getX(0)).toBeCloseTo(0.75);
    expect(lashSkin.getAttribute("skinIndex").getY(0)).toBe(0);
    const eye = required(rig.meshes[3], "eye mesh");
    const channels = new Float32Array(9 * rig.faceMap.length);
    channels[9 * 29] = 0.5;
    rig.applyExpression(channels);
    expect(eye.getVertexPosition(0, new Vector3()).x).toBeCloseTo(0.005, 6);
    rig.resetExpression();
    const goal = eye.geometry.getAttribute("position").array.slice() as Float32Array;
    for (let index = 0; index < goal.length; index += 3) (goal[index] as number) += 0.005;
    rig.fitExpression(new Map([[eye.name, goal]]));
    expect(eye.getVertexPosition(0, new Vector3()).x).toBeGreaterThan(0.004);
    expect(() => reduceGameRig(rig)).toThrow("neutral bind pose");
    rig.resetExpression();
    const full = await exportRig(rig.root);
    const source = await new GLTFLoader().parseAsync(full, "");
    expect((source.scene.getObjectByName("teeth") as SkinnedMesh).skeleton.bones).toHaveLength(
      1185,
    );
    const rigid = new Group();
    rigid.position.set(0.02, 0.04, 0.03);
    required(rig.skeleton.bones[343], "nested facial helper").add(rigid);
    const before = rigid.getWorldPosition(new Vector3());
    reduceGameRig(rig);
    expect(rigid.getWorldPosition(new Vector3()).distanceTo(before)).toBeLessThan(1e-7);
    expect(rig.skeleton.bones).toHaveLength(52);
    expect(rig.skeleton.bones.map((bone) => bone.name)).toContain("mixamorigLeftHandThumb1");
    const compact = compactGlb(new Uint8Array(await exportRig(rig.root)));
    const game = await new GLTFLoader().parseAsync(new Uint8Array(compact).buffer, "");
    const lashes = game.scene.getObjectByName("lashes") as SkinnedMesh;
    expect(lashes.skeleton.bones).toHaveLength(52);
    expect(lashes.morphTargetInfluences).toHaveLength(51);
  });

  it("avoids setting normal morph attributes on a mesh without morph targets", () => {
    const geometry = new BufferGeometry();
    shapeNormals(geometry, Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), [0, 1, 2], [0, 1, 2]);
    expect(Object.keys(geometry.morphAttributes)).toEqual([]);
  });

  it("samples a translated body frame and uses pose error to keep a small decisive influence", () => {
    const empty = new Float32Array();
    const rotation = Float32Array.of(0, 0, 0, 1);
    const restJoints = Float32Array.of(0, 1, 0);
    const sample = bodyMotionBasis(
      {
        jointNames: ["pelvis"],
        evaluate: () => ({
          joints: Float32Array.of(0, 1.1, 0),
          restJoints,
          rotations: rotation,
          restRotations: rotation,
          scales: Float32Array.of(1),
          restScales: Float32Array.of(1),
          positions: empty,
          restPositions: empty,
          normals: empty,
          poseEuler: new Float64Array(),
          identity: empty,
          parameters: empty,
        }),
      },
      {},
      ["stride"],
    );
    const joint = new Bone();
    joint.name = "pelvis";
    const helper = new Bone();
    joint.add(helper);
    expect(sample(helper, new Vector3())[1]).toBeCloseTo(100, 3);
    const source = [
      [0, 0.4],
      [1, 0.3],
      [2, 0.15],
      [3, 0.1],
      [4, 0.05],
    ] as const;
    const reduced = fitBodyWeights(source, (id) =>
      id === 4 ? sample(helper, new Vector3()) : [0, 0, 0],
    );
    expect(reduced).toHaveLength(4);
    expect(reduced.find(([id]) => id === 4)?.[1]).toBeCloseTo(0.05, 3);
  });

  it("reduces a weighted preview residual and limits joint translations to 8 mm", () => {
    const solve = facialTransfer(
      [
        [
          [0, 0.2],
          [1, 0.8],
        ],
        [
          [1, 0.5],
          [2, 0.5],
        ],
        [[2, 1]],
      ],
      1,
      3,
    );
    const correction = solve(Float32Array.of(0.004, 0, 0, 0.004, 0, 0, 0.003, 0, 0));
    expect(correction[0]).toBeGreaterThan(0);
    expect(Math.abs(0.004 - 0.8 * (correction[0] as number))).toBeLessThan(0.002);
    const extreme = facialTransfer([[[1, 1]]], 1, 2)(Float32Array.of(0.03, 0, 0));
    expect(extreme[0]).toBeCloseTo(0.008, 8);
    expect(Math.hypot(...extreme)).toBeLessThanOrEqual(0.008);
  });
});
