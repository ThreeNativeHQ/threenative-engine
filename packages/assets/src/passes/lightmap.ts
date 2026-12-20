/// <reference path="../xatlasjs.d.ts" />
import { existsSync } from "node:fs";

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { type Accessor, type Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import type { Api } from "xatlasjs/dist/node/api.mjs";
import type { IAssetPass, IAssetPassOutput } from "../compile.js";
import { cookThreadBudget } from "../worker-pool.js";
import {
  DEFAULT_AMBIENT_OCCLUSION,
  type IAmbientOcclusion,
  type ILightmapIndirect,
  type LightmapBackend,
  bakeStaticLightmap,
  publishLightmapSpan,
  validateLightmapIndirect,
} from "./lightmap-bake.js";
import { encodeLinearRgbaKtx2 } from "./texture.js";

/**
 * Atlas integration follows the mesh → xatlas → remapped-attribute split documented by
 * xatlas-three 0.2.1 (MIT, copyright 2022 Palash Bansal). This implementation uses xatlasjs's
 * local Node/WASM API directly; it performs no CDN fetch and owns no runtime dependency.
 */

export interface ILightmapPassOptions {
  /**
   * Contact darkening from nearby geometry, as Unreal Lightmass applies it; off by default, as in
   * Lightmass. `true` takes the Lightmass defaults (2 m reach, half on direct light, all on bounce
   * light); an object overrides any of them.
   */
  readonly ambientOcclusion?: boolean | Partial<IAmbientOcclusion>;
  readonly atlasSize: number;
  /**
   * Where texels are shaded; every choice writes the same portable `.ktx2`. `"auto"` (default)
   * bakes on an NVIDIA GPU when the build machine has `nvcc` and a driver and the atlas has at least
   * 512x512 texels, checks a 1% CPU re-bake, and otherwise bakes on the CPU and reports why.
   * `"cpu"` is the reference. `"cuda"` demands the GPU and throws `TN_ASSETS_LIGHTMAP_CUDA_*`
   * instead of falling back.
   */
  readonly backend?: LightmapBackend;
  /**
   * Light bounces after the first hit (Unreal Lightmass `NumIndirectLightingBounces`, default 3).
   * `0` bakes direct light only, the pre-GI output byte for byte.
   */
  readonly bounces?: number;
  readonly padding: number;
  /** Bounce paths per texel (default 64); a tent filter inside each UV chart smooths the rest. */
  readonly samples?: number;
}

/** Lightmass's default bounce count (UE 5.8.3: WorldSettings.h:212). */
export const DEFAULT_LIGHTMAP_BOUNCES = 3;
/** Paths per texel: with the chart filter, 64 is free of visible grain on the room fixture. */
export const DEFAULT_LIGHTMAP_SAMPLES = 64;

/** Resolves the pass's bounce and occlusion options; throws TN_ASSETS_LIGHTMAP_CONFIG_INVALID. */
export function lightmapIndirect(options: ILightmapPassOptions): ILightmapIndirect {
  const ao = options.ambientOcclusion === undefined ? false : options.ambientOcclusion;
  if (typeof ao !== "boolean" && (ao === null || typeof ao !== "object")) {
    throw new Error(
      "TN_ASSETS_LIGHTMAP_CONFIG_INVALID: ambientOcclusion must be true, false or an object.",
    );
  }
  return validateLightmapIndirect({
    ambientOcclusion:
      ao === false ? null : { ...DEFAULT_AMBIENT_OCCLUSION, ...(ao === true ? {} : ao) },
    bounces: options.bounces === undefined ? DEFAULT_LIGHTMAP_BOUNCES : options.bounces,
    samples: options.samples === undefined ? DEFAULT_LIGHTMAP_SAMPLES : options.samples,
  });
}

interface IPrimitiveRow {
  readonly key: string;
  readonly primitive: ReturnType<ReturnType<Document["getRoot"]>["listMeshes"]>[number] extends {
    listPrimitives(): infer T;
  }
    ? T extends readonly (infer P)[]
      ? P
      : never
    : never;
}

type AccessorArray = Exclude<ReturnType<Accessor["getArray"]>, null>;

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`TN_ASSETS_LIGHTMAP_CONFIG_INVALID: ${label} must be a positive integer.`);
  }
  return value;
}

