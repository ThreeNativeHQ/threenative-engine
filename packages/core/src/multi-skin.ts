import type {
  BufferAttribute,
  BufferGeometry,
  InterleavedBufferAttribute,
  Object3D,
  SkinnedMesh,
  Vector3,
} from "three";
import { Matrix4, Vector4 } from "three";
import { hasCopyMatrixWorldHook } from "./engine-hooks.js";
import { patchMultiSkinMaterials } from "./multi-skin-materials.js";

/**
 * Full multi-weight glTF skinning for `JOINTS_0..N` / `WEIGHTS_0..N`.
 *
 * Three.js reads only the first four skin influences. A MetaHuman neck or face seam authored
 * with more than four needs every set evaluated, in the colour pass, the depth/shadow passes and
 * the CPU `applyBoneTransform` bounds/raycast path. `enableFullSkin(scene)` installs that:
 * the geometry's first set is renormalised so the remaining sets keep their original mass, each
 * mesh gets its own patched material with a WebGPU TSL position/normal/tangent node and the
 * classic WebGL shader chunks, depth and distance materials, and a CPU reference transform.
 *
 * Ported from Humanoit's `src/rig/influences.js` (MIT, see THIRD_PARTY_NOTICES.md).
 */

type SkinAttribute = BufferAttribute | InterleavedBufferAttribute;

interface ISkinAttributeSet {
  readonly joints: SkinAttribute;
  readonly weights: SkinAttribute;
}

const installed = new WeakSet<SkinnedMesh>();
const normalized = new WeakSet<BufferGeometry>();
const meshSets = new WeakMap<SkinnedMesh, readonly ISkinAttributeSet[]>();
const MATRIX = new Matrix4();
const BASE = new Vector4();
const TRANSFORMED = new Vector4();

function attributeOf(geometry: BufferGeometry, name: string): SkinAttribute | undefined {
  const found = (geometry.attributes as Record<string, SkinAttribute | undefined>)[name];
  return found !== undefined && typeof found.getComponent === "function" ? found : undefined;
}

/** Reads every `skinIndex`/`joints_n` + `skinWeight`/`weights_n` pair the geometry carries. */
function readSkinSets(geometry: BufferGeometry): readonly ISkinAttributeSet[] | undefined {
  const firstWeights = attributeOf(geometry, "skinWeight");
  const firstJoints = attributeOf(geometry, "skinIndex");
  if (firstWeights === undefined || firstJoints === undefined) return undefined;
  const weights: SkinAttribute[] = [firstWeights];
  const joints: SkinAttribute[] = [firstJoints];
  for (let n = 1; ; n += 1) {
    const weight = attributeOf(geometry, `weights_${n}`);
    const joint = attributeOf(geometry, `joints_${n}`);
    if (weight === undefined || joint === undefined) break;
    weights.push(weight);
    joints.push(joint);
  }
  return weights.map((setWeights, index) => ({
    joints: joints[index] as SkinAttribute,
    weights: setWeights,
  }));
}

function normalizeFirstSet(sets: readonly ISkinAttributeSet[]): void {
  const firstWeights = (sets[0] as ISkinAttributeSet).weights;
  const length = firstWeights.count;
  for (let i = 0; i < length; i += 1) {
    let tail = 0;
    let sum = 0;
    for (const [setIndex, set] of sets.entries()) {
      for (let c = 0; c < 4; c += 1) {
        const weight = set.weights.getComponent(i, c);
        if (!Number.isFinite(weight) || weight < 0) throw new Error("Invalid skin weights.");
        if (setIndex === 0) sum += weight;
        else tail += weight;
      }
    }
    if (tail > 1.00001 || sum < 1e-8) throw new Error("Invalid GLB influence distribution.");
    const factor = Math.max(0, 1 - tail) / sum;
    for (let c = 0; c < 4; c += 1) {
      firstWeights.setComponent(i, c, firstWeights.getComponent(i, c) * factor);
    }
  }
  firstWeights.needsUpdate = true;
}

/**
 * Enables full multi-weight skinning on every `SkinnedMesh` under `root` that carries
 * `joints_1`/`weights_1` or higher attribute sets.
 * @situation load a character GLB whose vertices carry more than four influences and skin all of them on web and native
 * @constraint invalid weights (non-finite, negative, a tail past 1 or an empty first set) throw; a material with its own `positionNode` or `castShadowPositionNode` throws TN_MULTI_SKIN_POSITION_NODE instead of being overwritten
 * @constraint on upstream three each mesh gets a cloned material plus matching depth/distance materials; on the owned engine the engine skin shader reads every set and the materials stay as authored. Both get a full-weight `applyBoneTransform`, and bounds are cleared so they are recomputed from the real skin
 * @example const patched = enableFullSkin(gltf.scene);
 */
