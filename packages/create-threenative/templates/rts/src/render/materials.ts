import {
  CircleGeometry,
  DataTexture,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
} from "three";
import {
  color,
  float,
  length,
  max,
  mix,
  oneMinus,
  positionWorld,
  smoothstep,
  texture,
  vec2,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import { HALF, LOOSE_GROUND_LIMIT, POOLS, WORLD } from "../sim/terrain.js";
import { palette } from "./palette.js";

// One tile per metre, with lighter quarter-metre marker lines.
function gridTexture(base: number, size = 64): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const weight = x < 2 || y < 2 ? 0.7 : x % 16 === 0 || y % 16 === 0 ? 0.16 : 0;
      const offset = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const shift = 16 - channel * 8;
        const from = (base >> shift) & 0xff;
        const to = (palette.terrain.line >> shift) & 0xff;
        data[offset + channel] = from + (to - from) * weight;
      }
      data[offset + 3] = 255;
    }
  }
  const grid = new DataTexture(data, size, size);
  grid.colorSpace = SRGBColorSpace;
  grid.wrapS = grid.wrapT = RepeatWrapping;
  grid.generateMipmaps = true;
  grid.minFilter = LinearMipmapLinearFilter;
  grid.anisotropy = 8;
  grid.needsUpdate = true;
  return grid;
}

export function gridMaterial(base: number): MeshStandardMaterial {
  return new MeshStandardMaterial({ map: gridTexture(base), roughness: 0.88 });
}

export function createTerrainMaterial(fog: DataTexture): MeshStandardNodeMaterial {
  const world = positionWorld.xz;
  const ground = texture(gridTexture(palette.terrain.ground), world).rgb;
  let edge: Node<"float"> = float(0);
  for (const pool of POOLS) {
    const radial = length(world.sub(vec2(pool.x, pool.z)).div(vec2(pool.rx, pool.rz)));
    edge = max(edge, oneMinus(smoothstep(LOOSE_GROUND_LIMIT - 0.07, LOOSE_GROUND_LIMIT, radial)));
  }
  const loose = texture(gridTexture(palette.terrain.looseGround), world).rgb;
  const tint = mix(ground, loose, edge);
  const through = texture(fog, world.add(HALF).div(WORLD)).r;
  const material = new MeshStandardNodeMaterial({ roughness: 0.9 });
  material.colorNode = mix(color(palette.terrain.unseen), tint, through);
  return material;
}

export function createWaterMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.76 });
  material.colorNode = texture(gridTexture(palette.terrain.water), positionWorld.xz).rgb;
  return material;
}

export function waterDisc(): CircleGeometry {
  return new CircleGeometry(1, 40).rotateX(-Math.PI / 2);
}
