import { channel as diagnosticsChannel } from "node:diagnostics_channel";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { Document, Material, Node, Primitive } from "@gltf-transform/core";
import type { Light } from "@gltf-transform/extensions";
import { BufferAttribute, BufferGeometry, DoubleSide, Ray } from "three";
import { decodeImageBytes } from "./decode-image.js";

type Vec2 = readonly [number, number];
type Vec3 = readonly [number, number, number];

export interface ITriangle {
  /** Diffuse albedo the bounce light picks up here: base colour x (1 - metallic), linear. */
  readonly albedo: Vec3;
  readonly material: string;
  readonly normals: readonly [Vec3, Vec3, Vec3];
  readonly positions: readonly [Vec3, Vec3, Vec3];
  readonly uv: readonly [Vec2, Vec2, Vec2];
}

export interface IPunctualLight {
  readonly color: Vec3;
  readonly direction: Vec3;
  readonly innerConeAngle: number;
  readonly intensity: number;
  readonly outerConeAngle: number;
  readonly position: Vec3;
  readonly range: number | null;
  readonly type: "directional" | "point" | "spot";
}

/**
 * Where the texels are shaded. `auto` (default) uses CUDA when the machine can and the atlas is
 * large enough, and the CPU otherwise. `cpu` is the reference. `cuda` demands the GPU.
 */
export type LightmapBackend = "auto" | "cpu" | "cuda";

/** Atlases below this many texels bake faster on the CPU than CUDA can start (PRD-981 bench). */
export const AUTO_CUDA_MIN_TEXELS = 512 * 512;

/** An explicit `cuda` bake's deadline for direct light; bounce light extends it. */
const CUDA_BAKE_TIMEOUT_MS = 30 * 60_000;

/** With bounce light or occlusion on, even small atlases bake faster on CUDA. */
export const AUTO_CUDA_MIN_INDIRECT_TEXELS = 64 * 64;

/** `auto` gives up on a stalled or shared GPU after this, because the CPU can still bake. */
const AUTO_CUDA_TIMEOUT_MS = 2 * 60_000;

/**
 * Bounce light adds work the fixed deadline cannot cover: 1.2 microseconds per texel-path, ten
 * times the RTX 2080's measured 0.115 (PRD-981 bench), on top of the direct-light deadline.
 */
function cudaDeadline(
  base: number,
  width: number,
  height: number,
  indirect: ILightmapIndirect,
): number {
  if (!bakesIndirect(indirect)) return base;
  const paths = width * height * indirect.samples * Math.max(1, indirect.bounces);
  return base + Math.ceil(paths * 1.2e-3);
}

/**
 * Ambient occlusion, as Unreal Lightmass applies it (UE 5.8.3:
 * Engine/Source/Runtime/Engine/Classes/GameFramework/WorldSettings.h:189-205, defaults at :231-235).
 * The occluded share of the first-bounce hemisphere rays darkens direct and indirect light.
 */
export interface IAmbientOcclusion {
  /** How much of the occlusion darkens direct light (Lightmass default 0.5). */
  readonly directFraction: number;
  /** Share of occluded rays that counts as fully occluded (Lightmass default 1). */
  readonly fullyOccludedFraction: number;
  /** How much of the occlusion darkens bounce light (Lightmass default 1). */
  readonly indirectFraction: number;
  /** Metres within which a hit occludes (Lightmass 200 cm). */
  readonly maxDistance: number;
}

/** Bounce light and ambient occlusion; `bounces: 0` and no occlusion bakes direct light only. */
export interface ILightmapIndirect {
  readonly ambientOcclusion: IAmbientOcclusion | null;
  /** Light bounces after the first hit (Lightmass `NumIndirectLightingBounces`, default 3). */
  readonly bounces: number;
  /** Cosine-weighted hemisphere paths per texel. */
  readonly samples: number;
}

/** Direct light only: the PRD-981 bake, byte for byte. */
export const DIRECT_LIGHT_ONLY: ILightmapIndirect = {
  ambientOcclusion: null,
  bounces: 0,
  samples: 1,
};

export const DEFAULT_AMBIENT_OCCLUSION: IAmbientOcclusion = {
  directFraction: 0.5,
  fullyOccludedFraction: 1,
  indirectFraction: 1,
  maxDistance: 2,
};

/** Diagnostics channel for phase timings; publishes only while a subscriber is attached. */
export const LIGHTMAP_TIMING_CHANNEL = "threenative:assets:lightmap-timing";

export interface ILightmapTimingSpan {
  readonly detail?: Readonly<Record<string, unknown>>;
  readonly durationMs: number;
  readonly endedAt: number;
  readonly name: string;
  readonly startedAt: number;
}

const lightmapTiming = diagnosticsChannel(LIGHTMAP_TIMING_CHANNEL);

/** Publishes one phase span; no listener means no output and no extra allocation. */
export function publishLightmapSpan(
  name: string,
  startedAt: number,
  detail?: Readonly<Record<string, unknown>>,
): void {
  if (!lightmapTiming.hasSubscribers) return;
  const endedAt = performance.now();
  lightmapTiming.publish({
    durationMs: endedAt - startedAt,
    endedAt,
    name,
    startedAt,
    ...(detail === undefined ? {} : { detail }),
  });
}

/** Publishes a span timed by another process, such as the CUDA kernel child. */
export function publishLightmapDuration(
  name: string,
  durationMs: number,
  detail?: Readonly<Record<string, unknown>>,
): void {
  if (!lightmapTiming.hasSubscribers) return;
  const endedAt = performance.now();
  lightmapTiming.publish({
    durationMs,
    endedAt,
    name,
    startedAt: endedAt - durationMs,
    ...(detail === undefined ? {} : { detail }),
  });
}

export interface ILightmapBakeResult {
  /** The backend that actually shaded the texels; an explicit `cuda` never reports a CPU bake. */
  readonly backend: "cpu" | "cuda";
  /** The CUDA device that ran the bake; absent for the CPU. */
  readonly device?: string;
  /** Why `auto` baked on the CPU; absent when CUDA ran or the CPU was asked for. */
  readonly fallbackReason?: string;
  readonly dilatedTexels: number;
  readonly height: number;
  readonly materialTargets: readonly string[];
  readonly occludedTexels: number;
  readonly pixels: Uint8Array;
  readonly validTexels: number;
  readonly width: number;
}

