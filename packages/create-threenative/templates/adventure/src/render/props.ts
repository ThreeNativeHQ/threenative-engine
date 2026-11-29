// Generated for you. This is ordinary Three.js — edit or delete it freely.
//
// Every prop in the clearing and the Hollow, from primitives: chests, doors, the grate, the push
// block, the floor switch, the signposts, the lantern-keeper's hut, the pitcher-plant lantern,
// torches, the heart vessel and The hero's companion orb (the clearing's planting is `foliage.ts`). Each
// builder returns a group with its origin on the floor; the level files place them.
import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
  PointLight,
  SphereGeometry,
  Sprite,
} from "three";
import { float, smoothstep, uv, vec3, vec4 } from "three/tsl";
import { SpriteNodeMaterial } from "three/webgpu";
import { glow, grid, lit, worldGridUVs } from "./materials.js";
import { C, palette } from "./palette.js";

function part(geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0): Mesh {
  // A grid surface reads in metres on any prop: the UVs are the prop's own local metres.
  const mesh = new Mesh("map" in material ? worldGridUVs(geometry) : geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface IChestRig {
  readonly group: Group;
  /** 0 closed, 1 open. */
  setOpen(amount: number): void;
}

/** A banded wooden chest. The lid pivots on its back edge. */
export function createChest(): IChestRig {
  const group = new Group();
  const wood = grid(palette.accent);
  const band = lit(palette.accent, { metalness: 0.7, roughness: 0.4 });
  group.add(part(new BoxGeometry(0.9, 0.5, 0.6), wood, 0, 0.25));
  for (const x of [-0.32, 0.32]) group.add(part(new BoxGeometry(0.07, 0.52, 0.62), band, x, 0.26));
  const lid = new Group();
  lid.position.set(0, 0.5, -0.3);
  group.add(lid);
  const top = part(new CylinderGeometry(0.3, 0.3, 0.9, 12, 1, false, 0, Math.PI), wood, 0, 0, 0.3);
  top.rotation.z = Math.PI / 2;
  lid.add(top);
  lid.add(part(new BoxGeometry(0.12, 0.14, 0.05), band, 0, 0.02, 0.62));
  return {
    group,
    setOpen(amount: number): void {
      lid.rotation.x = -amount * 1.9;
    },
  };
}

/** A heavy door in a stone frame. `locked` adds the brass lock plate. Slides down to open. */
export function createDoor(width: number, height: number, locked: boolean): Group {
  const group = new Group();
  const plank = grid(palette.structure);
  group.add(part(new BoxGeometry(width, height, 0.22), plank, 0, height / 2));
  for (const y of [0.4, height - 0.4])
    group.add(part(new BoxGeometry(width, 0.12, 0.26), lit(C.dark, { metalness: 0.7 }), 0, y));
  if (locked) {
    group.add(
      part(
        new BoxGeometry(0.42, 0.5, 0.3),
        lit(palette.accent, { metalness: 0.8, roughness: 0.35 }),
        0,
        1.2,
      ),
    );
    group.add(part(new CylinderGeometry(0.05, 0.05, 0.32, 8), lit(C.eye), 0, 1.15));
  }
  return group;
}

/** An iron grate: vertical bars and two rails. Rises into the lintel to open. */
export function createGrate(width: number, height: number): Group {
  const group = new Group();
  const iron = lit(C.dark, { metalness: 0.8, roughness: 0.45 });
  const bars = Math.round(width / 0.32);
  for (let i = 0; i <= bars; i += 1)
    group.add(
      part(
        new CylinderGeometry(0.04, 0.04, height, 6),
        iron,
        -width / 2 + (i * width) / bars,
        height / 2,
      ),
    );
  for (const y of [0.3, height - 0.3])
    group.add(part(new BoxGeometry(width, 0.1, 0.1), iron, 0, y));
  return group;
}

/** The 1 m push block: a dark grid cube with a blue cap and two glowing marks. */
export function createBlock(): Group {
  const group = new Group();
  group.add(part(new BoxGeometry(0.98, 0.98, 0.98), grid(C.dark), 0, 0.49));
  group.add(part(new BoxGeometry(1, 0.08, 1), lit(palette.accent), 0, 0.99));
  for (const [x, z] of [
    [0, 0.5],
    [0, -0.5],
  ] as const)
    group.add(part(new BoxGeometry(0.3, 0.3, 0.02), glow(palette.accent, 1.2), x, 0.5, z));
  return group;
}

/** The floor switch: a stone plate in a brass ring. `pressed` sinks it and lights the ring. */
export function createSwitchPlate(): { readonly group: Group; setPressed(pressed: boolean): void } {
  const group = new Group();
  const ring = part(
    new CylinderGeometry(0.62, 0.62, 0.04, 20),
    lit(palette.accent, { metalness: 0.7, roughness: 0.4 }),
    0,
    0.02,
  );
  const plate = part(new CylinderGeometry(0.5, 0.5, 0.1, 20), grid(C.dark), 0, 0.06);
  group.add(ring, plate);
  return {
    group,
    setPressed(pressed: boolean): void {
      plate.position.y = pressed ? 0.025 : 0.06;
      ring.material = pressed
        ? glow(palette.accent, 2)
        : lit(palette.accent, { metalness: 0.7, roughness: 0.4 });
    },
  };
}

/** A signpost: a rough post, a plank with a pointed end, hand-lettered strokes and a moss cap. */
export function createSign(): Group {
  const group = new Group();
  group.add(part(new CylinderGeometry(0.06, 0.08, 1.35, 6), grid(palette.structure), 0, 0.67));
  group.add(part(new SphereGeometry(0.09, 6, 4), lit(C.dark), 0, 1.36));
  const board = new Group();
  board.position.set(0, 1.1, 0.07);
  board.rotation.z = 0.04;
  group.add(board);
  board.add(part(new BoxGeometry(0.9, 0.4, 0.06), grid(palette.accent)));
  const tip = part(new CylinderGeometry(0.2, 0.2, 0.06, 3), grid(palette.accent), 0.5);
  tip.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  board.add(tip);
  // The lettering: two lines of short brush strokes, as if painted by hand.
  const ink = lit(0x2a1d14, { roughness: 1 });
  for (let row = 0; row < 2; row += 1)
    for (let i = 0; i < 7 - row * 2; i += 1) {
      const tall = (i * 7 + row * 3) % 4 === 0;
      const stroke = part(
        new BoxGeometry(0.035, tall ? 0.11 : 0.07, 0.01),
        ink,
        -0.34 + i * 0.1,
        0.08 - row * 0.15,
        0.035,
      );
      stroke.rotation.z = ((i * 5 + row) % 3) * 0.35 - 0.35;
      board.add(stroke);
    }
  return group;
}

/**
 * The hero's companion: a small orb of soft white-blue light with a halo and a light of its own. It is
 * an original design, a wisp: no wings, no face. `scenes/Play.ts` flies it and trails its sparks.
 */
export function createCompanion(): { readonly group: Group; readonly light: PointLight } {
  const group = new Group();
  group.name = "companion";
  group.add(part(new SphereGeometry(0.07, 10, 8), glow(C.orb, 3)));
  const halo = new SpriteNodeMaterial({
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  const mask = float(1).sub(smoothstep(0, 0.5, uv().sub(0.5).length()));
  const tint = new Color(C.orb);
  halo.colorNode = vec4(vec3(tint.r, tint.g, tint.b).mul(2.2), mask.mul(mask).mul(0.7));
  const sprite = new Sprite(halo);
  sprite.scale.setScalar(0.28);
  group.add(sprite);
  const light = new PointLight(C.orb, 1.2, 4.5, 2);
  group.add(light);
  return { group, light };
}

/** A wall torch: a bracket and a flame that is its own light source. */
export function createTorch(): Group {
  const group = new Group();
  group.add(
    part(new CylinderGeometry(0.04, 0.06, 0.4, 6), lit(C.dark, { metalness: 0.6 }), 0, 0, 0),
  );
  group.add(part(new SphereGeometry(0.1, 8, 6), glow(C.ember, 10), 0, 0.27, 0));
  group.add(part(new ConeGeometry(0.07, 0.22, 6), glow(C.lamp, 12), 0, 0.4, 0));
  return group;
}

/** The heart vessel: a faceted red crystal heart that spins and bobs. */
export function createHeartVessel(): Group {
  const group = new Group();
  const crystal = glow(C.heart, 2.5);
  for (const side of [-1, 1])
    group.add(part(new SphereGeometry(0.2, 10, 8), crystal, 0.13 * side, 0.12, 0));
  const point = part(new ConeGeometry(0.31, 0.42, 4), crystal, 0, -0.14, 0);
  point.rotation.x = Math.PI;
  point.rotation.y = Math.PI / 4;
  group.add(point);
  return group;
}

/** The small key: brass bow and bit. */
export function createKey(): Group {
  const group = new Group();
  const brass = glow(palette.accent, 1.5);
  group.add(part(new CylinderGeometry(0.1, 0.1, 0.04, 12), brass, 0, 0.3));
  group.add(part(new BoxGeometry(0.04, 0.32, 0.04), brass, 0, 0.1));
  group.add(part(new BoxGeometry(0.1, 0.05, 0.04), brass, 0.05, -0.03));
  return group;
}
