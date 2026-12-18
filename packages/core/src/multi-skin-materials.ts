import {
  type BatchedMesh,
  type BufferAttribute,
  type BufferGeometry,
  DataTexture,
  FloatType,
  type InstancedMesh,
  type InterleavedBufferAttribute,
  type Material,
  type Matrix4,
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
 * Upstream three's half of `enableFullSkin` (see multi-skin.ts): the patched colour, depth and distance
 * materials whose WebGPU TSL and WebGL shader chunks sum every `joints_k`/`weights_k` set. The owned
 * engine's skin shader reads every set itself, so its native bundle routes this module to a stub.
 *
 * Ported from Humanoit's `src/rig/influences.js` (MIT, see THIRD_PARTY_NOTICES.md).
 */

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

const skeletonsUpdated = new WeakMap<Skeleton, number>();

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

/** Replaces the mesh's materials with multi-weight copies and installs matching depth/distance materials. */
export function patchMultiSkinMaterials(mesh: SkinnedMesh, setCount: number): void {
  const copy = (material: Material): Material => patchMaterial(material, setCount);
  mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copy) : copy(mesh.material);
  mesh.customDepthMaterial = patchMaterial(
    new MeshDepthMaterial({ depthPacking: RGBADepthPacking }),
    setCount,
  );
  mesh.customDistanceMaterial = patchMaterial(new MeshDistanceMaterial(), setCount);
}
