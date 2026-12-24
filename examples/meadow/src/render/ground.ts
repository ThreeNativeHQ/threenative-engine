import { MEADOW_COLOR, type MeadowSurroundings } from "@threenative/procedural-environment/meadow";
import { BufferAttribute, BufferGeometry, Mesh } from "three";
import {
  attribute,
  cameraPosition,
  length,
  mix,
  smoothstep,
  texture,
  varying,
  vec3,
  wgslFn,
} from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { type Kernel, terrainNode } from "../terrain.js";
import type { IAir } from "./air.js";

const RINGS = 64;
const SPOKES = 96;
const meadowColor = wgslFn(MEADOW_COLOR) as unknown as (...values: unknown[]) => Kernel;
const step = (low: number, high: number, value: Kernel): Kernel =>
  smoothstep(low, high, value as never) as Kernel;

/** Where the hand-placed high stand is: round the walker's start. */
export function startStand(xz: Kernel, noise: Kernel): Kernel {
  const away = (length(xz.sub(vec3(1, -3, 0).xy) as never) as Kernel).add(noise.g.sub(0.5).mul(16));
  return step(8, 17, away).oneMinus();
}

/** Rings that grow with distance and follow the eye. */
export function createGround(
  world: MeadowSurroundings,
  air: IAir,
  shade: ((xz: Kernel) => Kernel) | undefined,
): Mesh {
  const at: number[] = [];
  const index: number[] = [];
  for (let ring = 0; ring <= RINGS; ring += 1) {
    const radius = ring === 0 ? 0 : 0.55 * (1.085 ** ring - 1) * 9;
    for (let spoke = 0; spoke <= SPOKES; spoke += 1) {
      const angle = (spoke / SPOKES) * Math.PI * 2;
      at.push(Math.cos(angle) * radius, radius, Math.sin(angle) * radius);
      if (ring === RINGS || spoke === SPOKES) continue;
      const a = ring * (SPOKES + 1) + spoke;
      index.push(a, a + 1, a + SPOKES + 1, a + 1, a + SPOKES + 2, a + SPOKES + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(at), 3));
  geometry.setIndex(index);
  const place = attribute("position", "vec3") as unknown as Kernel;
  const eye = cameraPosition as unknown as Kernel;
  const xz = eye.xz.add(place.xz);
  const height = terrainNode(xz).mul(step(260, 700, place.y).oneMinus());
  const material = new MeshBasicNodeMaterial();
  const point = vec3(xz.x, height as never, xz.y) as Kernel;
  material.positionNode = point as never;

  const spot = varying(point as never) as Kernel;
  const p = spot.xz;
  const noise = (scale: number): Kernel => texture(world.noise, p.mul(scale)) as unknown as Kernel;
  const wide = noise(0.0131);
  const small = noise(0.09);
  const fine = noise(0.9);
  const tall = startStand(p, wide)
    .add(step(0.53, 0.68, wide.r).mul(0.85))
    .clamp(0, 1);
  const grass = meadowColor(tall, step(0.45, 0.8, small.g).mul(0.5)).mul(
    small.r.mul(0.5).add(0.75),
  );
  const far = step(3, 36, spot.sub(eye).length());
  const soil = (mix(vec3(0.035, 0.03, 0.016), grass as never, 0.45) as Kernel).mul(fine.b.add(0.5));
  const albedo = mix(
    soil.mul(0.55) as never,
    grass.mul(fine.b.mul(0.3).add(0.85)) as never,
    far as never,
  ) as Kernel;
  const { skyColor, sunColor } = world.nodes;
  const sun = shade === undefined ? sunColor : sunColor.mul(shade(p).mul(0.93).oneMinus());
  const lit = albedo.mul(
    sun.mul(mix(0.12, 0.62, far as never)).add(skyColor.mul(mix(0.3, 0.95, far as never))),
  );
  material.colorNode = air.finish(lit, spot, eye) as never;
  const mesh = new Mesh(geometry, material);
  mesh.name = "ground";
  mesh.frustumCulled = false;
  return mesh;
}