function remapArray(
  source: AccessorArray,
  itemSize: number,
  oldIndexes: Uint16Array,
): AccessorArray {
  const Constructor = source.constructor as { new (length: number): AccessorArray };
  const target = new Constructor(oldIndexes.length * itemSize);
  for (let targetIndex = 0; targetIndex < oldIndexes.length; targetIndex += 1) {
    const sourceIndex = oldIndexes[targetIndex] ?? 0;
    for (let component = 0; component < itemSize; component += 1) {
      target[targetIndex * itemSize + component] = source[sourceIndex * itemSize + component] ?? 0;
    }
  }
  return target;
}

function replaceAccessor(
  document: Document,
  buffer: ReturnType<Document["createBuffer"]>,
  source: Accessor,
  array: AccessorArray,
): Accessor {
  return document
    .createAccessor(source.getName())
    .setType(source.getType())
    .setNormalized(source.getNormalized())
    .setArray(array)
    .setBuffer(buffer);
}

async function readDocument(input: Buffer, logicalPath: string): Promise<Document> {
  try {
    return await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(input);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `TN_ASSETS_LIGHTMAP_UNREADABLE: could not parse '${logicalPath}' as a self-contained GLB: ${detail}`,
    );
  }
}

let atlasApiPromise: Promise<InstanceType<ReturnType<typeof Api>>> | undefined;

/**
 * The xatlas module, made once per thread: its unwrap threads are workers started with it, so a
 * module per pass would leave them running. PRD-983 rebuilt xatlasjs 0.2.0 with threads
 * (`scripts/build-xatlas.sh`). The atlas is byte-identical on every thread count. The glue is
 * loaded from its file, not bundled, because each of its threads loads that file.
 */
async function createAtlasApi(): Promise<InstanceType<ReturnType<typeof Api>>> {
  atlasApiPromise ??= (async () => {
    const { Api } = await import("xatlasjs/dist/node/api.mjs");
    const glue = fileURLToPath(
      new URL(
        import.meta.url.endsWith(".js") ? "./xatlas.cjs" : "../../vendor/xatlas/xatlas.cjs",
        import.meta.url,
      ),
    );
    const createXAtlasModule = createRequire(import.meta.url)(glue) as (
      options?: Record<string, unknown>,
    ) => Promise<unknown>;
    const wasm = glue.replace(/xatlas\.cjs$/u, "xatlas.wasm");
    // Without its Wasm the module never finishes loading, so a missing file fails here instead.
    if (!existsSync(wasm))
      throw new Error(`TN_ASSETS_LIGHTMAP_XATLAS_MISSING: the unwrap module ${wasm} is missing.`);
    const threads = cookThreadBudget();
    const XAtlas = Api((options) => createXAtlasModule({ ...options, xatlasThreads: threads }));
    let loaded = (): void => {};
    const ready = new Promise<void>((resolve) => {
      loaded = resolve;
    });
    const api = new XAtlas(loaded, () => wasm);
    await ready;
    return api;
  })();
  return atlasApiPromise;
}

function primitivesOf(document: Document): IPrimitiveRow[] {
  const rows: IPrimitiveRow[] = [];
  for (const [meshIndex, mesh] of document.getRoot().listMeshes().entries()) {
    for (const [primitiveIndex, primitive] of mesh.listPrimitives().entries()) {
      rows.push({ key: `${String(meshIndex)}:${String(primitiveIndex)}`, primitive });
    }
  }
  return rows;
}

type AtlasApi = Awaited<ReturnType<typeof createAtlasApi>>;