function add(left: Vec3, right: Vec3): Vec3 {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function subtract(left: Vec3, right: Vec3): Vec3 {
  return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
}

function scale(value: Vec3, amount: number): Vec3 {
  return [value[0] * amount, value[1] * amount, value[2] * amount];
}

function dot(left: Vec3, right: Vec3): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function cross(left: Vec3, right: Vec3): Vec3 {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
}

function length(value: Vec3): number {
  return Math.sqrt(dot(value, value));
}

function normalize(value: Vec3): Vec3 {
  const magnitude = length(value);
  return magnitude === 0 ? [0, 1, 0] : scale(value, 1 / magnitude);
}

function transformPosition(matrix: readonly number[], value: Vec3): Vec3 {
  return [
    (matrix[0] ?? 1) * value[0] +
      (matrix[4] ?? 0) * value[1] +
      (matrix[8] ?? 0) * value[2] +
      (matrix[12] ?? 0),
    (matrix[1] ?? 0) * value[0] +
      (matrix[5] ?? 1) * value[1] +
      (matrix[9] ?? 0) * value[2] +
      (matrix[13] ?? 0),
    (matrix[2] ?? 0) * value[0] +
      (matrix[6] ?? 0) * value[1] +
      (matrix[10] ?? 1) * value[2] +
      (matrix[14] ?? 0),
  ];
}

function transformDirection(matrix: readonly number[], value: Vec3): Vec3 {
  return normalize([
    (matrix[0] ?? 1) * value[0] + (matrix[4] ?? 0) * value[1] + (matrix[8] ?? 0) * value[2],
    (matrix[1] ?? 0) * value[0] + (matrix[5] ?? 1) * value[1] + (matrix[9] ?? 0) * value[2],
    (matrix[2] ?? 0) * value[0] + (matrix[6] ?? 0) * value[1] + (matrix[10] ?? 1) * value[2],
  ]);
}

function transformNormal(matrix: readonly number[], value: Vec3): Vec3 {
  const column0: Vec3 = [matrix[0] ?? 1, matrix[1] ?? 0, matrix[2] ?? 0];
  const column1: Vec3 = [matrix[4] ?? 0, matrix[5] ?? 1, matrix[6] ?? 0];
  const column2: Vec3 = [matrix[8] ?? 0, matrix[9] ?? 0, matrix[10] ?? 1];
  const determinant = dot(column0, cross(column1, column2));
  const cofactor = add(
    add(scale(cross(column1, column2), value[0]), scale(cross(column2, column0), value[1])),
    scale(cross(column0, column1), value[2]),
  );
  return normalize(scale(cofactor, determinant < 0 ? -1 : 1));
}

function reachableNodes(document: Document): Node[] {
  const nodes: Node[] = [];
  const seen = new Set<Node>();
  const visit = (node: Node): void => {
    if (seen.has(node)) return;
    seen.add(node);
    nodes.push(node);
    for (const child of node.listChildren()) visit(child);
  };
  for (const scene of document.getRoot().listScenes()) {
    for (const child of scene.listChildren()) visit(child);
  }
  return nodes;
}

function accessorVec3(primitive: Primitive, semantic: string, index: number): Vec3 | null {
  const accessor = primitive.getAttribute(semantic);
  const array = accessor?.getArray();
  if (array == null) return null;
  const offset = index * 3;
  return [array[offset] ?? 0, array[offset + 1] ?? 0, array[offset + 2] ?? 0];
}

function accessorVec2(primitive: Primitive, semantic: string, index: number): Vec2 | null {
  const accessor = primitive.getAttribute(semantic);
  const array = accessor?.getArray();
  if (array == null) return null;
  const offset = index * 2;
  return [array[offset] ?? 0, array[offset + 1] ?? 0];
}

function triangleFrom(
  primitive: Primitive,
  matrix: readonly number[],
  indices: readonly [number, number, number],
  albedo: Vec3,
): ITriangle {
  const localPosition0 = accessorVec3(primitive, "POSITION", indices[0]);
  const localPosition1 = accessorVec3(primitive, "POSITION", indices[1]);
  const localPosition2 = accessorVec3(primitive, "POSITION", indices[2]);
  const uv0 = accessorVec2(primitive, "TEXCOORD_1", indices[0]);
  const uv1 = accessorVec2(primitive, "TEXCOORD_1", indices[1]);
  const uv2 = accessorVec2(primitive, "TEXCOORD_1", indices[2]);
  if (
    localPosition0 === null ||
    localPosition1 === null ||
    localPosition2 === null ||
    uv0 === null ||
    uv1 === null ||
    uv2 === null
  ) {
    throw new Error(
      "TN_ASSETS_LIGHTMAP_UV2_MISSING: a baked primitive lacks positions or TEXCOORD_1.",
    );
  }
  const positions: [Vec3, Vec3, Vec3] = [
    transformPosition(matrix, localPosition0),
    transformPosition(matrix, localPosition1),
    transformPosition(matrix, localPosition2),
  ];
  const faceNormal = normalize(
    cross(subtract(positions[1], positions[0]), subtract(positions[2], positions[0])),
  );
  const normals = indices.map((index) => {
    const local = accessorVec3(primitive, "NORMAL", index);
    return local === null ? faceNormal : transformNormal(matrix, local);
  }) as [Vec3, Vec3, Vec3];
  return {
    albedo,
    material: primitive.getMaterial()?.getName() ?? "",
    normals,
    positions,
    uv: [uv0, uv1, uv2],
  };
}

type AlbedoOf = (material: Material | null) => Vec3;

/** glTF's default material is white and fully metallic, so it reflects no diffuse light. */
function factorAlbedo(material: Material | null): Vec3 {
  if (material === null) return [0, 0, 0];
  const [red = 1, green = 1, blue = 1] = material.getBaseColorFactor();
  const diffuse = 1 - material.getMetallicFactor();
  return [red * diffuse, green * diffuse, blue * diffuse];
}

function srgbToLinear(value: number): number {
  const unit = value / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
}

/**
 * Each material's diffuse albedo for bounce light: the base colour factor times the mean linear
 * colour of its base colour texture, times (1 - metallic). A texture that cannot be decoded counts
 * as white. Runs on the host only, so the GPU reads the same numbers.
 */
export async function lightmapMaterialAlbedo(document: Document): Promise<AlbedoOf> {
  const albedo = new Map<Material, Vec3>();
  for (const material of document.getRoot().listMaterials()) {
    let mean: Vec3 = [1, 1, 1];
    const image = material.getBaseColorTexture()?.getImage();
    if (image != null) {
      try {
        const decoded = await decodeImageBytes(Buffer.from(image), material.getName());
        let red = 0;
        let green = 0;
        let blue = 0;
        const texels = decoded.width * decoded.height;
        for (let texel = 0; texel < texels; texel += 1) {
          red += srgbToLinear(decoded.data[texel * 4] ?? 0);
          green += srgbToLinear(decoded.data[texel * 4 + 1] ?? 0);
          blue += srgbToLinear(decoded.data[texel * 4 + 2] ?? 0);
        }
        mean = [red / texels, green / texels, blue / texels];
      } catch {
        // ponytail: an undecodable texture bakes as white; report it if a real asset hits this.
      }
    }
    const factor = factorAlbedo(material);
    albedo.set(material, [factor[0] * mean[0], factor[1] * mean[1], factor[2] * mean[2]]);
  }
  return (material) => (material === null ? [0, 0, 0] : (albedo.get(material) ?? [0, 0, 0]));
}

function sceneTriangles(
  document: Document,
  nodes: readonly Node[],
  albedoOf: AlbedoOf,
): ITriangle[] {
  const meshUses = new Map<NonNullable<ReturnType<Node["getMesh"]>>, number>();
  for (const node of nodes) {
    const mesh = node.getMesh();
    if (mesh !== null) meshUses.set(mesh, (meshUses.get(mesh) ?? 0) + 1);
  }
  if ([...meshUses.values()].some((count) => count > 1)) {
    throw new Error(
      "TN_ASSETS_LIGHTMAP_INSTANCING_UNSUPPORTED: one mesh is used by multiple scene nodes.",
    );
  }
  const triangles: ITriangle[] = [];
  for (const node of nodes) {
    const mesh = node.getMesh();
    if (mesh === null) continue;
    for (const primitive of mesh.listPrimitives()) {
      const albedo = albedoOf(primitive.getMaterial());
      const indices = primitive.getIndices()?.getArray();
      if (indices == null) {
        throw new Error("TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED: bake input is not indexed.");
      }
      for (let offset = 0; offset < indices.length; offset += 3) {
        const first = indices[offset];
        const second = indices[offset + 1];
        const third = indices[offset + 2];
        if (first === undefined || second === undefined || third === undefined) continue;
        triangles.push(
          triangleFrom(primitive, node.getWorldMatrix(), [first, second, third], albedo),
        );
      }
    }
  }
  return triangles;
}

function sceneLights(nodes: readonly Node[]): IPunctualLight[] {
  const lights: IPunctualLight[] = [];
  for (const node of nodes) {
    const light = node.getExtension<Light>("KHR_lights_punctual");
    if (light === null) continue;
    const matrix = node.getWorldMatrix();
    lights.push({
      color: light.getColor() as Vec3,
      direction: transformDirection(matrix, [0, 0, -1]),
      innerConeAngle: light.getInnerConeAngle(),
      intensity: light.getIntensity(),
      outerConeAngle: light.getOuterConeAngle(),
      position: transformPosition(matrix, [0, 0, 0]),
      range: light.getRange(),
      type: light.getType(),
    });
  }
  return lights;
}

export interface IRayHit {
  readonly distance: number;
  readonly point: Vec3;
  readonly triangle: number;
}

export interface IOcclusionIndex {
  /** The nearest hit past 1e-6; equal distances go to the lower triangle index, as on the GPU. */
  closest(origin: Vec3, direction: Vec3): IRayHit | null;
  dispose(): void;
  hits(origin: Vec3, direction: Vec3, maximum: number): boolean;
}

/** The CPU's shadow-ray index; exported for the CUDA spot-check spec. */
export async function lightmapOcclusionIndex(
  triangles: readonly ITriangle[],
): Promise<IOcclusionIndex> {
  const { MeshBVH } = await import("three-mesh-bvh");
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(
      new Float32Array(
        triangles.flatMap((triangle) => triangle.positions.flatMap((position) => [...position])),
      ),
      3,
    ),
  );
  const bvh = new MeshBVH(geometry);
  // The BVH reorders the index it adds to the triangle soup; its first vertex names the triangle.
  const index = geometry.getIndex()?.array;
  const ray = new Ray();
  return {
    closest(origin: Vec3, direction: Vec3): IRayHit | null {
      ray.origin.set(...origin);
      ray.direction.set(...direction);
      let best: IRayHit | null = null;
      for (const hit of bvh.raycast(ray, DoubleSide, 1e-6, Number.POSITIVE_INFINITY)) {
        const face = hit.faceIndex ?? 0;
        const triangle = index === undefined ? face : (index[face * 3] ?? 0) / 3;
        if (
          best === null ||
          hit.distance < best.distance ||
          (hit.distance === best.distance && triangle < best.triangle)
        ) {
          best = {
            distance: hit.distance,
            point: [hit.point.x, hit.point.y, hit.point.z],
            triangle,
          };
        }
      }
      return best;
    },
    dispose(): void {
      geometry.dispose();
    },
    hits(origin: Vec3, direction: Vec3, maximum: number): boolean {
      ray.origin.set(...origin);
      ray.direction.set(...direction);
      return bvh.raycastFirst(ray, DoubleSide, 1e-6, maximum) !== null;
    },
  };
}

