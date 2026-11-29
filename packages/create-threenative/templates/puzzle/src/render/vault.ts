// The room. Ordinary Three.js — ThreeNative does not read this file, and nothing here imports a
// framework package, which is what keeps `src/render/` portable.
//
// It returns the geometry *and* a plain list of the boxes that should be solid. The scene turns
// those into physics bodies; this file never touches physics, so the look can be rebuilt without
// disturbing what the warden can walk into.
import {
  BoxGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PointLight,
} from "three";
import { floorMaterial, wallMaterial, worldGridUVs } from "./materials.js";
import { palette } from "./palette.js";

/** Interior half-extents. The warden and every crate live inside this box. */
export const VAULT = {
  halfX: 5.5,
  halfZ: 3.8,
  wallHeight: 1.9,
  wallThickness: 0.6,
} as const;

/** The way out: a seal set into the grid floor at the far corner. */
// Pushed into the corner and away from the pile. A seal within a metre of the crate field is
// tripped by the opening drop itself: a crate toppling off the stack slid to (1.91, -1.45) and
// won the run before the warden moved.
export const SEAL = { half: 1.35, x: 4.0, z: -2.4 } as const;

/** An axis-aligned solid box, in world space, for the scene to hand to the physics backend. */
export interface ISolidBox {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface IVaultRoom {
  readonly object: Group;
  readonly solids: readonly ISolidBox[];
  /** The seal's own group, so the scene can pulse it and a scenario can ask if it is on screen. */
  readonly seal: Object3D;
  readonly setSealLit: (lit: boolean) => void;
}

export function createVaultRoom(): IVaultRoom {
  const root = new Group();
  root.name = "vault-room";
  const solids: ISolidBox[] = [];

  const outerX = VAULT.halfX + VAULT.wallThickness;
  const outerZ = VAULT.halfZ + VAULT.wallThickness;

  const floor = new Mesh(worldGridUVs(new BoxGeometry(outerX * 2, 0.6, outerZ * 2)), floorMaterial);
  floor.position.y = -0.3;
  floor.receiveShadow = true;
  root.add(floor);
  solids.push({ depth: outerZ * 2, height: 0.6, width: outerX * 2, x: 0, y: -0.3, z: 0 });

  // The near wall is a low rail so it cannot hide the player or pushed crates.
  for (const [dx, dz] of [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ] as const) {
    const width = dz === 0 ? VAULT.wallThickness : outerX * 2;
    const depth = dz === 0 ? outerZ * 2 : VAULT.wallThickness;
    const x = dx * (VAULT.halfX + VAULT.wallThickness / 2);
    const z = dz * (VAULT.halfZ + VAULT.wallThickness / 2);
    const height = dz === 1 ? 0.8 : VAULT.wallHeight;
    const wall = new Mesh(worldGridUVs(new BoxGeometry(width, height, depth)), wallMaterial);
    wall.position.set(x, height / 2, z);
    wall.castShadow = true;
    wall.receiveShadow = true;
    root.add(wall);
    solids.push({ depth, height: VAULT.wallHeight * 2, width, x, y: VAULT.wallHeight, z });
  }

  // --- the seal --------------------------------------------------------------------------
  const seal = new Group();
  seal.name = "vault-seal";
  seal.position.set(SEAL.x, 0, SEAL.z);
  const rimSpan = SEAL.half * 2 + 0.26;
  for (const [dx, dz] of [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ] as const) {
    const alongX = dz !== 0;
    const kerb = new Mesh(
      worldGridUVs(new BoxGeometry(alongX ? rimSpan : 0.26, 0.15, alongX ? 0.26 : rimSpan)),
      wallMaterial,
    );
    kerb.position.set(dx * (SEAL.half + 0.13), 0.075, dz * (SEAL.half + 0.13));
    seal.add(kerb);
  }
  // Concentric squares, drawn as FRAMES with dark floor showing between them. Three filled nested
  // plates read as one soft gradient; four thin bars per ring read as an inlay, and the gaps are
  // what make the rings legible at all.
  const glowMaterials: MeshBasicMaterial[] = [];
  const plate = new Mesh(
    new BoxGeometry(SEAL.half * 2, 0.02, SEAL.half * 2),
    new MeshBasicMaterial({ color: new Color(palette.accent).multiplyScalar(0.2) }),
  );
  plate.position.y = 0.012;
  seal.add(plate);
  const rings: readonly {
    readonly bar: number;
    readonly brightness: number;
    readonly span: number;
  }[] = [
    { bar: 0.11, brightness: 0.4, span: SEAL.half * 1.82 },
    { bar: 0.1, brightness: 0.58, span: SEAL.half * 1.24 },
    { bar: 0.09, brightness: 0.76, span: SEAL.half * 0.68 },
  ];
  rings.forEach((ring, index) => {
    const material = new MeshBasicMaterial({
      color: new Color(palette.accent).multiplyScalar(ring.brightness),
    });
    glowMaterials.push(material);
    for (const [dx, dz] of [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ] as const) {
      const alongX = dz !== 0;
      const bar = new Mesh(
        new BoxGeometry(alongX ? ring.span : ring.bar, 0.02, alongX ? ring.bar : ring.span),
        material,
      );
      bar.position.set(
        (dx * (ring.span - ring.bar)) / 2,
        0.024 + index * 0.004,
        (dz * (ring.span - ring.bar)) / 2,
      );
      seal.add(bar);
    }
  });
  // The core the rings surround: the brightest thing in the room, and the only part that blooms.
  const coreMaterial = new MeshBasicMaterial({
    color: new Color(palette.accent).multiplyScalar(0.95),
  });
  glowMaterials.push(coreMaterial);
  const core = new Mesh(new BoxGeometry(SEAL.half * 0.42, 0.02, SEAL.half * 0.42), coreMaterial);
  core.position.y = 0.04;
  seal.add(core);
  // A local fill marks the destination from across the room.
  const sealLight = new PointLight(palette.accent, 9, 13, 1.6);
  sealLight.position.set(0, 1.3, 0);
  seal.add(sealLight);
  root.add(seal);

  const baseBrightness = [...rings.map((ring) => ring.brightness), 1.05];
  const setSealLit = (lit: boolean): void => {
    const scale = lit ? 1.9 : 1;
    glowMaterials.forEach((material, index) => {
      material.color
        .copy(new Color(palette.accent))
        .multiplyScalar((baseBrightness[index] ?? 1) * scale);
    });
    sealLight.intensity = lit ? 22 : 9;
  };

  return { object: root, seal, setSealLit, solids };
}
