import {
  type BatchedMesh,
  type BufferAttribute,
  type BufferGeometry,
  DataTexture,
  FloatType,
  type InstancedMesh,
  type InterleavedBufferAttribute,
  type Material,
  Matrix4,
  MeshDepthMaterial,
  MeshDistanceMaterial,
  type Object3D,
  RGBADepthPacking,
  RGBAFormat,
  type Skeleton,
  type SkinnedMesh,
  type Texture,
  type Vector3,
  Vector4,
} from "three";
import {
  Fn,
  OnObjectUpdate,
  attribute,
  batch,
  instancedMesh,
  int,
  ivec2,
  mat3,
  mat4,
  materialReference,
  morphReference,
  normalGeometry,
  normalLocal,
  positionGeometry,
  positionLocal,
  positionPrevious,
  reference,
  referenceBuffer,
  tangentLocal,
  texture,
  textureSize,
  uniform,
  vec4,
} from "three/tsl";
import { type Node, type NodeBuilder, NodeMaterial } from "three/webgpu";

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

type ScalarInput = Node<"float"> | Node<"int"> | Node<"uint">;

interface IBoneMatrixSource {
  element(index: ScalarInput): Node<"mat4">;
}

interface IBoneAwareBuilder extends NodeBuilder {
  getUniformBufferLimit?(): number;
  hasGeometryAttribute?(name: string): boolean;
  needsPreviousData?(): boolean;
}

interface IObjectEventFrame {
  readonly object?: SkinnedMesh;
  readonly frameId?: number;
}

type PatchableMaterial = Material & {
  positionNode?: Node | null;
  castShadowPositionNode?: Node | null;
  setupPosition?: (builder: NodeBuilder) => Node;
  onBeforeCompile: (shader: { vertexShader: string }, renderer: unknown) => void;
  customProgramCacheKey: () => string;
};

const installed = new WeakSet<SkinnedMesh>();
const normalized = new WeakSet<BufferGeometry>();
const meshSets = new WeakMap<SkinnedMesh, readonly ISkinAttributeSet[]>();
const skeletonsUpdated = new WeakMap<Skeleton, number>();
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

function setupPreviousBoneData(skeleton: Skeleton): void {
  if (skeleton.previousBoneMatrices === null) {
    skeleton.update();
    skeleton.previousBoneMatrices = new Float32Array(skeleton.boneMatrices ?? []);
  }
  if (skeleton.previousBoneTexture === null && skeleton.boneTexture !== null) {
    const image = skeleton.boneTexture.image as unknown as {
      width?: number;
      height?: number;
    } | null;
    const width = image?.width ?? Math.max(1, skeleton.bones.length * 4);
    const height = image?.height ?? 1;
    skeleton.previousBoneTexture = new DataTexture(
      skeleton.previousBoneMatrices,
      width,
      height,
      RGBAFormat,
      FloatType,
    );
    skeleton.previousBoneTexture.needsUpdate = true;
  }
}

function textureBoneMatrices(boneTexture: { load(uv: Node): Node<"vec4"> }): IBoneMatrixSource {
  const size = int(
    (textureSize(boneTexture as unknown as Node) as unknown as { x: Node<"float"> }).x,
  );
  return {
    element(index: ScalarInput): Node<"mat4"> {
      const j = int(index).mul(4);
      const y = j.div(size);
      const x = j.sub(y.mul(size));
      const coordinate = ivec2(x, y);
      const step1 = ivec2(x.add(1), y);
      const step2 = ivec2(x.add(2), y);
      const step3 = ivec2(x.add(3), y);
      return mat4(
        boneTexture.load(coordinate),
        boneTexture.load(step1),
        boneTexture.load(step2),
        boneTexture.load(step3),
      ) as unknown as Node<"mat4">;
    },
  };
}