interface ILightSample {
  readonly direction: Vec3;
  readonly maximum: number;
  readonly strength: number;
}

function sampleLight(light: IPunctualLight, position: Vec3): ILightSample | null {
  if (light.type === "directional") {
    return {
      direction: scale(light.direction, -1),
      maximum: Number.POSITIVE_INFINITY,
      strength: light.intensity,
    };
  }
  const offset = subtract(light.position, position);
  const distance = length(offset);
  if (distance === 0 || (light.range !== null && distance > light.range)) return null;
  let strength = light.intensity / Math.max(distance * distance, 1e-6);
  if (light.type === "spot") {
    const fromLight = scale(normalize(offset), -1);
    const cosine = dot(light.direction, fromLight);
    const outer = Math.cos(light.outerConeAngle);
    if (cosine <= outer) return null;
    const inner = Math.cos(light.innerConeAngle);
    strength *= inner === outer ? 1 : Math.min(1, (cosine - outer) / (inner - outer));
  }
  return { direction: scale(offset, 1 / distance), maximum: distance - 1e-5, strength };
}

function barycentric(point: Vec2, triangle: readonly [Vec2, Vec2, Vec2]): Vec3 | null {
  const [a, b, c] = triangle;
  const denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(denominator) < 1e-12) return null;
  const first =
    ((b[1] - c[1]) * (point[0] - c[0]) + (c[0] - b[0]) * (point[1] - c[1])) / denominator;
  const second =
    ((c[1] - a[1]) * (point[0] - c[0]) + (a[0] - c[0]) * (point[1] - c[1])) / denominator;
  const third = 1 - first - second;
  return first >= -1e-7 && second >= -1e-7 && third >= -1e-7 ? [first, second, third] : null;
}

function interpolate(values: readonly [Vec3, Vec3, Vec3], weights: Vec3): Vec3 {
  return add(
    add(scale(values[0], weights[0]), scale(values[1], weights[1])),
    scale(values[2], weights[2]),
  );
}

function shadeTexel(
  position: Vec3,
  normal: Vec3,
  lights: readonly IPunctualLight[],
  occlusion: IOcclusionIndex,
): { color: Vec3; occluded: boolean } {
  let color: Vec3 = [0, 0, 0];
  let occluded = false;
  const origin = add(position, scale(normal, 1e-5));
  for (const light of lights) {
    const sample = sampleLight(light, position);
    if (sample === null) continue;
    const lambert = Math.max(0, dot(normal, sample.direction));
    if (lambert === 0) continue;
    const blocked = occlusion.hits(origin, sample.direction, sample.maximum);
    if (blocked) {
      occluded = true;
      continue;
    }
    color = add(color, scale(light.color, lambert * sample.strength));
  }
  return { color, occluded };
}

// ---- bounce light and ambient occlusion: only exact IEEE operations (+ - * / sqrt and integer
// hashing), so the CUDA kernel reproduces every bit; no Math.sin/cos/pow on the sampled path. ----