export function enableFullSkin(root: Object3D): number {
  let total = 0;
  root.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.isSkinnedMesh !== true || installed.has(mesh)) return;
    const sets = readSkinSets(mesh.geometry);
    if (sets === undefined || sets.length < 2) return;
    if (!normalized.has(mesh.geometry)) {
      normalizeFirstSet(sets);
      normalized.add(mesh.geometry);
    }
    meshSets.set(mesh, sets);
    (
      mesh as unknown as {
        applyBoneTransform: (index: number, target: Vector3 | Vector4) => Vector3 | Vector4;
      }
    ).applyBoneTransform = (index, target) => applyMultiWeightBoneTransform(mesh, index, target);
    (mesh as unknown as { boundingBox: unknown }).boundingBox = null;
    (mesh as unknown as { boundingSphere: unknown }).boundingSphere = null;
    installed.add(mesh);
    total += 1;
    // The owned engine's skin shader sums every `joints_k`/`weights_k` set itself (colour, depth and
    // shadow passes), so its materials stay as authored; only upstream three needs the patched copies.
    if (hasCopyMatrixWorldHook(mesh)) return;
    patchMultiSkinMaterials(mesh, sets.length);
  });
  return total;
}

/**
 * CPU reference for a multi-weight skinned vertex, matching the GPU shader's weighted sum.
 * @situation read the skinned position of a multi-weight vertex for raycasts or bounds
 * @constraint call after `enableFullSkin` has normalised the attribute sets; a missing skin attribute set or joint index throws rather than reading undefined bones
 * @example applyMultiWeightBoneTransform(mesh, vertex, out);
 */
export function applyMultiWeightBoneTransform(
  mesh: SkinnedMesh,
  vertex: number,
  target: Vector3 | Vector4,
): Vector3 | Vector4 {
  const sets = meshSets.get(mesh) ?? readSkinSets(mesh.geometry);
  if (sets === undefined) throw new Error("Multi-weight skinning needs skinIndex and skinWeight.");
  const { bones, boneInverses } = mesh.skeleton;
  const isVector4 = (target as Vector4).isVector4 === true;
  if (isVector4) {
    BASE.copy(target as Vector4);
    (target as Vector4).set(0, 0, 0, 0);
  } else {
    const vector = target as Vector3;
    BASE.set(vector.x, vector.y, vector.z, 1);
    vector.set(0, 0, 0);
  }
  BASE.applyMatrix4(mesh.bindMatrix);
  let ax = 0;
  let ay = 0;
  let az = 0;
  let aw = 0;
  for (const set of sets) {
    for (let c = 0; c < 4; c += 1) {
      const weight = set.weights.getComponent(vertex, c);
      if (weight === 0) continue;
      const joint = set.joints.getComponent(vertex, c);
      const bone = bones[joint];
      const inverse = boneInverses[joint];
      if (bone === undefined || inverse === undefined)
        throw new Error(`Invalid skin joint index ${String(joint)}.`);
      MATRIX.multiplyMatrices(bone.matrixWorld, inverse);
      TRANSFORMED.copy(BASE).applyMatrix4(MATRIX);
      ax += TRANSFORMED.x * weight;
      ay += TRANSFORMED.y * weight;
      az += TRANSFORMED.z * weight;
      aw += TRANSFORMED.w * weight;
    }
  }
  if (isVector4) {
    TRANSFORMED.set(ax, ay, az, BASE.w);
    TRANSFORMED.applyMatrix4(mesh.bindMatrixInverse);
    (target as Vector4).set(TRANSFORMED.x, TRANSFORMED.y, TRANSFORMED.z, TRANSFORMED.w);
  } else {
    TRANSFORMED.set(ax, ay, az, aw);
    TRANSFORMED.applyMatrix4(mesh.bindMatrixInverse);
    const inverseW = TRANSFORMED.w === 0 ? 1 : 1 / TRANSFORMED.w;
    (target as Vector3).set(
      TRANSFORMED.x * inverseW,
      TRANSFORMED.y * inverseW,
      TRANSFORMED.z * inverseW,
    );
  }
  return target;
}
