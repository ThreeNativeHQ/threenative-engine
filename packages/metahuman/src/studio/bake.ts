import {
  type BufferGeometry,
  DoubleSide,
  Mesh,
  OrthographicCamera,
  RenderTarget,
  Scene,
} from "three";
import { uv, vec4 } from "three/tsl";
import { type Node, NodeMaterial, type Renderer, RendererUtils } from "three/webgpu";
import { linearPng } from "./linear-png.js";

type BakeMap = 0 | 1 | 2;
type Raster = (
  geometry: BufferGeometry,
  map: BakeMap,
  width: number,
  height: number,
) => Promise<Uint8Array>;

function checkDimensions(width: number, height: number, padding: number, tileWidth: number) {
  if (
    !Number.isInteger(width) ||
    width < 1 ||
    width > 8192 ||
    !Number.isInteger(height) ||
    height < 1 ||
    height > 4096 ||
    !Number.isInteger(padding) ||
    padding < 0 ||
    padding > 128 ||
    !Number.isInteger(tileWidth) ||
    tileWidth < 1 ||
    width % tileWidth !== 0
  ) {
    throw new Error("Invalid studio bake dimensions");
  }
}

/**
 * Pads UV islands in-place from the nearest covered pixel using a shared multi-source BFS.
 * @situation grow material map seams without overwriting occupied samples or crossing UDIM edges
 * @requires npm i @threenative/metahuman
 * @example dilateStudioMaps([baseColor, roughnessMetalness, normal], width, height, 8);
 */
export function dilateStudioMaps(
  maps: readonly Uint8Array[],
  width: number,
  height: number,
  padding: number,
  tileWidth = width,
): void {
  checkDimensions(width, height, padding, tileWidth);
  const pixels = width * height;
  const coverage = maps[0];
  if (!coverage || maps.some((map) => map.length !== pixels * 4)) {
    throw new Error("Invalid studio bake map");
  }
  let populated = 0;
  for (let pixel = 0; pixel < pixels; pixel++) {
    const a = pixel * 4 + 3;
    const covered = coverage[a] !== 0;
    if (maps.some((map) => (map[a] !== 0) !== covered))
      throw new Error("Studio bake coverage differs across maps");
    populated += Number(covered);
  }
  if (!populated) throw new Error("The graphics device returned an empty studio bake");
  if (!padding || populated === pixels) return;

  const queue = new Int32Array(pixels);
  let head = 0;
  let tail = 0;
  const filled = (pixel: number) => coverage[pixel * 4 + 3] !== 0;
  for (let pixel = 0; pixel < pixels; pixel++) {
    if (!filled(pixel)) continue;
    const x = (pixel % width) % tileWidth;
    if (
      (x > 0 && !filled(pixel - 1)) ||
      (x + 1 < tileWidth && !filled(pixel + 1)) ||
      (pixel >= width && !filled(pixel - width)) ||
      (pixel < pixels - width && !filled(pixel + width))
    ) {
      queue[tail++] = pixel;
    }
  }
  function grow(from: number, to: number) {
    if (filled(to)) return;
    for (const map of maps) map.copyWithin(to * 4, from * 4, from * 4 + 4);
    queue[tail++] = to;
  }
  for (let level = 0; level < padding && head < tail; level++) {
    const end = tail;
    while (head < end) {
      const pixel = queue[head++] as number;
      const x = (pixel % width) % tileWidth;
      if (x > 0) grow(pixel, pixel - 1);
      if (x + 1 < tileWidth) grow(pixel, pixel + 1);
      if (pixel >= width) grow(pixel, pixel - width);
      if (pixel < pixels - width) grow(pixel, pixel + width);
    }
  }
}

export interface IStudioBakeSurface {
  readonly baseColor: Node<"vec3">;
  readonly roughness: Node<"float">;
  readonly metalness: Node<"float">;
  readonly tangentNormal: Node<"vec3">;
}

/**
 * Creates a WebGPU UV-space rasterizer from the game's authored surface graph.
 * @situation evaluate procedural skin, dental, or wardrobe PBR inputs in a bake atlas
 * @requires npm i @threenative/metahuman
 * @example const raster = studioUvRaster(renderer, surfaceNodes);
 */
export function studioUvRaster(renderer: Renderer, surface: IStudioBakeSurface): Raster {
  const colors = [
    surface.baseColor.clamp(),
    vec4(1, surface.roughness.clamp(), surface.metalness.clamp(), 1).rgb,
    surface.tangentNormal.normalize().mul(0.5).add(0.5),
  ] as const;
  return async (geometry, map, width, height) => {
    const positions = geometry.getAttribute("position");
    if (!positions || positions.count !== geometry.getAttribute("uv")?.count) {
      throw new Error("Studio UV raster positions must match the UV-split topology");
    }
    const target = new RenderTarget(width, height, { depthBuffer: false });
    const material = new NodeMaterial();
    material.side = DoubleSide;
    material.depthWrite = material.depthTest = material.toneMapped = false;
    material.vertexNode = vec4(uv().mul(2).sub(1), 0, 1);
    material.fragmentNode = vec4(colors[map], 1);
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new Scene().add(mesh);
    const state = RendererUtils.saveRendererState(renderer);
    try {
      try {
        RendererUtils.resetRendererState(renderer, state);
        renderer.setRenderTarget(target);
        renderer.setClearColor(0, 0);
        renderer.setScissorTest(false);
        renderer.autoClear = true;
        renderer.render(scene, new OrthographicCamera(-1, 1, 1, -1, 0.1, 1));
      } finally {
        RendererUtils.restoreRendererState(renderer, state);
      }
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
      if (!(pixels instanceof Uint8Array)) throw new Error("Expected an RGBA8 studio bake target");
      return pixels;
    } finally {
      target.dispose();
      material.dispose();
    }
  };
}

interface IBakeOptions {
  readonly resolution?: number;
  readonly tiles?: 1 | 2;
  readonly padding?: number;
}

/**
 * Renders the BaseColor, glTF roughness/metalness, and tangent-space normal maps and encodes linear PNGs.
 * @situation bake UV-split character geometry into portable material textures
 * @requires npm i @threenative/metahuman
 * @example const atlas = await bakeOutfit(geometry, studioUvRaster(renderer, surfaceNodes));
 */
export async function bakeOutfit(
  geometry: BufferGeometry,
  raster: Raster,
  options: IBakeOptions = {},
) {
  const { resolution: height = 2048, tiles = 1, padding = Math.ceil(height / 185) } = options;
  if (tiles !== 1 && tiles !== 2) throw new Error("Expected one or two packed studio UDIMs");
  const width = height * tiles;
  checkDimensions(width, height, padding, height);
  const coordinates = geometry.getAttribute("uv");
  if (!coordinates || coordinates.itemSize !== 2 || coordinates.count < 3) {
    throw new Error("Studio baking requires UV-split geometry");
  }
  const maps: Uint8Array[] = [];
  for (const map of [0, 1, 2] as const) maps.push(await raster(geometry, map, width, height));
  dilateStudioMaps(maps, width, height, padding, height);
  const png = maps.map((rgba) => {
    const rgb = new Uint8Array(width * height * 3);
    for (let src = 0, dst = 0; src < rgba.length; src += 4, dst += 3) {
      rgb[dst] = rgba[src] as number;
      rgb[dst + 1] = rgba[src + 1] as number;
      rgb[dst + 2] = rgba[src + 2] as number;
    }
    return linearPng(rgb, width, height, 3);
  });
  return { width, height, png };
}