/** PCG hash (Jarcho & Olano 2020) on unsigned 32-bit integers. */
function pcg(value: number): number {
  const state = (Math.imul(value >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

interface ISampler {
  state: number;
}

/** A uniform double in [0, 1) with 24 random bits, exact in both languages. */
function uniform(sampler: ISampler): number {
  sampler.state = pcg(sampler.state);
  return (sampler.state >>> 8) * (1 / 16777216);
}

/** A cosine-weighted direction around `normal`: rejection-sampled disk, lifted (Malley). */
function cosineDirection(normal: Vec3, sampler: ISampler): Vec3 {
  let x = 0;
  let y = 0;
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const u = 2 * uniform(sampler) - 1;
    const v = 2 * uniform(sampler) - 1;
    if (u * u + v * v < 1) {
      x = u;
      y = v;
      break;
    }
  }
  const z = Math.sqrt(1 - (x * x + y * y));
  // Orthonormal basis without a branch on the axis (Duff et al. 2017).
  const sign = normal[2] >= 0 ? 1 : -1;
  const a = -1 / (sign + normal[2]);
  const b = normal[0] * normal[1] * a;
  const tangent: Vec3 = [1 + sign * normal[0] * normal[0] * a, sign * b, -sign * normal[0]];
  const bitangent: Vec3 = [b, sign + normal[1] * normal[1] * a, -normal[1]];
  return [
    tangent[0] * x + bitangent[0] * y + normal[0] * z,
    tangent[1] * x + bitangent[1] * y + normal[1] * z,
    tangent[2] * x + bitangent[2] * y + normal[2] * z,
  ];
}

/** Barycentric weights of a point on a triangle, in world space. */
function surfaceWeights(point: Vec3, positions: readonly [Vec3, Vec3, Vec3]): Vec3 {
  const edge0 = subtract(positions[1], positions[0]);
  const edge1 = subtract(positions[2], positions[0]);
  const toPoint = subtract(point, positions[0]);
  const d00 = dot(edge0, edge0);
  const d01 = dot(edge0, edge1);
  const d11 = dot(edge1, edge1);
  const d20 = dot(toPoint, edge0);
  const d21 = dot(toPoint, edge1);
  const denominator = d00 * d11 - d01 * d01;
  if (denominator === 0) return [1 / 3, 1 / 3, 1 / 3];
  const second = (d11 * d20 - d01 * d21) / denominator;
  const third = (d00 * d21 - d01 * d20) / denominator;
  return [1 - second - third, second, third];
}

export interface IGatherScene {
  readonly indirect: ILightmapIndirect;
  readonly lights: readonly IPunctualLight[];
  readonly occlusion: IOcclusionIndex;
  readonly triangles: readonly ITriangle[];
}

/**
 * One path: adds its bounce light to `sum` in place and returns whether its first ray was occluded
 * within the ambient occlusion reach. Mirrors the kernel's inner loop in shadeIndirect().
 */
function tracePath(
  position: Vec3,
  normal: Vec3,
  sampler: ISampler,
  scene: IGatherScene,
  sum: [number, number, number],
): boolean {
  const { ambientOcclusion, bounces } = scene.indirect;
  const rays = Math.max(bounces, ambientOcclusion === null ? 0 : 1);
  let occluded = false;
  let throughput: Vec3 = [1, 1, 1];
  let at = position;
  let facing = normal;
  for (let bounce = 0; bounce < rays; bounce += 1) {
    const direction = cosineDirection(facing, sampler);
    const hit = scene.occlusion.closest(add(at, scale(facing, 1e-5)), direction);
    if (hit === null) break;
    if (bounce === 0 && ambientOcclusion !== null)
      occluded = hit.distance < ambientOcclusion.maxDistance;
    if (bounce >= bounces) break;
    const triangle = scene.triangles[hit.triangle] as ITriangle;
    throughput = [
      throughput[0] * triangle.albedo[0],
      throughput[1] * triangle.albedo[1],
      throughput[2] * triangle.albedo[2],
    ];
    // A black or fully metallic surface ends the path: it reflects no diffuse light.
    if (throughput[0] === 0 && throughput[1] === 0 && throughput[2] === 0) break;
    facing = gatherHit(hit, triangle, direction, throughput, scene, sum);
    at = hit.point;
  }
  return occluded;
}

/** Adds a hit's direct light times the path throughput to `sum`; returns the facing normal. */
function gatherHit(
  hit: IRayHit,
  triangle: ITriangle,
  direction: Vec3,
  throughput: Vec3,
  scene: IGatherScene,
  sum: [number, number, number],
): Vec3 {
  let normal = normalize(
    interpolate(triangle.normals, surfaceWeights(hit.point, triangle.positions)),
  );
  if (dot(normal, direction) > 0) normal = scale(normal, -1);
  const light = shadeTexel(hit.point, normal, scene.lights, scene.occlusion).color;
  sum[0] = sum[0] + throughput[0] * light[0];
  sum[1] = sum[1] + throughput[1] * light[1];
  sum[2] = sum[2] + throughput[2] * light[2];
  return normal;
}

/**
 * Raw bounce light and occlusion at one texel: [red, green, blue, occlusion]. Each of `samples`
 * paths starts on a cosine-weighted direction, gathers direct light (with shadow rays) at every
 * hit times the albedo product so far, and continues for `bounces` hits. With cosine sampling of a
 * Lambert surface the pi factors cancel, so the bounce irradiance is the mean of the path sums.
 * Occlusion is the share of first rays that hit within `maxDistance`. The sampler is seeded by
 * the texel and the path, never by thread order. Exported for the parity spec.
 */
export function shadeIndirect(
  pixel: number,
  position: Vec3,
  normal: Vec3,
  scene: IGatherScene,
): [number, number, number, number] {
  const { ambientOcclusion, samples } = scene.indirect;
  const seed = pcg(pixel);
  const sum: [number, number, number] = [0, 0, 0];
  let occludedRays = 0;
  for (let sample = 0; sample < samples; sample += 1) {
    const sampler: ISampler = { state: pcg((seed + Math.imul(sample, 0x9e3779b9)) >>> 0) };
    if (tracePath(position, normal, sampler, scene, sum)) occludedRays += 1;
  }
  return [
    sum[0] / samples,
    sum[1] / samples,
    sum[2] / samples,
    ambientOcclusion === null
      ? 0
      : Math.min(1, occludedRays / (samples * ambientOcclusion.fullyOccludedFraction)),
  ];
}

function bakesIndirect(indirect: ILightmapIndirect): boolean {
  return indirect.bounces > 0 || indirect.ambientOcclusion !== null;
}

interface ITexelBox {
  readonly imageUv: readonly [Vec2, Vec2, Vec2];
  readonly maxX: number;
  readonly maxY: number;
  readonly minX: number;
  readonly minY: number;
}

function texelBox(triangle: ITriangle, width: number, height: number): ITexelBox {
  const imageUv = triangle.uv.map(([u, v]) => [u * width, (1 - v) * height] as Vec2) as [
    Vec2,
    Vec2,
    Vec2,
  ];
  return {
    imageUv,
    maxX: Math.min(width - 1, Math.ceil(Math.max(...imageUv.map((value) => value[0])))),
    maxY: Math.min(height - 1, Math.ceil(Math.max(...imageUv.map((value) => value[1])))),
    minX: Math.max(0, Math.floor(Math.min(...imageUv.map((value) => value[0])))),
    minY: Math.max(0, Math.floor(Math.min(...imageUv.map((value) => value[1])))),
  };
}

/** The surface point a triangle puts on texel (x, y), or null when it does not cover it. */
function texelAt(
  triangle: ITriangle,
  box: ITexelBox,
  x: number,
  y: number,
): { normal: Vec3; position: Vec3 } | null {
  if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) return null;
  const weights = barycentric([x + 0.5, y + 0.5], box.imageUv as [Vec2, Vec2, Vec2]);
  if (weights === null) return null;
  return {
    normal: normalize(interpolate(triangle.normals, weights)),
    position: interpolate(triangle.positions, weights),
  };
}

/**
 * Visits every texel centre a triangle covers, in the CPU baker's row order. `limit` caps the box
 * positions tried, so a spot check stays a bounded share of the bake.
 */
function forEachTexel(
  triangle: ITriangle,
  width: number,
  height: number,
  visit: (pixel: number, position: Vec3, normal: Vec3) => void,
  limit = Number.POSITIVE_INFINITY,
): void {
  const box = texelBox(triangle, width, height);
  let tried = 0;
  for (let y = box.minY; y <= box.maxY; y += 1) {
    for (let x = box.minX; x <= box.maxX; x += 1) {
      if (tried++ >= limit) return;
      const texel = texelAt(triangle, box, x, y);
      if (texel !== null) visit(y * width + x, texel.position, texel.normal);
    }
  }
}

function channel(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 255);
}