/**
 * api.mjs reads and writes the module's exported heap views directly. When an unwrap thread grows
 * the shared memory, this thread's views keep the old length, and a read past it returns an empty
 * array: a 33k-vertex mesh came back with no indices (PRD-983 review). Rebuild the views before
 * api.mjs touches the heap.
 */
function refreshHeapViews(api: AtlasApi): void {
  const module = api.xatlas;
  const buffer = module.wasmMemory.buffer;
  if (module.HEAPU32.buffer.byteLength === buffer.byteLength) return;
  module.HEAPF32 = new Float32Array(buffer);
  module.HEAPU16 = new Uint16Array(buffer);
  module.HEAPU32 = new Uint32Array(buffer);
}
type AtlasResult = ReturnType<AtlasApi["generateAtlas"]>;

function chartCount(atlas: AtlasResult): number {
  let charts = 0;
  for (const mesh of atlas.meshes) {
    const parent = new Map<number, number>();
    const rootOf = (value: number): number => {
      const parentValue = parent.get(value) ?? value;
      if (parentValue === value) return value;
      const root = rootOf(parentValue);
      parent.set(value, root);
      return root;
    };
    const join = (left: number, right: number): void => {
      const leftRoot = rootOf(left);
      const rightRoot = rootOf(right);
      parent.set(leftRoot, rightRoot);
    };
    for (let offset = 0; offset < mesh.index.length; offset += 3) {
      const first = mesh.index[offset];
      const second = mesh.index[offset + 1];
      const third = mesh.index[offset + 2];
      if (first === undefined || second === undefined || third === undefined) continue;
      parent.set(first, parent.get(first) ?? first);
      parent.set(second, parent.get(second) ?? second);
      parent.set(third, parent.get(third) ?? third);
      join(first, second);
      join(second, third);
    }
    charts += new Set([...parent.keys()].map(rootOf)).size;
  }
  return charts;
}

function assertStatic(document: Document, logicalPath: string): void {
  const hasMorphTargets = document
    .getRoot()
    .listMeshes()
    .some((mesh) => mesh.listPrimitives().some((primitive) => primitive.listTargets().length > 0));
  if (
    document.getRoot().listAnimations().length > 0 ||
    document.getRoot().listSkins().length > 0 ||
    hasMorphTargets
  ) {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_UNSUPPORTED_ANIMATION: '${logicalPath}' contains animated, skinned, or morphed content.`,
    );
  }
}

function addPrimitive(api: AtlasApi, row: IPrimitiveRow, logicalPath: string): void {
  const positions = row.primitive.getAttribute("POSITION")?.getArray();
  if (!(positions instanceof Float32Array)) {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED: '${logicalPath}' needs Float32 positions.`,
    );
  }
  const sourceIndices = row.primitive.getIndices()?.getArray();
  const vertexCount = positions.length / 3;
  if (vertexCount > 65_535) {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED: '${logicalPath}' exceeds xatlasjs's 65,535-vertex Uint16 limit.`,
    );
  }
  const indices =
    sourceIndices == null
      ? Uint16Array.from({ length: vertexCount }, (_, index) => index)
      : sourceIndices instanceof Uint16Array
        ? sourceIndices
        : Uint16Array.from(sourceIndices);
  const normals = row.primitive.getAttribute("NORMAL")?.getArray();
  const uv0 = row.primitive.getAttribute("TEXCOORD_0")?.getArray();
  api.addMesh(
    indices,
    positions,
    normals instanceof Float32Array ? normals : null,
    uv0 instanceof Float32Array ? uv0 : null,
    row.key,
    normals instanceof Float32Array,
    false,
  );
}

function remapAttributes(
  document: Document,
  buffer: ReturnType<Document["createBuffer"]>,
  row: IPrimitiveRow,
  result: AtlasResult["meshes"][number],
): void {
  for (const semantic of row.primitive.listSemantics()) {
    const source = row.primitive.getAttribute(semantic);
    const sourceArray = source?.getArray();
    if (source === null || sourceArray === null) continue;
    const remapped =
      semantic === "POSITION"
        ? result.vertex.vertices
        : remapArray(sourceArray, source.getElementSize(), result.oldIndexes);
    row.primitive.setAttribute(semantic, replaceAccessor(document, buffer, source, remapped));
  }
}

