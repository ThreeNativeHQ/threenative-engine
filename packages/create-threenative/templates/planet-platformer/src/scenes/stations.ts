// Playtest stations: each key sets up one mechanic in one tick, so a scenario proves it in seconds.
// They answer only under a playtest runner (`UNDER_PLAYTEST` in Play.ts). Delete them with the
// playtests that use them.
import { Quaternion, Vector3 } from "three";
import type { Crawler } from "../entities/Crawler.js";
import type { Hero } from "../entities/Hero.js";
import { type IPlanetoid, planetoidById } from "../level.js";
import type { IShard } from "../world.js";

export const STATION_NAMES = [
  "station1",
  "station2",
  "station3",
  "station4",
  "station5",
  "station6",
  "station7",
  "station8",
] as const;
export type StationName = (typeof STATION_NAMES)[number];

const _up = new Vector3();
const _turn = new Quaternion();

export function createStations(
  level: {
    readonly beaconHost: IPlanetoid;
    readonly beaconUp: Vector3;
    readonly centreOf: (planetoid: IPlanetoid) => Vector3;
    readonly crawlers: readonly Crawler[];
    readonly hero: Hero;
    readonly shards: readonly IShard[];
    readonly start: IPlanetoid;
  },
  /** Called once per shard a station hands over. */
  grant: () => void,
): Readonly<Record<StationName, () => void>> {
  const { beaconHost, beaconUp, centreOf, crawlers, hero, shards, start } = level;
  return {
    // Home's south pole: straight up points at the hop planetoid.
    station1: () => hero.respawn(start, _up.set(0, 0, -1)),
    // 1.4 m ahead of the home crawler, on its path, facing it.
    station2: () => {
      const crawler = crawlers[0];
      if (crawler === undefined) throw new Error("station2 needs a crawler on home.");
      const crawlerUp = _up.subVectors(crawler.position, centreOf(start)).normalize().clone();
      const ahead = new Vector3(0, 0, 1).applyQuaternion(crawler.mesh.quaternion);
      _turn.setFromAxisAngle(
        new Vector3().crossVectors(crawlerUp, ahead).normalize(),
        1.4 / start.radius,
      );
      hero.placeOn(start, crawlerUp.applyQuaternion(_turn), ahead.negate());
    },
    // One metre beside the home pad's post: inside its capture sensor.
    station3: () => hero.respawn(start, _up.set(1, 0, 0.17).normalize()),
    // Far outside every gravity field: adrift.
    station4: () => {
      hero.respawn(start);
      hero.mesh.position.set(0, 30, 0);
      hero.motion = "air";
      hero.ground = undefined;
    },
    // A metre and a half from the beacon on the far planetoid, facing it.
    station5: () =>
      hero.placeOn(
        beaconHost,
        _up
          .copy(beaconUp)
          .add(new Vector3(0, 0, 0.32))
          .normalize(),
        new Vector3(0, 0.32, -1).normalize(),
      ),
    // On the hop planetoid, 1.3 m short of the shard over its pole, facing it.
    station6: () =>
      hero.placeOn(
        planetoidById("hop"),
        _up.set(0, 1, 0.35).normalize(),
        new Vector3(0, 0.35, -1).normalize(),
      ),
    // Every shard but the one over the hop pole is already held: the last pickup completes the set.
    station7: () => {
      for (const [index, shard] of shards.entries()) {
        if (index === 3 || shard.taken) continue;
        shard.taken = true;
        shard.mesh.visible = false;
        grant();
      }
    },
    // In the air between home and hop: 1 m over hop's surface, 3 m over home's, both fields reach.
    station8: () => {
      hero.respawn(start);
      hero.mesh.position.set(0, 0, -9);
      hero.motion = "air";
      hero.ground = undefined;
    },
  };
}