interface IRaster {
  occludedTexels: number;
  /** Unfiltered bounce light and occlusion, four float32 per texel, when they are on. */
  indirect?: Float32Array;
  /** The triangle whose write survived on each texel, or -1. */
  owners: Int32Array;
  pixels: Uint8Array;
  valid: Uint8Array;
}

function writeColor(pixels: Uint8Array, pixel: number, color: Vec3): void {
  const offset = pixel * 4;
  pixels[offset] = channel(color[0]);
  pixels[offset + 1] = channel(color[1]);
  pixels[offset + 2] = channel(color[2]);
  pixels[offset + 3] = 255;
}

/** Marks each texel's surviving writer: the last triangle, in order, that covers it. */
function coverTexels(
  scene: IGatherScene,
  width: number,
  height: number,
): { owners: Int32Array; valid: Uint8Array } {
  const owners = new Int32Array(width * height).fill(-1);
  const valid = new Uint8Array(width * height);
  for (const [index, triangle] of scene.triangles.entries()) {
    forEachTexel(triangle, width, height, (pixel) => {
      owners[pixel] = index;
      valid[pixel] = 1;
    });
  }
  return { owners, valid };
}

/**
 * Direct light on every write of triangles [first, last), kept only where that triangle's write
 * survives. Returns the shadowed writes. Triangles own disjoint texels, so workers can shade any
 * split of the triangles into one shared pixel buffer and write the same bytes.
 */
export function shadeTriangles(
  scene: IGatherScene,
  width: number,
  height: number,
  owners: Int32Array,
  pixels: Uint8Array,
  first: number,
  last: number,
): number {
  let occluded = 0;
  for (let index = first; index < last; index += 1) {
    forEachTexel(scene.triangles[index] as ITriangle, width, height, (pixel, position, normal) => {
      const shaded = shadeTexel(position, normal, scene.lights, scene.occlusion);
      if (owners[pixel] === index) writeColor(pixels, pixel, shaded.color);
      if (shaded.occluded) occluded += 1;
    });
  }
  return occluded;
}

/**
 * Direct light on every texel write, in triangle then row order; the last write survives and
 * `occludedTexels` counts every shadowed write. Bounce light then gathers each surviving texel's raw
 * float32 bounce light and occlusion. Exported for the spot-check spec: it is the raster a GPU
 * returns, before the shared filter.
 */
export function rasterize(scene: IGatherScene, width: number, height: number): IRaster {
  const { owners, valid } = coverTexels(scene, width, height);
  const pixels = new Uint8Array(width * height * 4);
  const occludedTexels = shadeTriangles(
    scene,
    width,
    height,
    owners,
    pixels,
    0,
    scene.triangles.length,
  );
  if (!bakesIndirect(scene.indirect)) return { occludedTexels, owners, pixels, valid };
  const indirect = new Float32Array(width * height * 4);
  gatherTexels(scene, width, height, owners, indirect, 0, width * height);
  return { indirect, occludedTexels, owners, pixels, valid };
}

export function gatherTexels(
  scene: IGatherScene,
  width: number,
  height: number,
  owners: Int32Array,
  indirect: Float32Array,
  first: number,
  last: number,
): void {
  const boxes = new Map<number, ITexelBox>();
  for (let pixel = first; pixel < last; pixel += 1) {
    const owner = owners[pixel] ?? -1;
    if (owner < 0) continue;
    const triangle = scene.triangles[owner] as ITriangle;
    let box = boxes.get(owner);
    if (box === undefined) {
      box = texelBox(triangle, width, height);
      boxes.set(owner, box);
    }
    const texel = texelAt(triangle, box, pixel % width, Math.floor(pixel / width));
    if (texel === null) continue;
    indirect.set(shadeIndirect(pixel, texel.position, texel.normal, scene), pixel * 4);
  }
}

/** Each triangle's UV chart: triangles that share a TEXCOORD_1 vertex belong to one chart. */
function chartIds(triangles: readonly ITriangle[]): Int32Array {
  const parent = Int32Array.from(triangles, (_, index) => index);
  const root = (index: number): number => {
    let node = index;
    while (parent[node] !== node) {
      const next = parent[node] as number;
      parent[node] = parent[next] as number;
      node = next;
    }
    return node;
  };
  const byVertex = new Map<string, number>();
  for (const [index, triangle] of triangles.entries()) {
    for (const [u, v] of triangle.uv) {
      const key = `${String(u)},${String(v)}`;
      const other = byVertex.get(key);
      if (other === undefined) byVertex.set(key, index);
      else parent[root(index)] = root(other);
    }
  }
  return Int32Array.from(triangles, (_, index) => root(index));
}

/** Half-width of the tent filter that smooths bounce noise inside a chart (5x5 texels). */
const INDIRECT_FILTER_RADIUS = 2;

interface IFilter {
  readonly charts: Int32Array;
  readonly faces: readonly Vec3[];
  readonly height: number;
  readonly indirect: Float32Array;
  readonly owners: Int32Array;
  readonly width: number;
}

/** A filter tap counts when its texel is written, in the same chart, and faces within 60 degrees. */
function sameSurface(
  other: number,
  chart: number | undefined,
  face: Vec3,
  charts: Int32Array,
  faces: readonly Vec3[],
): boolean {
  return other >= 0 && charts[other] === chart && dot(face, faces[other] as Vec3) >= 0.5;
}

/** Adds one finite tap, weighted, to `sum` and returns its weight (0 for a non-finite tap). */
function addTap(sum: number[], indirect: Float32Array, at: number, weight: number): number {
  const red = indirect[at] ?? 0;
  const green = indirect[at + 1] ?? 0;
  const blue = indirect[at + 2] ?? 0;
  if (!Number.isFinite(red + green + blue)) return 0;
  sum[0] = (sum[0] ?? 0) + weight * red;
  sum[1] = (sum[1] ?? 0) + weight * green;
  sum[2] = (sum[2] ?? 0) + weight * blue;
  sum[3] = (sum[3] ?? 0) + weight * (indirect[at + 3] ?? 0);
  return weight;
}

