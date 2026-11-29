// Generated for you. Every object in the level is a primitive on the grid materials: no asset.
import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  SphereGeometry,
  TorusGeometry,
  type Vector3,
} from "three";
import { floorMaterial, propMaterial, structureMaterial, worldGridUVs } from "./materials.js";
import { palette } from "./palette.js";

/** A planetoid: one sphere on the light grid, its metre lines projected from world space. */
export function createPlanetoidMesh(radius: number, centre: Vector3, dark = false): Mesh {
  const geometry = new SphereGeometry(radius, 72, 48).translate(centre.x, centre.y, centre.z);
  const mesh = new Mesh(worldGridUVs(geometry), dark ? structureMaterial : floorMaterial);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const padMaterial = new MeshStandardMaterial({
  color: palette.accent,
  emissive: palette.accent,
  emissiveIntensity: 0.6,
  roughness: 0.35,
});

/** The launch pad: a floating ring on a post. Its origin is the ring's centre; +Y is its up. */
export function createLaunchPadMesh(height: number): Group {
  const group = new Group();
  const ring = new Mesh(new TorusGeometry(0.9, 0.12, 12, 40).rotateX(Math.PI / 2), padMaterial);
  ring.castShadow = true;
  group.add(ring);
  const post = new Mesh(new CylinderGeometry(0.08, 0.14, height, 10), structureMaterial);
  post.position.y = -height / 2;
  post.castShadow = true;
  group.add(post);
  return group;
}

const shardMaterial = new MeshStandardMaterial({
  color: 0xf2c14e,
  emissive: 0xf2a91e,
  emissiveIntensity: 0.8,
  roughness: 0.3,
});
const shardGeometry = new OctahedronGeometry(0.28, 0);

export function createShardMesh(): Mesh {
  const mesh = new Mesh(shardGeometry, shardMaterial);
  mesh.castShadow = true;
  return mesh;
}

const beaconClosed = new MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.5 });
const beaconOpen = new MeshStandardMaterial({
  color: 0x3fae5a,
  emissive: 0x1b5c2a,
  emissiveIntensity: 1,
  roughness: 0.4,
});

/** The beacon: a pillar and a ring that turns green once every shard is held. */
export function createBeacon(): {
  readonly root: Group;
  readonly setOpen: (open: boolean) => void;
} {
  const root = new Group();
  const pillar = new Mesh(new CylinderGeometry(0.35, 0.5, 2.2, 16), structureMaterial);
  pillar.position.y = 1.1;
  pillar.castShadow = true;
  root.add(pillar);
  const ring = new Mesh(new TorusGeometry(0.75, 0.1, 10, 32).rotateX(Math.PI / 2), beaconClosed);
  ring.position.y = 2.5;
  ring.castShadow = true;
  root.add(ring);
  return {
    root,
    setOpen: (open) => {
      ring.material = open ? beaconOpen : beaconClosed;
    },
  };
}

const crawlerMaterial = new MeshStandardMaterial({ color: 0xc8553d, roughness: 0.55 });

/** A crawler: a low dome with a spike, facing +Z. Its origin sits on the ground. */
export function createCrawlerMesh(): Group {
  const group = new Group();
  const dome = new Mesh(
    new SphereGeometry(0.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    crawlerMaterial,
  );
  dome.castShadow = true;
  group.add(dome);
  const spike = new Mesh(new ConeGeometry(0.14, 0.45, 10), structureMaterial);
  spike.position.y = 0.6;
  spike.castShadow = true;
  group.add(spike);
  const eye = new Mesh(new BoxGeometry(0.3, 0.08, 0.06), propMaterial);
  eye.position.set(0, 0.28, 0.45);
  group.add(eye);
  return group;
}

/** The void: a black core in a dark halo the size of its sensor. */
export function createVoidMesh(core: number, sensor: number): Group {
  const group = new Group();
  group.add(
    new Mesh(
      new SphereGeometry(core, 32, 20),
      new MeshStandardMaterial({ color: 0x050507, roughness: 1 }),
    ),
  );
  const halo = new Mesh(
    new SphereGeometry(sensor, 32, 20),
    new MeshStandardMaterial({ color: 0x1a1430, transparent: true, opacity: 0.25, roughness: 1 }),
  );
  group.add(halo);
  return group;
}