function writeAtlas(document: Document, rows: IPrimitiveRow[], atlas: AtlasResult): void {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer("lightmap");
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  for (const result of atlas.meshes) {
    const row = rowsByKey.get(result.mesh);
    if (row === undefined) {
      throw new Error(`TN_ASSETS_LIGHTMAP_ATLAS_INVALID: missing primitive '${result.mesh}'.`);
    }
    // An unwrap keeps every triangle. A short index list is a corrupt result, never a cook.
    const indexCount =
      row.primitive.getIndices()?.getCount() ?? row.primitive.getAttribute("POSITION")?.getCount();
    if (result.index.length !== indexCount) {
      throw new Error(
        `TN_ASSETS_LIGHTMAP_ATLAS_INVALID: the unwrap of '${result.mesh}' returned ${String(result.index.length)} indices for ${String(indexCount)}.`,
      );
    }
    // xatlasjs returns 16-bit indices, so an unwrap whose seams push a primitive past 65,536
    // vertices wraps them into garbage geometry. Reject it before the bake runs on it.
    if (result.vertex.coords1.length / 2 > 65_536) {
      throw new Error(
        `TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED: the unwrap of '${result.mesh}' needs ${String(result.vertex.coords1.length / 2)} vertices, past xatlasjs's 65,536-vertex Uint16 limit. Split the primitive.`,
      );
    }
    remapAttributes(document, buffer, row, result);
    row.primitive.setAttribute(
      "TEXCOORD_1",
      document
        .createAccessor("lightmap-uv")
        .setType("VEC2")
        .setArray(result.vertex.coords1)
        .setBuffer(buffer),
    );
    row.primitive.setIndices(
      document
        .createAccessor("lightmap-indices")
        .setType("SCALAR")
        .setArray(result.index)
        .setBuffer(buffer),
    );
  }
}

async function bakeUv2(
  document: Document,
  rows: IPrimitiveRow[],
  atlasSize: number,
  padding: number,
  logicalPath: string,
  astc: boolean,
  backend: LightmapBackend,
  indirect: ILightmapIndirect,
): Promise<IAssetPassOutput> {
  const startedAt = performance.now();
  const api = await createAtlasApi();
  // No await between create and destroy: one module serves every pass on this thread, and the
  // atlas result is a copy, so it outlives the module's atlas.
  api.createAtlas();
  let atlas: AtlasResult;
  try {
    refreshHeapViews(api);
    for (const row of rows) addPrimitive(api, row, logicalPath);
    api.generateAtlas(
      {},
      { blockAlign: true, padding, resolution: atlasSize, texelsPerUnit: 0 },
      false,
    );
    refreshHeapViews(api);
    atlas = api.getAtlas();
  } finally {
    api.destroyAtlas();
  }
  writeAtlas(document, rows, atlas);
  publishLightmapSpan("unwrap", startedAt, {
    atlas: `${String(atlas.width)}x${String(atlas.height)}`,
  });
  const bakeStartedAt = performance.now();
  const bake = await bakeStaticLightmap(document, atlas.width, atlas.height, padding, backend, {
    indirect,
  });
  publishLightmapSpan("bake", bakeStartedAt, { backend: bake.backend });
  const encodeStartedAt = performance.now();
  const lightmap = await encodeLinearRgbaKtx2(bake.pixels, bake.width, bake.height, astc);
  publishLightmapSpan("ktx2", encodeStartedAt, { bytes: lightmap.length });
  const writeStartedAt = performance.now();
  const buffer = Buffer.from(
    await new NodeIO().registerExtensions(ALL_EXTENSIONS).writeBinary(document),
  );
  publishLightmapSpan("glbWrite", writeStartedAt, { bytes: buffer.length });
  return {
    auxiliaryOutputs: [
      {
        buffer: lightmap,
        extension: ".ktx2",
        manifestField: "lightmaps",
        metadata: {
          // The manifest is the same on every machine; only a demanded GPU bake names itself.
          ...(backend === "cuda" ? { backend } : {}),
          bytesBefore: bake.pixels.byteLength,
          dilatedTexels: bake.dilatedTexels,
          format: astc ? "astc4x4" : "etc1s",
          ...indirectKey(indirect),
          materialTargets: bake.materialTargets,
          occludedTexels: bake.occludedTexels,
          texCoord: 1,
          validTexels: bake.validTexels,
        },
        role: "lightmap",
      },
    ],
    buffer,
    entry: {
      lightmapBakeMs: performance.now() - startedAt,
      lightmapBackend: bake.backend,
      ...(bake.fallbackReason === undefined ? {} : { lightmapFallback: bake.fallbackReason }),
      lightmapAtlas: {
        atlasCount: atlas.atlasCount,
        chartCount: chartCount(atlas),
        height: atlas.height,
        padding,
        skippedMeshes: [],
        texelsPerUnit: atlas.texelsPerUnit,
        width: atlas.width,
      },
    },
  };
}