function boneMatricesFor(
  builder: IBoneAwareBuilder,
  skeleton: Skeleton,
  previous: boolean,
): IBoneMatrixSource {
  const count = skeleton.bones.length;
  const limit =
    typeof builder.getUniformBufferLimit === "function"
      ? builder.getUniformBufferLimit()
      : Number.POSITIVE_INFINITY;
  if (count * 16 * 4 <= limit) {
    return referenceBuffer(
      previous ? "skeleton.previousBoneMatrices" : "skeleton.boneMatrices",
      "mat4",
      count,
      undefined as never,
    ) as unknown as IBoneMatrixSource;
  }
  if (previous) {
    if (skeleton.previousBoneTexture === null) setupPreviousBoneData(skeleton);
    const boneTexture = texture(skeleton.previousBoneTexture as Texture & object) as unknown as {
      load(uv: Node): Node<"vec4">;
      value?: Texture | null;
    };
    OnObjectUpdate((frame) => {
      const mesh = (frame as unknown as IObjectEventFrame).object;
      const currentSkeleton = mesh?.skeleton ?? skeleton;
      if (currentSkeleton.previousBoneTexture === null) setupPreviousBoneData(currentSkeleton);
      boneTexture.value = currentSkeleton.previousBoneTexture;
    });
    return textureBoneMatrices(boneTexture);
  }
  if (skeleton.boneTexture === null) skeleton.computeBoneTexture();
  const boneTexture = texture(skeleton.boneTexture as Texture & object) as unknown as {
    load(uv: Node): Node<"vec4">;
    value?: Texture | null;
  };
  OnObjectUpdate((frame) => {
    const mesh = (frame as unknown as IObjectEventFrame).object;
    const currentSkeleton = mesh?.skeleton ?? skeleton;
    if (currentSkeleton.boneTexture === null) currentSkeleton.computeBoneTexture();
    boneTexture.value = currentSkeleton.boneTexture;
  });
  return textureBoneMatrices(boneTexture);
}

function weightComponents(weights: Node<"vec4">): readonly Node<"float">[] {
  return [weights.x, weights.y, weights.z, weights.w];
}

function jointComponents(joints: Node<"uvec4">): readonly Node<"uint">[] {
  return [joints.x, joints.y, joints.z, joints.w];
}

function skinSetAttributes(set: number): {
  joints: Node<"uvec4">;
  weights: Node<"vec4">;
} {
  return {
    joints: attribute(set === 0 ? "skinIndex" : `joints_${set}`, "uvec4") as Node<"uvec4">,
    weights: attribute(set === 0 ? "skinWeight" : `weights_${set}`, "vec4") as Node<"vec4">,
  };
}

function joinedSkinMatrix(boneMatrices: IBoneMatrixSource, setCount: number): Node<"mat4"> {
  let sum: Node<"mat4"> | undefined;
  for (let set = 0; set < setCount; set += 1) {
    const { joints, weights } = skinSetAttributes(set);
    const indices = jointComponents(joints);
    const values = weightComponents(weights);
    for (let c = 0; c < 4; c += 1) {
      const matrix = boneMatrices.element(indices[c] as Node<"uint">);
      const term = matrix.mul(values[c] as Node<"float">) as Node<"mat4">;
      sum = sum === undefined ? term : (sum.add(term) as Node<"mat4">);
    }
  }
  return sum ?? mat4();
}

function skinnedPosition(
  boneMatrices: IBoneMatrixSource,
  bindMatrix: Node<"mat4">,
  bindMatrixInverse: Node<"mat4">,
  setCount: number,
  input: Node<"vec3">,
): Node<"vec3"> {
  const joined = joinedSkinMatrix(boneMatrices, setCount);
  const skinVertex = bindMatrix.mul(vec4(input, 1)) as unknown as Node<"vec4">;
  const skinned = joined.mul(skinVertex) as unknown as Node<"vec4">;
  return bindMatrixInverse.mul(skinned).xyz as unknown as Node<"vec3">;
}

function hasGeometryAttribute(builder: IBoneAwareBuilder, name: string): boolean {
  return typeof builder.hasGeometryAttribute === "function"
    ? builder.hasGeometryAttribute(name)
    : builder.geometry.hasAttribute(name);
}

function hasMorphAttributes(geometry: BufferGeometry): boolean {
  const morphs = geometry.morphAttributes;
  return morphs.position !== undefined || morphs.normal !== undefined || morphs.color !== undefined;
}