/** The tent-weighted sum of a texel's chart neighbours' raw bounce light and occlusion. */
function filterTexel(
  x: number,
  y: number,
  owner: number,
  { charts, faces, height, indirect, owners, width }: IFilter,
): { sum: number[]; weights: number } {
  const radius = INDIRECT_FILTER_RADIUS;
  const chart = charts[owner];
  const face = faces[owner] as Vec3;
  const sum = [0, 0, 0, 0];
  let weights = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const tx = x + dx;
      const ty = y + dy;
      if (tx < 0 || tx >= width || ty < 0 || ty >= height) continue;
      const tap = ty * width + tx;
      const other = owners[tap] ?? -1;
      if (!sameSurface(other, chart, face, charts, faces)) continue;
      weights += addTap(
        sum,
        indirect,
        tap * 4,
        (radius + 1 - Math.abs(dx)) * (radius + 1 - Math.abs(dy)),
      );
    }
  }
  return { sum, weights };
}

/**
 * Adds filtered bounce light to the direct bytes, applying ambient occlusion. Runs in JavaScript
 * after either backend, so both produce the same bytes from the same raw float32 buffer. The tent
 * filter only mixes texels of one UV chart whose faces point within 60 degrees, so light never
 * crosses a seam or a hard edge. Non-finite raw values are skipped.
 */
export function composeIndirect(
  scene: IGatherScene,
  width: number,
  height: number,
  raster: Pick<IRaster, "indirect" | "owners" | "pixels">,
): void {
  const { indirect, owners, pixels } = raster;
  if (indirect === undefined) return;
  const ao = scene.indirect.ambientOcclusion;
  const charts = chartIds(scene.triangles);
  const faces = scene.triangles.map((triangle) =>
    normalize(
      cross(
        subtract(triangle.positions[1], triangle.positions[0]),
        subtract(triangle.positions[2], triangle.positions[0]),
      ),
    ),
  );
  const filter = { charts, faces, height, indirect, owners, width };
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const owner = owners[pixel] ?? -1;
    if (owner < 0) continue;
    const { sum, weights } = filterTexel(pixel % width, Math.floor(pixel / width), owner, filter);
    if (weights === 0) continue;
    const occlusion = (sum[3] ?? 0) / weights;
    const directScale = 1 - (ao?.directFraction ?? 0) * occlusion;
    const indirectScale = 1 - (ao?.indirectFraction ?? 0) * occlusion;
    const channelAt = (k: number) =>
      ((pixels[pixel * 4 + k] ?? 0) / 255) * directScale +
      ((sum[k] ?? 0) / weights) * indirectScale;
    writeColor(pixels, pixel, [channelAt(0), channelAt(1), channelAt(2)]);
  }
}

type ISpotRaster = Pick<IRaster, "indirect" | "owners" | "pixels" | "valid">;

/** Share of triangles (and of written texels) the CPU re-bakes to check every GPU bake. */
export const CUDA_SPOT_CHECK_SHARE = 0.01;

/** Bounce-light paths the spot check may trace on the CPU: well under 1 s on one core. */
const SPOT_BOUNCE_PATHS = 500_000;

/** Texels the spot check may shade in each of its two passes: half of the share each. */
function spotBudget(width: number, height: number): number {
  return Math.max(2048, Math.ceil((width * height * CUDA_SPOT_CHECK_SHARE) / 2));
}

function spotIndices(count: number, minimum: number): number[] {
  const samples = Math.min(count, Math.max(minimum, Math.ceil(count * CUDA_SPOT_CHECK_SHARE)));
  return Array.from({ length: samples }, (_, index) => Math.floor((index * count) / samples));
}

/**
 * Re-bakes a deterministic sample on the CPU and compares it with a GPU raster. Sampled triangles
 * must reach every texel they cover, never be overwritten by an earlier triangle, and match the
 * CPU bytes where they won. Sampled written texels must lie inside the triangle that claims them
 * and match the CPU bytes. Returns the first difference, or null.
 */
export function cudaSpotCheck(
  scene: IGatherScene,
  width: number,
  height: number,
  raster: ISpotRaster,
): string | null {
  const { triangles } = scene;
  const at = (pixel: number) =>
    `texel ${String(pixel % width)},${String(Math.floor(pixel / width))}`;
  const paths = scene.indirect.samples * Math.max(1, scene.indirect.bounces);
  const bounceChecks = Math.max(16, Math.floor(SPOT_BOUNCE_PATHS / paths));
  const bounceStride = Math.max(1, Math.ceil((2 * spotBudget(width, height)) / bounceChecks));
  let compared = 0;
  const compare = (pixel: number, position: Vec3, normal: Vec3): string | null => {
    const shaded = shadeTexel(position, normal, scene.lights, scene.occlusion);
    // Through a byte array, as the raster stores it: NaN light becomes 0 on both sides.
    const expected = [...new Uint8Array([...shaded.color.map(channel), 255])];
    const actual = [...raster.pixels.subarray(pixel * 4, pixel * 4 + 4)];
    if (!expected.every((value, index) => value === actual[index]))
      return `${at(pixel)} is [${actual.join(",")}] on the GPU and [${expected.join(",")}] on the CPU`;
    if (!bakesIndirect(scene.indirect) || compared++ % bounceStride !== 0) return null;
    // Bounce light as float32, compared raw before the shared filter, on an even sample of the
    // texels so the check costs at most SPOT_BOUNCE_PATHS paths whatever the settings.
    const cpu = [...new Float32Array(shadeIndirect(pixel, position, normal, scene))];
    const gpu = [...(raster.indirect?.subarray(pixel * 4, pixel * 4 + 4) ?? [])];
    return cpu.every((value, index) => Object.is(value, gpu[index]))
      ? null
      : `${at(pixel)} bounce light is [${gpu.join(",")}] on the GPU and [${cpu.join(",")}] on the CPU`;
  };
  const spot = { at, compare, height, raster, triangles, width };
  return spotTriangles(spot) ?? spotTexels(spot);
}

interface ISpot {
  at(pixel: number): string;
  compare(pixel: number, position: Vec3, normal: Vec3): string | null;
  height: number;
  raster: ISpotRaster;
  triangles: readonly ITriangle[];
  width: number;
}

/** Sampled triangles: every texel they cover is written, by them or by a later triangle. */
function spotTriangles({ at, compare, height, raster, triangles, width }: ISpot): string | null {
  const sampled = spotIndices(triangles.length, 16);
  const limit = Math.ceil(spotBudget(width, height) / Math.max(1, sampled.length));
  for (const index of sampled) {
    let difference: string | null = null;
    const visit = (pixel: number, position: Vec3, normal: Vec3) => {
      const owner = raster.owners[pixel] ?? -1;
      if (difference !== null || owner > index) return;
      if (raster.valid[pixel] !== 1) {
        difference = `${at(pixel)} of triangle ${String(index)} is empty on the GPU`;
      } else if (owner < index) {
        difference = `${at(pixel)} kept triangle ${String(owner)}, but triangle ${String(index)} writes it later`;
      } else difference = compare(pixel, position, normal);
    };
    forEachTexel(triangles[index] as ITriangle, width, height, visit, limit);
    if (difference !== null) return difference;
  }
  return null;
}

