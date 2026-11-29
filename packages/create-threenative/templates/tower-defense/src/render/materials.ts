import {
  AdditiveBlending,
  type BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  FrontSide,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { EnemyKind, TowerKind } from "../balance.js";
import { palette } from "./palette.js";

/** A procedural test-lab grid. One UV unit is one metre on the board and props. */
function gridTexture(base: number, line: number, size = 256): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const minorEvery = size / 4;
  let seed = 7;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const major = x < 9 || y < 9;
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
const grid = gridTexture(palette.world.grid.base, palette.world.grid.line);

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

function surface(color: number, twoSided = false): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color,
    flatShading: true,
    map: grid,
    roughness: 0.82,
    side: twoSided ? DoubleSide : FrontSide,
  });
}

export const slabBaseMaterial = surface(palette.world.slabBase);
export const slabTopMaterial = surface(palette.world.slabTop);
export const roadMaterial = surface(palette.world.road, true);
export const padMaterial = surface(palette.world.pad);
export const padMarkMaterial = surface(palette.world.padMark);
export const bodyMaterial = surface(palette.model.body);
export const darkMaterial = surface(palette.model.dark);
export const metalMaterial = surface(palette.model.metal);
export const goalMaterial = surface(palette.model.goal);

export function accentMaterial(kind: TowerKind): MeshStandardMaterial {
  return surface(palette.towers[kind]);
}

export function enemyMaterial(kind: EnemyKind): MeshStandardMaterial {
  return surface(palette.enemies[kind]);
}

/** Unlit overlays for transient beams, rings and sparks. */
export function glowMaterial(color: number, opacity = 1, gain = 2.2): MeshBasicMaterial {
  return new MeshBasicMaterial({
    blending: AdditiveBlending,
    color: new Color(color).multiplyScalar(gain),
    depthWrite: false,
    toneMapped: false,
    opacity,
    transparent: true,
  });
}
