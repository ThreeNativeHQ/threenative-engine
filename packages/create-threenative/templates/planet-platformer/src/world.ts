// Builds the level from the tables in `level.ts`: planetoids, launch pads, shards, the beacon and
// the void. Gameplay objects come back so the scene can run them.
import { type Mesh, Vector3 } from "three";
import type { GameCtx } from "./entities/Hero.js";
import { LaunchPad, PAD_HEIGHT } from "./entities/LaunchPad.js";
import {
  BEACON,
  type IPlanetoid,
  LAUNCH_PADS,
  PLANETOIDS,
  SHARDS,
  SHARD_HOVER,
  VOID,
  planetoidById,
} from "./level.js";
import {
  createBeacon,
  createLaunchPadMesh,
  createPlanetoidMesh,
  createShardMesh,
  createVoidMesh,
} from "./render/planetoids.js";

export interface IShard {
  readonly mesh: Mesh;
  taken: boolean;
}

const _up = new Vector3();

export function buildWorld(ctx: GameCtx) {
  const centres = PLANETOIDS.map((entry) => new Vector3(...entry.centre));
  const centreOf = (entry: IPlanetoid): Vector3 =>
    centres[PLANETOIDS.indexOf(entry)] ?? new Vector3();
  for (const [index, entry] of PLANETOIDS.entries())
    ctx.add(createPlanetoidMesh(entry.radius, centreOf(entry), index === 1));
  const pads = LAUNCH_PADS.map((spec) => {
    const host = planetoidById(spec.planetoid);
    const target = planetoidById(spec.target);
    const pad = new LaunchPad(spec, host, centreOf(host), target, centreOf(target));
    const mesh = createLaunchPadMesh(PAD_HEIGHT);
    mesh.position.copy(pad.centre);
    mesh.quaternion.setFromUnitVectors(_up.set(0, 1, 0), pad.up);
    ctx.add(mesh);
    return ctx.entities.add(spec.id, Object.assign(pad, { mesh }));
  });
  const shards: IShard[] = SHARDS.map((spec) => {
    const host = planetoidById(spec.planetoid);
    const mesh = createShardMesh();
    mesh.position
      .copy(centreOf(host))
      .addScaledVector(_up.set(...spec.up).normalize(), host.radius + SHARD_HOVER);
    ctx.add(mesh);
    return { mesh, taken: false };
  });
  const beacon = createBeacon();
  const beaconHost = planetoidById(BEACON.planetoid);
  const beaconUp = new Vector3(...BEACON.up).normalize();
  beacon.root.position.copy(centreOf(beaconHost)).addScaledVector(beaconUp, beaconHost.radius);
  beacon.root.quaternion.setFromUnitVectors(_up.set(0, 1, 0), beaconUp);
  ctx.add(beacon.root);
  const voidCentre = new Vector3(...VOID.centre);
  const voidMesh = createVoidMesh(VOID.core, VOID.sensor);
  voidMesh.position.copy(voidCentre);
  ctx.add(voidMesh);
  return { beacon, beaconHost, beaconUp, centreOf, centres, pads, shards, voidCentre };
}
