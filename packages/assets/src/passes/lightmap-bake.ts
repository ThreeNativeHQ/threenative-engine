import { existsSync } from "node:fs";
import type { Document, Node, Primitive } from "@gltf-transform/core";
import type { Light } from "@gltf-transform/extensions";
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from "three";

type Vec2 = readonly [number, number];
type Vec3 = readonly [number, number, number];

export interface ITriangle {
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

/** `auto` gives up on a stalled or shared GPU after this, because the CPU can still bake. */
const AUTO_CUDA_TIMEOUT_MS = 2 * 60_000;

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
    material: primitive.getMaterial()?.getName() ?? "",
    normals,
    positions,
    uv: [uv0, uv1, uv2],
  };
}

function sceneTriangles(document: Document, nodes: readonly Node[]): ITriangle[] {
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
      const indices = primitive.getIndices()?.getArray();
      if (indices == null) {
        throw new Error("TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED: bake input is not indexed.");
      }
      for (let offset = 0; offset < indices.length; offset += 3) {
        const first = indices[offset];
        const second = indices[offset + 1];
        const third = indices[offset + 2];
        if (first === undefined || second === undefined || third === undefined) continue;
        triangles.push(triangleFrom(primitive, node.getWorldMatrix(), [first, second, third]));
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

export interface IOcclusionIndex {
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
  const ray = new Ray();
  return {
    dispose(): void {
      geometry.dispose();
    },
    hits(origin: Vec3, direction: Vec3, maximum: number): boolean {
      ray.origin.copy(new Vector3(...origin));
      ray.direction.copy(new Vector3(...direction));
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
  pixels: Uint8Array;
  valid: Uint8Array;
}

function rasterize(
  triangles: readonly ITriangle[],
  lights: readonly IPunctualLight[],
  occlusion: IOcclusionIndex,
  width: number,
  height: number,
): IRaster {
  const pixels = new Uint8Array(width * height * 4);
  const valid = new Uint8Array(width * height);
  let occludedTexels = 0;
  for (const triangle of triangles) {
    forEachTexel(triangle, width, height, (pixel, position, normal) => {
      const shaded = shadeTexel(position, normal, lights, occlusion);
      const offset = pixel * 4;
      pixels[offset] = channel(shaded.color[0]);
      pixels[offset + 1] = channel(shaded.color[1]);
      pixels[offset + 2] = channel(shaded.color[2]);
      pixels[offset + 3] = 255;
      valid[pixel] = 1;
      if (shaded.occluded) occludedTexels += 1;
    });
  }
  return { occludedTexels, pixels, valid };
}

type ISpotRaster = Pick<IRaster, "pixels" | "valid"> & { readonly owners: Int32Array };

/** Share of triangles (and of written texels) the CPU re-bakes to check every GPU bake. */
export const CUDA_SPOT_CHECK_SHARE = 0.01;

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
  triangles: readonly ITriangle[],
  lights: readonly IPunctualLight[],
  occlusion: IOcclusionIndex,
  width: number,
  height: number,
  raster: ISpotRaster,
): string | null {
  const at = (pixel: number) =>
    `texel ${String(pixel % width)},${String(Math.floor(pixel / width))}`;
  const compare = (pixel: number, position: Vec3, normal: Vec3): string | null => {
    const shaded = shadeTexel(position, normal, lights, occlusion);
    // Through a byte array, as the raster stores it: NaN light becomes 0 on both sides.
    const expected = [...new Uint8Array([...shaded.color.map(channel), 255])];
    const actual = [...raster.pixels.subarray(pixel * 4, pixel * 4 + 4)];
    return expected.every((value, index) => value === actual[index])
      ? null
      : `${at(pixel)} is [${actual.join(",")}] on the GPU and [${expected.join(",")}] on the CPU`;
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
export function lightmapSceneInputs(document: Document): {
  readonly lights: IPunctualLight[];
  readonly triangles: ITriangle[];
} {
  const nodes = reachableNodes(document);
  return { lights: sceneLights(nodes), triangles: sceneTriangles(document, nodes) };
}

function autoSkipReason(width: number, height: number, triangles: number): string | null {
  if (width * height < AUTO_CUDA_MIN_TEXELS) {
    return `the ${String(width)}x${String(height)} atlas is below the ${String(AUTO_CUDA_MIN_TEXELS)}-texel CUDA threshold`;
  }
  if (triangles === 0) return "the scene has no lightmapped triangle";
  // The runner resolves POSIX `nvcc` and spawns a POSIX binary; other platforms bake on the CPU.
  if (process.platform !== "linux")
    return `CUDA baking supports Linux only, not ${process.platform}`;
  // Without the driver's device node there is nothing to run on: skip the nvcc compile too.
  if (!existsSync("/dev/nvidiactl")) return "no NVIDIA driver device (/dev/nvidiactl) is present";
  return null;
}

/** Bakes on the GPU and throws `TN_ASSETS_LIGHTMAP_CUDA_MISMATCH` when the CPU spot check disagrees. */
async function checkedCudaRaster(
  triangles: readonly ITriangle[],
  lights: readonly IPunctualLight[],
  occlusion: IOcclusionIndex,
  width: number,
  height: number,
  options: ILightmapBakeOptions,
): Promise<IRaster & { device: string }> {
  const { rasterizeCuda } = await import("./lightmap-bake-cuda.js");
  const cuda = await rasterizeCuda(triangles, lights, width, height, options.cuda);
  const difference = cudaSpotCheck(triangles, lights, occlusion, width, height, cuda);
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
}

export async function bakeStaticLightmap(
  document: Document,
  width: number,
  height: number,
  padding: number,
  backend: LightmapBackend = "auto",
  options: ILightmapBakeOptions = {},
): Promise<ILightmapBakeResult> {
  const { lights, triangles } = lightmapSceneInputs(document);
  if (lights.length === 0) {
    throw new Error(
      "TN_ASSETS_LIGHTMAP_LIGHTS_MISSING: the static scene contains no punctual light.",
    );
  }
  let fallbackReason =
    backend === "auto" ? (autoSkipReason(width, height, triangles.length) ?? undefined) : undefined;
  const occlusion = await lightmapOcclusionIndex(triangles);
  let raster: IRaster & { device?: string };
  try {
    const cuda =
      backend === "cpu" || fallbackReason !== undefined
        ? undefined
        : await checkedCudaRaster(triangles, lights, occlusion, width, height, {
            cuda: {
              ...(backend === "auto" ? { timeoutMs: AUTO_CUDA_TIMEOUT_MS } : {}),
              ...options.cuda,
            },
          }).catch((error: unknown) => {
            // An explicit request fails closed; `auto` keeps the CPU answer and says why.
            if (backend === "cuda") throw error;
            fallbackReason = error instanceof Error ? error.message : String(error);
            return undefined;
          });
    raster = cuda ?? rasterize(triangles, lights, occlusion, width, height);
  } finally {
    occlusion.dispose();
  }
  const device = raster.device;
  const validTexels = raster.valid.reduce((sum, value) => sum + (value === 1 ? 1 : 0), 0);
  const dilatedTexels = dilate(raster.pixels, raster.valid, width, height, padding);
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