/** The bounce settings that change the bytes, for the cache key and the manifest. */
function indirectKey(indirect: ILightmapIndirect): Record<string, unknown> {
  if (indirect.bounces === 0 && indirect.ambientOcclusion === null) return {};
  return {
    indirect: {
      bounces: indirect.bounces,
      samples: indirect.samples,
      ...(indirect.ambientOcclusion === null
        ? {}
        : { ambientOcclusion: indirect.ambientOcclusion }),
      filter: "chart-tent-5-v1",
    },
  };
}

export function lightmapPass(options: ILightmapPassOptions): IAssetPass {
  return createLightmapPass(options);
}

/** Compiler-only target selection; public lightmap options remain target-independent. */
export function createLightmapPass(options: ILightmapPassOptions, astc = false): IAssetPass {
  const atlasSize = positiveInteger(options.atlasSize, "atlasSize");
  const padding = positiveInteger(options.padding, "padding");
  const backend = options.backend ?? "auto";
  const indirect = lightmapIndirect(options);
  if (backend !== "auto" && backend !== "cpu" && backend !== "cuda") {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_CONFIG_INVALID: backend must be "auto", "cpu" or "cuda"; received ${String(backend)}.`,
    );
  }
  // BC7 (and BC1/ETC2) compress in 4x4 blocks: an atlas edge that is not a multiple of four
  // produces a KTX2 the decoders reject or pad silently. Reject it here rather than shipping it.
  if (atlasSize % 4 !== 0) {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_CONFIG_INVALID: atlasSize must be a multiple of 4; received ${String(atlasSize)}.`,
    );
  }
  return {
    appliesTo: ["model"],
    cacheKey: JSON.stringify({
      atlasSize,
      padding,
      ...(astc ? { gpuFormat: "astc4x4-linear-v1" } : {}),
      // `auto` and `cpu` cook the same bytes, so they share the old key and every existing
      // cook-cache entry stays valid. Only a demanded GPU bake keys (and labels) its own output.
      ...(backend === "cuda" ? { backend } : {}),
      // Direct light only keeps the pre-GI key, so those cook-cache entries stay valid.
      ...indirectKey(indirect),
    }),
    name: "lightmap-uv2",
    async apply(input: Buffer, logicalPath: string): Promise<Buffer | IAssetPassOutput> {
      if (!/\.glb$/iu.test(logicalPath)) return input;
      const parseStartedAt = performance.now();
      const document = await readDocument(input, logicalPath);
      assertStatic(document, logicalPath);
      const rows = primitivesOf(document);
      publishLightmapSpan("parse", parseStartedAt, { rows: rows.length });
      if (rows.length === 0) return input;
      return bakeUv2(document, rows, atlasSize, padding, logicalPath, astc, backend, indirect);
    },
  };
}
