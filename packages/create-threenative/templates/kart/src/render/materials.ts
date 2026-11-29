// Generated for you. This is ordinary Three.js — edit or delete it freely.
// ThreeNative does not read this file.
//
// The prototype look every engine ships a new project with, cut to a race course: a light metre
// grid off the road, a mid one on the asphalt, a dark one on everything structural, and one
// saturated orange for what you can touch or ride. It reads as "a real engine" only because
// `sky.ts` gives every surface an environment to reflect, so keep roughness varied between
// neighbours. Karts and items are plain primitives on these materials, one body colour per racer.
import {
  type BufferGeometry,
  Color,
  DataTexture,
  Euler,
  Float32BufferAttribute,
  LinearMipmapLinearFilter,
  MathUtils,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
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
 * A faint cast-concrete grain as a tangent-space normal map: two octaves of smoothed value noise,
 * tiling every metre like the grid. It is what stops a large flat face reading as an untextured
 * blockout under a low sun — the light breaks up across it instead of sliding off in one tone.
 * Bytes, not a file, so it costs nothing to ship and runs on every target.
 */
function grainNormalTexture(size = 128): DataTexture {
  const cells = [8, 32];
  const lattice = cells.map((count) => {
    const values = new Float32Array(count * count);
    let seed = count * 7919;
    for (let index = 0; index < values.length; index += 1) {
      seed = (seed * 16807) % 2147483647;
      values[index] = seed / 2147483647;
    }
    return { count, values };
  });
  const height = (x: number, y: number): number => {
    let total = 0;
    for (const [octave, { count, values }] of lattice.entries()) {
      const u = (x / size) * count;
      const v = (y / size) * count;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      const sx = MathUtils.smoothstep(fx, 0, 1);
      const sy = MathUtils.smoothstep(fy, 0, 1);
      const at = (i: number, j: number): number =>
        values[(((j % count) + count) % count) * count + (((i % count) + count) % count)] ?? 0;
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      total += (top + (bottom - top) * sy) * (octave === 0 ? 1 : 0.5);
    }
    return total;
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = height(x + 1, y) - height(x - 1, y);
      const dy = height(x, y + 1) - height(x, y - 1);
      _normal.set(-dx * 4, -dy * 4, 1).normalize();
      const index = (y * size + x) * 4;
      data[index] = Math.round((_normal.x * 0.5 + 0.5) * 255);
      data[index + 1] = Math.round((_normal.y * 0.5 + 0.5) * 255);
      data[index + 2] = Math.round((_normal.z * 0.5 + 0.5) * 255);
      data[index + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const grain = grainNormalTexture();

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

const grid = (base: number, roughness: number): MeshStandardMaterial =>
  new MeshStandardMaterial({
    map: gridTexture(base, palette.gridLine),
    normalMap: grain,
    normalScale: new Vector2(0.18, 0.18),
    roughness,
    metalness: 0,
  });

/** Light grid: the ground and shoulder off the road. */
export const floorMaterial = grid(palette.floor, 0.62);
/** The asphalt: the structure grid one step darker. */
export const roadMaterial = grid(new Color(palette.structure).multiplyScalar(0.88).getHex(), 0.8);
/** Dark grid: walls, the bridge, the gantry, tyres. */
export const structureMaterial = grid(palette.structure, 0.7);
/** The shallow-water zone: the horizon tint, darkened. */
export const waterMaterial = grid(new Color(palette.horizon).multiplyScalar(0.45).getHex(), 0.35);

/** The one saturated colour: boost pads, item boxes, the start line. */
export const accentMaterial = new MeshStandardMaterial({
  color: palette.accent,
  roughness: 0.45,
  metalness: 0,
});
/** What hurts: the trap and the shot. */
export const hazardMaterial = new MeshStandardMaterial({
  color: palette.hazard,
  roughness: 0.5,
  metalness: 0,
});

const liveries = new Map<number, MeshStandardMaterial>();
/** One plain-colour body material per racer, shared by every part of that kart. */
export function liveryMaterial(color: number): MeshStandardMaterial {
  const hit = liveries.get(color);
  if (hit !== undefined) return hit;
  const material = new MeshStandardMaterial({
    color: new Color(color),
    roughness: 0.5,
    metalness: 0,
  });
  liveries.set(color, material);
  return material;
}

/** Joins parts into one geometry; throws rather than drawing nothing. */
export function merge(parts: readonly BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries([...parts], false);
  if (merged === null) throw new Error("merge: parts do not share the same attributes.");
  for (const part of parts) part.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/** A transform from position, Euler angles (radians, XYZ) and scale. */
export function at(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx,
): Matrix4 {
  return new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromEuler(new Euler(rx, ry, rz)),
    new Vector3(sx, sy, sz),
  );
}

/** Boost-pad chevrons: the accent, lit from inside so they read from the chase camera. */
export const padMaterial = new MeshStandardMaterial({
  color: palette.accent,
  emissive: palette.accent,
  emissiveIntensity: 0.35,
  roughness: 0.4,
  metalness: 0,
});
