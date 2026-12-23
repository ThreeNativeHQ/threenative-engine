import { readFile } from "node:fs/promises";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import {
  type AnimationClip,
  AnimationMixer,
  type Group,
  type SkinnedMesh,
  Triangle,
  Vector3,
} from "three";
import { MeshoptDecoder as ThreeMeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { beforeAll, describe, expect, it } from "vitest";
import { coarseDocument } from "../src/lod/coarse.js";
import { type DiscreteLod, TNDiscreteLod, TN_DISCRETE_LOD } from "../src/lod/extension.js";
import type { IModelLodSummary } from "../src/lod/generate.js";
import { modelPass } from "../src/passes/model.js";

// PRD-486 Phase 1 — a character gets a chain, and its recorded errors hold while its clips play.
// The posed check is independent of the bake: three's own loader, mixer and skinning place the
// vertices, and the distance is the true nearest point on the posed level.

const REPO = path.resolve(import.meta.dirname, "../../..");
const MANNEQUIN = path.join(
  REPO,
  "packages/create-threenative/template-assets/assets/mannequin-combat.glb",
);

async function cook(file: string): Promise<{ buffer: Buffer; lod: IModelLodSummary }> {
  const output = await modelPass({ lod: {} }).apply(await readFile(file), path.basename(file));
  if (Buffer.isBuffer(output)) throw new Error("the pass left the file unchanged");
  return { buffer: output.buffer, lod: output.entry?.lod as IModelLodSummary };
}

async function read(buffer: Buffer) {
  await MeshoptDecoder.ready;
  return new NodeIO()
    .registerExtensions([...ALL_EXTENSIONS, TNDiscreteLod])
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
    .readBinary(new Uint8Array(buffer));
}

function load(buffer: Buffer): Promise<{ animations: AnimationClip[]; scene: Group }> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(ThreeMeshoptDecoder);
  const bytes = new Uint8Array(buffer).buffer;
  return new Promise((resolve, reject) => loader.parse(bytes, "", resolve, reject));
}

describe("skinned discrete LOD", () => {
  let cooked: Awaited<ReturnType<typeof cook>>;
  beforeAll(async () => {
    cooked = await cook(MANNEQUIN);
  }, 120_000);

  it("gives every skinned primitive a chain that shares its joints and weights", async () => {
    expect(cooked.lod.reasons).not.toContain("deforming");
    expect(cooked.lod.primitives).toHaveLength(2);
    const source = (await read(await readFile(MANNEQUIN))).getRoot().listMeshes();
    const output = (await read(cooked.buffer)).getRoot().listMeshes();
    for (const [m, mesh] of output.entries())
      for (const [p, primitive] of mesh.listPrimitives().entries()) {
        expect(primitive.getExtension<DiscreteLod>(TN_DISCRETE_LOD)).not.toBeNull();
        for (const semantic of ["JOINTS_0", "WEIGHTS_0"])
          expect(primitive.getAttribute(semantic)?.getArray()).toEqual(
            source[m]?.listPrimitives()[p]?.getAttribute(semantic)?.getArray(),
          );
      }
  });

  it("reaches a far rung of at most a quarter of the character", () => {
    const before = cooked.lod.primitives.reduce((sum, item) => sum + item.trianglesBefore, 0);
    const far = cooked.lod.primitives.reduce(
      (sum, item) => sum + (item.levels.at(-1)?.triangles ?? item.trianglesBefore),
      0,
    );
    expect(before).toBe(13_744);
    expect(far).toBeLessThanOrEqual(before * 0.25);
  });

  it("records an error no posed vertex exceeds, in metres", async () => {
    const { animations, scene } = await load(cooked.buffer);
    expect(animations).toHaveLength(33);
    const chains = (await read(cooked.buffer))
      .getRoot()
      .listMeshes()
      .flatMap((mesh) => mesh.listPrimitives())
      .map((primitive) => primitive.getExtension<DiscreteLod>(TN_DISCRETE_LOD) as DiscreteLod);
    const meshes: SkinnedMesh[] = [];
    scene.traverse((object) => {
      if ((object as SkinnedMesh).isSkinnedMesh) meshes.push(object as SkinnedMesh);
    });
    expect(meshes).toHaveLength(chains.length);
    const mixer = new AnimationMixer(scene);
    const triangle = new Triangle();
    const nearest = new Vector3();
    let measured = 0;
    for (const clip of animations) {
      mixer.stopAllAction();
      mixer.clipAction(clip).play();
      // The eight poses the bake samples.
      for (let pose = 0; pose < 8; pose += 1) {
        // The mixer wraps a clip at its exact end, so the last pose stays just inside it.
        mixer.setTime(Math.min((clip.duration * pose) / 7, clip.duration - 1e-4));
        scene.updateMatrixWorld(true);
        for (const [at, mesh] of meshes.entries()) {
          const chain = chains[at] as DiscreteLod;
          const posed = Array.from(
            { length: mesh.geometry.getAttribute("position").count },
            (_, vertex) =>
              mesh.getVertexPosition(vertex, new Vector3()).applyMatrix4(mesh.matrixWorld),
          );
          for (const [rung, indices] of chain.getIndices().entries()) {
            const level = indices.getArray() as Uint16Array;
            const recorded = chain.getAbsoluteErrors()[rung] as number;
            for (let vertex = at + pose; vertex < posed.length; vertex += 397) {
              const point = posed[vertex] as Vector3;
              let distance = Number.POSITIVE_INFINITY;
              for (let index = 0; index < level.length; index += 3) {
                triangle.set(
                  posed[level[index] as number] as Vector3,
                  posed[level[index + 1] as number] as Vector3,
                  posed[level[index + 2] as number] as Vector3,
                );
                distance = Math.min(
                  distance,
                  triangle.closestPointToPoint(point, nearest).distanceTo(point),
                );
              }
              expect(distance).toBeLessThanOrEqual(recorded + 1e-4);
              measured = Math.max(measured, distance);
            }
          }
        }
      }
    }
    // The bound is in metres, not in the rig's quantized units: a 1.8 m character's first rung moves
    // by at most 6 cm in any clip, and its far rung does move.
    expect(measured).toBeGreaterThan(0.001);
    for (const chain of chains) expect(chain.getAbsoluteErrors()[0]).toBeLessThan(0.06);
  }, 120_000);

  it("emits no coarse companion for a rig", async () => {
    expect(await coarseDocument(await read(cooked.buffer))).toBeUndefined();
  });
});
