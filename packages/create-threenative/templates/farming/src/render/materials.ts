// Generated for you. This is ordinary Three.js — edit or delete it freely.
// ThreeNative does not read this file.
//
// Neutral metre grids carry the farm. Colour identifies the tasks and plot states.
import {
  type BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from "three";
import { palette } from "./palette.js";

/**
 * One metre of grid: a heavy line on the metre, faint lines every 25 cm, a faint per-texel grain so
 * large areas do not band. Built from bytes rather than a canvas so it runs the same in the browser
 * and in the native host.
 */
function gridTexture(base: number, line: number, size = 256): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const minorEvery = size / 4;
  let seed = 7;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const major = x < 3 || y < 3;
      const minor = x % minorEvery < 1 || y % minorEvery < 1;
      const weight = major ? 0.92 : minor ? 0.36 : 0;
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

/** Light grid: the grass and the ground. */
export const floorMaterial = new MeshStandardMaterial({
  map: gridTexture(palette.floor, palette.gridLine),
  roughness: 0.62,
  metalness: 0,
});

/** Dark grid: the house, the fence, the bin, the stall. */
export const structureMaterial = new MeshStandardMaterial({
  map: gridTexture(palette.structure, palette.gridLine),
  roughness: 0.7,
  metalness: 0,
});

/** The one saturated colour: what you can use: the bin, the stall, the bed. */
export const propMaterial = new MeshStandardMaterial({
  map: gridTexture(palette.accent, palette.gridLine),
  roughness: 0.45,
  metalness: 0,
});

/** A metre grid in any colour, for a surface the three roles above do not cover. */
export function gridMaterial(base: number, roughness = 0.8): MeshStandardMaterial {
  return new MeshStandardMaterial({
    map: gridTexture(base, palette.gridLine),
    roughness,
    metalness: 0,
  });
}

/** Tilled soil, dry and wet. The wet grid is darker, as turned earth is after the can. */
export const soilMaterial = gridMaterial(palette.soil, 0.95);
export const wetSoilMaterial = gridMaterial(
  new Color(palette.soil).multiplyScalar(0.6).getHex(),
  0.7,
);
/** Small crop and weed colors distinguish their growth state. */
export const leafMaterial = gridMaterial(
  new Color(palette.water).offsetHSL(-0.24, 0, 0).getHex(),
  0.7,
);
export const deadLeafMaterial = gridMaterial(
  new Color(palette.soil).multiplyScalar(0.7).getHex(),
  0.9,
);
export const rockMaterial = gridMaterial(palette.structure, 0.9);
export const waterMaterial = gridMaterial(palette.water, 0.32);