/** Sampled atlas texels: each written one lies inside the triangle that claims it and matches the CPU. */
function spotTexels({ at, compare, height, raster, triangles, width }: ISpot): string | null {
  const texels = width * height;
  const stride = Math.max(1, Math.floor(texels / spotBudget(width, height)));
  for (let pixel = 0; pixel < texels; pixel += stride) {
    if (raster.valid[pixel] !== 1) continue;
    const owner = raster.owners[pixel] ?? -1;
    const triangle = triangles[owner];
    if (triangle === undefined) {
      return `${at(pixel)} is written on the GPU by no triangle (${String(owner)})`;
    }
    const texel = texelAt(
      triangle,
      texelBox(triangle, width, height),
      pixel % width,
      Math.floor(pixel / width),
    );
    if (texel === null) return `${at(pixel)} lies outside triangle ${String(owner)} that claims it`;
    const difference = compare(pixel, texel.position, texel.normal);
    if (difference !== null) return difference;
  }
  return null;
}

function dilate(
  pixels: Uint8Array,
  valid: Uint8Array,
  width: number,
  height: number,
  steps: number,
): number {
  let filled = 0;
  for (let step = 0; step < steps; step += 1) {
    const sourcePixels = pixels.slice();
    const sourceValid = valid.slice();
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const pixel = y * width + x;
        if (sourceValid[pixel] === 1) continue;
        let source = -1;
        for (let yOffset = -1; yOffset <= 1 && source < 0; yOffset += 1) {
          for (let xOffset = -1; xOffset <= 1; xOffset += 1) {
            const neighborX = x + xOffset;
            const neighborY = y + yOffset;
            if (neighborX < 0 || neighborX >= width || neighborY < 0 || neighborY >= height)
              continue;
            const candidate = neighborY * width + neighborX;
            if (sourceValid[candidate] === 1) {
              source = candidate;
              break;
            }
          }
        }
        if (source < 0) continue;
        pixels.set(sourcePixels.subarray(source * 4, source * 4 + 4), pixel * 4);
        valid[pixel] = 1;
        filled += 1;
      }
    }
  }
  return filled;
}

/** World-space triangles and punctual lights the bake reads; shared by both backends. */
export function lightmapSceneInputs(
  document: Document,
  albedoOf: AlbedoOf = factorAlbedo,
): {
  readonly lights: IPunctualLight[];
  readonly triangles: ITriangle[];
} {
  const nodes = reachableNodes(document);
  return { lights: sceneLights(nodes), triangles: sceneTriangles(document, nodes, albedoOf) };
}

function autoSkipReason(
  width: number,
  height: number,
  triangles: number,
  indirect: ILightmapIndirect,
): string | null {
  // Bounce light costs hundreds of rays per texel, so the GPU wins far below the direct threshold.
  const minimum = bakesIndirect(indirect) ? AUTO_CUDA_MIN_INDIRECT_TEXELS : AUTO_CUDA_MIN_TEXELS;
  if (width * height < minimum) {
    return `the ${String(width)}x${String(height)} atlas is below the ${String(minimum)}-texel CUDA threshold`;
  }
  if (triangles === 0) return "the scene has no lightmapped triangle";
  // The runner resolves POSIX `nvcc` and spawns a POSIX binary; other platforms bake on the CPU.
  if (process.platform !== "linux")
    return `CUDA baking supports Linux only, not ${process.platform}`;
  // Without the driver's device node there is nothing to run on: skip the nvcc compile too.
  if (!existsSync("/dev/nvidiactl")) return "no NVIDIA driver device (/dev/nvidiactl) is present";
  return null;
}

/** Below this many rays the CPU bake stays on the calling thread: about 1 s on one core. */
const CPU_WORKER_MIN_RAYS = 2_000_000;

/** Triangle copies all CPU bake workers may hold together (about 4 GB). */
const CPU_WORKER_TRIANGLE_BUDGET = 4_000_000;

/**
 * The CPU bake, on every core when it is big enough. Coverage runs on the calling thread; workers
 * then shade triangle chunks (direct light) and texel chunks (bounce light). A texel's result
 * depends only on its triangle and its own seed, so any split and any thread count give the same
 * bytes as rasterize().
 */
async function rasterizeOnCpu(
  scene: IGatherScene,
  width: number,
  height: number,
  threads: number | undefined,
): Promise<IRaster> {
  if (threads !== undefined && !(Number.isSafeInteger(threads) && threads >= 1)) {
    throw new Error("TN_ASSETS_LIGHTMAP_CONFIG_INVALID: cpuThreads must be a positive integer.");
  }
  const texels = width * height;
  const gathers = bakesIndirect(scene.indirect);
  const lights = Math.max(1, scene.lights.length);
  const rays =
    texels * lights +
    (gathers
      ? texels * scene.indirect.samples * Math.max(1, scene.indirect.bounces) * (1 + lights)
      : 0);
  // Each worker holds its own copy of the triangles and a BVH, about 1 KB per triangle.
  // ponytail: copies per worker; share one Float64Array if million-triangle bakes need every core.
  const count =
    threads ??
    Math.max(
      1,
      Math.min(
        availableParallelism(),
        Math.ceil(rays / CPU_WORKER_MIN_RAYS),
        Math.floor(CPU_WORKER_TRIANGLE_BUDGET / Math.max(1, scene.triangles.length)),
      ),
    );
  if (count === 1) return rasterize(scene, width, height);
  const { owners, valid } = coverTexels(scene, width, height);
  const sharedOwners = new SharedArrayBuffer(texels * 4);
  new Int32Array(sharedOwners).set(owners);
  const pixels = new SharedArrayBuffer(texels * 4);
  const output = gathers ? new SharedArrayBuffer(texels * 16) : null;
  // [next triangle chunk, next texel chunk, shadowed writes]
  const counters = new SharedArrayBuffer(12);
  const job = {
    counters,
    height,
    indirect: scene.indirect,
    lights: scene.lights,
    output,
    owners: sharedOwners,
    pixels,
    texelChunk: Math.max(64, Math.ceil(texels / (count * 32))),
    triangleChunk: Math.max(1, Math.ceil(scene.triangles.length / (count * 32))),
    triangles: scene.triangles,
    width,
  };
  await runCpuWorkers(count, job);
  return {
    ...(output === null ? {} : { indirect: new Float32Array(output) }),
    occludedTexels: Atomics.load(new Int32Array(counters), 2),
    owners,
    // A plain copy: downstream encoders may refuse shared memory.
    pixels: new Uint8Array(pixels).slice(),
    valid,
  };
}

/** Runs the CPU bake workers to completion; one failure stops them all and rethrows. */
async function runCpuWorkers(count: number, job: object): Promise<void> {
  // In src (tests, tsx) the worker enters through a plain-JS bridge; the build ships its own file.
  const url = new URL(
    import.meta.url.endsWith(".js")
      ? "./lightmap-gather-worker.js"
      : "./lightmap-gather-worker-bridge.mjs",
    import.meta.url,
  );
  const workers: Worker[] = [];
  try {
    await Promise.all(
      Array.from({ length: count }, () => {
        const worker = new Worker(url, { workerData: job });
        workers.push(worker);
        return new Promise<void>((resolve, reject) => {
          worker.once("message", () => resolve());
          worker.once("error", reject);
          worker.once("exit", (code) => {
            if (code === 0) resolve();
            else
              reject(
                new Error(
                  `TN_ASSETS_LIGHTMAP_CPU_WORKER: a lightmap bake worker exited with ${String(code)}.`,
                ),
              );
          });
        });
      }),
    );
  } catch (error) {
    // One failed worker stops the rest, so none keeps the process alive or the CPU busy.
    await Promise.all(workers.map((worker) => worker.terminate()));
    throw error;
  }
}