function applyMultiWeightSkin(
  builder: IBoneAwareBuilder,
  mesh: SkinnedMesh,
  setCount: number,
  normals: boolean,
): void {
  const skeleton = mesh.skeleton;
  const bindMatrix = reference("bindMatrix", "mat4", undefined as never) as unknown as Node<"mat4">;
  const bindMatrixInverse = reference(
    "bindMatrixInverse",
    "mat4",
    undefined as never,
  ) as unknown as Node<"mat4">;
  const boneMatrices = boneMatricesFor(builder, skeleton, false);
  const needsPreviousData = builder.needsPreviousData?.() === true;
  OnObjectUpdate((frame) => {
    const event = frame as unknown as IObjectEventFrame;
    const current =
      event.object !== undefined && event.object.isSkinnedMesh === true ? event.object : mesh;
    const currentSkeleton = current.skeleton ?? skeleton;
    if (needsPreviousData) setupPreviousBoneData(currentSkeleton);
    const frameId = event.frameId;
    if (frameId !== undefined && skeletonsUpdated.get(currentSkeleton) !== frameId) {
      skeletonsUpdated.set(currentSkeleton, frameId);
      if (currentSkeleton.previousBoneMatrices !== null) {
        const scheduled = (current as unknown as Record<symbol, Float32Array | undefined>)[
          Symbol.for("threenative.velocity.previousBoneMatrices")
        ];
        currentSkeleton.previousBoneMatrices.set(
          scheduled ?? currentSkeleton.boneMatrices ?? currentSkeleton.previousBoneMatrices,
        );
        if (currentSkeleton.previousBoneTexture !== null) {
          currentSkeleton.previousBoneTexture.needsUpdate = true;
        }
      }
      currentSkeleton.update();
    }
  });
  if (needsPreviousData) {
    const previousBindMatrixInverse = (
      uniform(mesh.bindMatrixInverse, "mat4") as unknown as {
        onObjectUpdate(callback: (frame: unknown) => Matrix4): Node<"mat4">;
      }
    ).onObjectUpdate((frame) => {
      const event = frame as unknown as IObjectEventFrame;
      const candidate =
        event.object !== undefined && event.object.isSkinnedMesh === true ? event.object : mesh;
      const record = candidate as unknown as Record<symbol, Matrix4 | undefined>;
      return (
        record[Symbol.for("threenative.velocity.previousBindMatrixInverse")] ??
        candidate.bindMatrixInverse
      );
    });
    const previousBoneMatrices = boneMatricesFor(builder, skeleton, true);
    positionPrevious.assign(
      skinnedPosition(
        previousBoneMatrices,
        bindMatrix,
        previousBindMatrixInverse,
        setCount,
        positionPrevious,
      ),
    );
  }
  const joined = joinedSkinMatrix(boneMatrices, setCount);
  const skinVertex = bindMatrix.mul(vec4(positionLocal, 1)) as unknown as Node<"vec4">;
  const skinned = joined.mul(skinVertex) as unknown as Node<"vec4">;
  positionLocal.assign(bindMatrixInverse.mul(skinned).xyz as unknown as Node<"vec3">);
  if (normals && hasGeometryAttribute(builder, "normal")) {
    const skinMatrix = bindMatrixInverse.mul(joined).mul(bindMatrix) as unknown as Node<"mat4">;
    const rotation = mat3(skinMatrix);
    normalLocal.assign(rotation.mul(normalLocal) as unknown as Node<"vec3">);
    if (hasGeometryAttribute(builder, "tangent")) {
      tangentLocal.assign(rotation.mul(tangentLocal) as unknown as Node<"vec3">);
    }
  }
}

function applyDisplacement(): void {
  const displacementMap = materialReference("displacementMap", "texture") as unknown as {
    x: Node<"float">;
  };
  const scale = materialReference("displacementScale", "float") as unknown as Node<"float">;
  const bias = materialReference("displacementBias", "float") as unknown as Node<"float">;
  const offset = normalLocal
    .normalize()
    .mul(displacementMap.x.mul(scale).add(bias)) as unknown as Node<"vec3">;
  positionLocal.addAssign(offset);
}

function setupMultiWeightPosition(this: NodeMaterial, builder: NodeBuilder): Node {
  const setCount = (this as unknown as { __tnMultiSkinSets?: number }).__tnMultiSkinSets;
  if (setCount === undefined) return NodeMaterial.prototype.setupPosition.call(this, builder);
  const aware = builder as IBoneAwareBuilder;
  const mesh = builder.object as SkinnedMesh;
  const geometry = builder.geometry as BufferGeometry;
  if (hasMorphAttributes(geometry)) morphReference(mesh);
  applyMultiWeightSkin(aware, mesh, setCount, true);
  if (Reflect.get(this, "displacementMap")) applyDisplacement();
  if ((mesh as unknown as { isBatchedMesh?: boolean }).isBatchedMesh === true) {
    batch(mesh as unknown as BatchedMesh);
  }
  const instanced = mesh as unknown as {
    isInstancedMesh?: boolean;
    instanceMatrix?: { isInstancedBufferAttribute?: boolean };
  };
  if (
    instanced.isInstancedMesh === true &&
    instanced.instanceMatrix?.isInstancedBufferAttribute === true
  ) {
    instancedMesh(mesh as unknown as InstancedMesh);
  }
  return positionLocal;
}

