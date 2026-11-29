// Generated for you. This is ordinary Three.js — edit or delete it freely.
// ThreeNative does not read this file.
//
// The test-lab look: a metre grid on neutral greys (`grid`), one saturated blue for what you can
// touch, one red for what hurts. One material per colour, cached: the clearing and the dungeon are
// hundreds of primitives sharing a few colours. `lit` is a flat-colour surface; `glow` is for what
// carries its own light (the torches, the Warden's runes, the reticle), which an emissive keeps
// bright under any exposure the meter picks.
import {
  type BufferGeometry,
  type ColorRepresentation,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  FrontSide,
  LinearMipmapLinearFilter,
  type Material,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from "three";
import { palette } from "./palette.js";

const cache = new Map<string, Material>();

function cached<T extends Material>(key: string, make: () => T): T {
  const hit = cache.get(key);
  if (hit !== undefined) return hit as T;
  const material = make();
  cache.set(key, material);
  return material;
}

/**
 * One metre of grid: a heavy line on the metre, faint lines every 25 cm, a faint per-texel grain so
 * large areas do not band. Built from bytes rather than a canvas so it runs the same in the browser
 * and in the native host.
 */
export function gridTexture(base: number, line: number, size = 256): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const minorEvery = size / 4;
  let seed = 7;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const major = x < 3 || y < 3;
      const minor = x % minorEvery < 1 || y % minorEvery < 1;
      const weight = major ? 0.92 : minor ? 0.22 : 0;
      seed = (seed * 16807) % 2147483647;
      const grain = 1 + (seed / 2147483647 - 0.5) * 0.04;
      const index = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const shift = 16 - channel * 8;
        const from = ((base >> shift) & 0xff) * grain;
        const to = (line >> shift) & 0xff;
        data[index + channel] = Math.min(255, Math.round(from * (1 - weight) + to * weight));
      }
      data[index + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

const _normal = new Vector3();

/**
 * Rewrites a geometry's UVs as world metres, projected along each face's dominant axis, so one grid
 * tile is one metre on every face of every prop regardless of its size. Call it after the geometry
 * is translated into place (merged geometry included), before it is given to a mesh.
 */
export function worldGridUVs<T extends BufferGeometry>(geometry: T): T {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = new Float32Array(position.count * 2);
  for (let index = 0; index < position.count; index += 1) {
    _normal.fromBufferAttribute(normal, index);
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    const ax = Math.abs(_normal.x);
    const ay = Math.abs(_normal.y);
    const az = Math.abs(_normal.z);
    const [u, v] = ay >= ax && ay >= az ? [x, z] : ax >= az ? [z, y] : [x, y];
    uv[index * 2] = u;
    uv[index * 2 + 1] = v;
  }
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  return geometry;
}

/** A metre-grid surface in `color`: the grid lines are `palette.gridLine`, the cells are `color`. */
export function grid(
  color: number,
  options: { roughness?: number; metalness?: number } = {},
): MeshStandardMaterial {
  return cached(
    `grid|${color}|${JSON.stringify(options)}`,
    () =>
      new MeshStandardMaterial({
        map: gridTexture(color, palette.gridLine),
        metalness: options.metalness ?? 0,
        roughness: options.roughness ?? 0.7,
      }),
  );
}

/**
 * A lit, rough surface in one flat colour: the prop blue and the hostile red, which need no grid.
 */
export function lit(
  color: ColorRepresentation,
  options: {
    roughness?: number;
    metalness?: number;
    doubleSided?: boolean;
    /** A faint glow of the material's own, added in shade. */
    emissive?: ColorRepresentation;
  } = {},
): MeshStandardMaterial {
  return cached(
    `lit|${String(color)}|${JSON.stringify(options)}`,
    () =>
      new MeshStandardMaterial({
        color,
        emissive: options.emissive ?? 0x000000,
        metalness: options.metalness ?? 0,
        roughness: options.roughness ?? 0.85,
        side: options.doubleSided === true ? DoubleSide : FrontSide,
      }),
  );
}

/** A surface that is its own light: the lantern flame, the runes, the reticle. */
export function glow(color: ColorRepresentation, strength = 4): MeshStandardMaterial {
  return cached(
    `glow|${String(color)}|${strength}`,
    () =>
      new MeshStandardMaterial({
        color: 0x000000,
        emissive: color,
        emissiveIntensity: strength,
        roughness: 1,
      }),
  );
}

/** Unlit and see-through, for the blob shadows and the reticle ring. */
export function flat(
  color: ColorRepresentation,
  opacity = 1,
  options: { depthTest?: boolean } = {},
): MeshBasicMaterial {
  return cached(
    `flat|${String(color)}|${opacity}|${JSON.stringify(options)}`,
    () =>
      new MeshBasicMaterial({
        color,
        depthTest: options.depthTest ?? true,
        depthWrite: opacity >= 1,
        opacity,
        transparent: opacity < 1,
      }),
  );
}

/** The light grid for the ground, the dark grid for what is built, the one blue for what you can use. */
export const floorMaterial = grid(palette.floor, { roughness: 0.62 });
export const structureMaterial = grid(palette.structure);