/** Limits the kernel also enforces; past them a bake would run for hours. */
export const MAX_LIGHTMAP_BOUNCES = 8;
export const MAX_LIGHTMAP_SAMPLES = 4096;

/** Throws `TN_ASSETS_LIGHTMAP_CONFIG_INVALID` naming the first setting out of range. */
export function validateLightmapIndirect(indirect: ILightmapIndirect): ILightmapIndirect {
  const fail = (detail: string): never => {
    throw new Error(`TN_ASSETS_LIGHTMAP_CONFIG_INVALID: ${detail}.`);
  };
  const { ambientOcclusion: ao, bounces, samples } = indirect;
  if (!Number.isInteger(bounces) || bounces < 0 || bounces > MAX_LIGHTMAP_BOUNCES)
    fail(`bounces must be an integer from 0 to ${String(MAX_LIGHTMAP_BOUNCES)}`);
  if (!Number.isInteger(samples) || samples < 1 || samples > MAX_LIGHTMAP_SAMPLES)
    fail(`samples must be an integer from 1 to ${String(MAX_LIGHTMAP_SAMPLES)}`);
  if (ao !== null) validateOcclusion(ao, fail);
  return indirect;
}

function validateOcclusion(ao: IAmbientOcclusion, fail: (detail: string) => never): void {
  for (const [key, value] of Object.entries(ao)) {
    if (!Object.hasOwn(DEFAULT_AMBIENT_OCCLUSION, key))
      fail(`ambientOcclusion.${key} is not recognised`);
    if (typeof value !== "number") fail(`ambientOcclusion.${key} must be a number`);
  }
  if (!(ao.maxDistance > 0 && Number.isFinite(ao.maxDistance)))
    fail("ambientOcclusion.maxDistance must be a positive finite number of metres");
  for (const key of ["directFraction", "indirectFraction"] as const) {
    if (!(ao[key] >= 0 && ao[key] <= 1)) fail(`ambientOcclusion.${key} must be from 0 to 1`);
  }
  if (!(ao.fullyOccludedFraction > 0 && ao.fullyOccludedFraction <= 1))
    fail("ambientOcclusion.fullyOccludedFraction must be above 0 and at most 1");
}

/** Bakes on the GPU and throws `TN_ASSETS_LIGHTMAP_CUDA_MISMATCH` when the CPU spot check disagrees. */
async function checkedCudaRaster(
  scene: IGatherScene,
  width: number,
  height: number,
  options: ILightmapBakeOptions,
): Promise<IRaster & { device: string }> {
  const rasterStartedAt = performance.now();
  const { rasterizeCuda } = await import("./lightmap-bake-cuda.js");
  const cuda = await rasterizeCuda(
    scene.triangles,
    scene.lights,
    width,
    height,
    options.cuda,
    scene.indirect,
  );
  publishLightmapSpan("cuda.raster", rasterStartedAt, { deviceBytes: cuda.deviceBytes });
  const spotStartedAt = performance.now();
  const difference = cudaSpotCheck(scene, width, height, cuda);
  publishLightmapSpan("spotCheck", spotStartedAt);
  if (difference !== null) {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_CUDA_MISMATCH: the CPU spot check disagrees with the GPU bake: ${difference}.`,
    );
  }
  return cuda;
}

/** Test seams for the CUDA path: toolkit environment, nvcc fallback roots and a deadline. */
export interface ILightmapBakeOptions {
  readonly cuda?: import("./lightmap-bake-cuda.js").ICudaRunOptions;
  /** Worker threads for the CPU bounce-light pass; default one per core for large bakes. */
  readonly cpuThreads?: number;
  /** Bounce light and occlusion; default direct light only. */
  readonly indirect?: ILightmapIndirect;
}

export async function bakeStaticLightmap(
  document: Document,
  width: number,
  height: number,
  padding: number,
  backend: LightmapBackend = "auto",
  options: ILightmapBakeOptions = {},
): Promise<ILightmapBakeResult> {
  const sceneStartedAt = performance.now();
  const indirect = validateLightmapIndirect(options.indirect ?? DIRECT_LIGHT_ONLY);
  const { lights, triangles } = lightmapSceneInputs(
    document,
    bakesIndirect(indirect) ? await lightmapMaterialAlbedo(document) : factorAlbedo,
  );
  publishLightmapSpan("scene", sceneStartedAt, {
    lights: lights.length,
    triangles: triangles.length,
  });
  if (lights.length === 0) {
    throw new Error(
      "TN_ASSETS_LIGHTMAP_LIGHTS_MISSING: the static scene contains no punctual light.",
    );
  }
  let fallbackReason =
    backend === "auto"
      ? (autoSkipReason(width, height, triangles.length, indirect) ?? undefined)
      : undefined;
  const indexStartedAt = performance.now();
  const occlusion = await lightmapOcclusionIndex(triangles);
  publishLightmapSpan("occlusionIndex", indexStartedAt, { triangles: triangles.length });
  const scene: IGatherScene = { indirect, lights, occlusion, triangles };
  let raster: IRaster & { device?: string };
  try {
    let cuda: (IRaster & { device: string }) | undefined;
    if (backend !== "cpu" && fallbackReason === undefined) {
      try {
        cuda = await checkedCudaRaster(scene, width, height, {
          cuda: {
            timeoutMs: cudaDeadline(
              backend === "auto" ? AUTO_CUDA_TIMEOUT_MS : CUDA_BAKE_TIMEOUT_MS,
              width,
              height,
              indirect,
            ),
            ...options.cuda,
          },
        });
      } catch (error: unknown) {
        // An explicit request fails closed; `auto` keeps the CPU answer and says why.
        if (backend === "cuda") throw error;
        fallbackReason = error instanceof Error ? error.message : String(error);
      }
    }
    if (cuda === undefined) {
      const cpuStartedAt = performance.now();
      raster = await rasterizeOnCpu(scene, width, height, options.cpuThreads);
      publishLightmapSpan("cpuShade", cpuStartedAt);
    } else {
      raster = cuda;
    }
  } finally {
    occlusion.dispose();
  }
  const composeStartedAt = performance.now();
  composeIndirect(scene, width, height, raster);
  publishLightmapSpan("compose", composeStartedAt);
  const device = raster.device;
  const validTexels = raster.valid.reduce((sum, value) => sum + (value === 1 ? 1 : 0), 0);
  const dilateStartedAt = performance.now();
  const dilatedTexels = dilate(raster.pixels, raster.valid, width, height, padding);
  publishLightmapSpan("dilate", dilateStartedAt);
  return {
    backend: device === undefined ? "cpu" : "cuda",
    ...(device === undefined ? {} : { device }),
    ...(fallbackReason === undefined ? {} : { fallbackReason }),
    dilatedTexels,
    height,
    materialTargets: [...new Set(triangles.map((triangle) => triangle.material))].sort(),
    occludedTexels: raster.occludedTexels,
    pixels: raster.pixels,
    validTexels,
    width,
  };
}