function shadowPositionNodeFor(setCount: number): Node<"vec3"> {
  return Fn((_inputs: unknown, builder: NodeBuilder) => {
    const aware = builder as IBoneAwareBuilder;
    const mesh = builder.object as SkinnedMesh;
    const geometry = builder.geometry as BufferGeometry;
    const hasDisplacement = Boolean(Reflect.get(builder.material, "displacementMap"));
    // The shadow override already ran the stock four-weight vertex pipeline.
    positionLocal.assign(positionGeometry);
    if (hasDisplacement && hasGeometryAttribute(aware, "normal"))
      normalLocal.assign(normalGeometry);
    if (hasMorphAttributes(geometry)) morphReference(mesh);
    applyMultiWeightSkin(aware, mesh, setCount, hasDisplacement);
    if (hasDisplacement) applyDisplacement();
    return positionLocal;
  })() as unknown as Node<"vec3">;
}

function patchMaterial(material: Material, setCount: number): Material {
  if (
    Reflect.get(material, "positionNode") != null ||
    Reflect.get(material, "castShadowPositionNode") != null
  )
    throw new Error(
      "TN_MULTI_SKIN_POSITION_NODE: a material that moves its own vertices cannot take multi-weight skinning.",
    );
  const copy = material.clone() as PatchableMaterial;
  let fields = "";
  let accumulate = "";
  for (let k = 1; k < setCount; k += 1) {
    fields += `attribute vec4 weights_${k};\nattribute vec4 joints_${k};\n`;
    for (const c of "xyzw")
      accumulate += `if (weights_${k}.${c} > 0.) joinedSkin += weights_${k}.${c} * getBoneMatrix(joints_${k}.${c});\n`;
  }
  const old = copy.onBeforeCompile;
  const cache = copy.customProgramCacheKey();
  copy.onBeforeCompile = function (shader, renderer) {
    old.call(this, shader, renderer);
    shader.vertexShader = fields + shader.vertexShader;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <skinbase_vertex>",
        `#include <skinbase_vertex>
      mat4 joinedSkin = skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW;
      ${accumulate}
      `,
      )
      .replace(
        "#include <skinnormal_vertex>",
        `
      mat4 skinMatrix = bindMatrixInverse * joinedSkin * bindMatrix;
      objectNormal = (skinMatrix * vec4(objectNormal,0.)).xyz;
      #ifdef USE_TANGENT
        objectTangent = (skinMatrix * vec4(objectTangent,0.)).xyz;
      #endif
      `,
      )
      .replace(
        "#include <skinning_vertex>",
        `
      transformed = (bindMatrixInverse * joinedSkin * bindMatrix * vec4(transformed,1.)).xyz;
      `,
      );
  };
  copy.customProgramCacheKey = () => `${cache}|joined-${setCount}`;
  copy.positionNode = null;
  copy.castShadowPositionNode = shadowPositionNodeFor(setCount);
  (copy as unknown as { __tnMultiSkinSets?: number }).__tnMultiSkinSets = setCount;
  copy.setupPosition = setupMultiWeightPosition;
  copy.needsUpdate = true;
  return copy;
}

/**
 * Enables full multi-weight skinning on every `SkinnedMesh` under `root` that carries
 * `joints_1`/`weights_1` or higher attribute sets.
 * @situation load a character GLB whose vertices carry more than four influences and skin all of them on web and native
 * @constraint invalid weights (non-finite, negative, a tail past 1 or an empty first set) throw; a material with its own `positionNode` or `castShadowPositionNode` throws TN_MULTI_SKIN_POSITION_NODE instead of being overwritten
 * @constraint each mesh gets a cloned material plus matching depth/distance materials and a full-weight `applyBoneTransform`, and bounds are cleared so three recomputes them from the real skin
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
    const copy = (material: Material): Material => patchMaterial(material, sets.length);
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copy) : copy(mesh.material);
    mesh.customDepthMaterial = patchMaterial(
      new MeshDepthMaterial({ depthPacking: RGBADepthPacking }),
      sets.length,
    );
    mesh.customDistanceMaterial = patchMaterial(new MeshDistanceMaterial(), sets.length);
    (
      mesh as unknown as {
        applyBoneTransform: (index: number, target: Vector3 | Vector4) => Vector3 | Vector4;
      }
    ).applyBoneTransform = (index, target) => applyMultiWeightBoneTransform(mesh, index, target);
    (mesh as unknown as { boundingBox: unknown }).boundingBox = null;
    (mesh as unknown as { boundingSphere: unknown }).boundingSphere = null;
    installed.add(mesh);
    total += 1;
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
