// Generated for you. This is ordinary Three.js: edit or delete it freely.
//
// Everything the hero collects or stomps, from primitives on the kit's materials: a coin, a red
// gem, a star and the three walkers (a walker, a hopper and a spiked walker). Each is a `Group`
// whose origin is its base or its centre as named below, so the entity that owns it only ever
// moves and spins the group. Colours that mark a role other than "collect" live here, next to the
// figures that wear them, not in `palette.ts`.
import {
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  OctahedronGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";
import { accentMaterial } from "./materials.js";

const std = (color: number, options: { emissive?: number; roughness?: number } = {}) =>
  new MeshStandardMaterial({
    color,
    emissive: options.emissive === undefined ? 0x000000 : color,
    emissiveIntensity: options.emissive ?? 0,
    metalness: 0,
    roughness: options.roughness ?? 0.6,
  });

/** The hero's suit: teal, so the figure reads against the light grid and apart from every walker. */
export const heroMaterial = std(0x169c94, { roughness: 0.5 });

/** One material per role, shared by every copy, so the renderer batches them. */
const GEM = std(0xe0283c, { emissive: 0.25, roughness: 0.25 });
const WALKER = std(0x7a4bc4);
const HOPPER = std(0x8fd14a, { roughness: 0.5 });
const SPIKED = std(0xc8642a, { roughness: 0.55 });
const SPIKE = std(0x3a2a24);
const EYE = new MeshBasicMaterial({ color: 0xffffff });
const PUPIL = new MeshBasicMaterial({ color: 0x20140c });
const HALO = new MeshBasicMaterial({
  color: 0xffc93a,
  depthWrite: false,
  opacity: 0.55,
  transparent: true,
});

/** Swap the skin material on a cloned rig: only skinned meshes change. */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}

function shadowed(mesh: Mesh): Mesh {
  mesh.castShadow = true;
  return mesh;
}

/** A spinning coin, origin at its centre. */
function coin(): Group {
  const group = new Group();
  const disc = shadowed(new Mesh(new CylinderGeometry(0.34, 0.34, 0.08, 18), accentMaterial));
  disc.rotation.x = Math.PI / 2;
  group.add(disc);
  return group;
}

/**
 * A red gem, origin at its centre. It casts no shadow: a sharp-edged octahedron under a high sun
 * throws a hard dark diamond on the block it floats over, which reads as a hole, not a gem.
 */
function gem(): Group {
  const group = new Group();
  const body = new Mesh(new OctahedronGeometry(0.42), GEM);
  body.scale.set(1.2, 1.7, 1.2);
  group.add(body);
  return group;
}

/** A star: a glowing faceted gold body inside a halo ring, origin at its centre. */
function star(): Group {
  const group = new Group();
  const body = shadowed(new Mesh(new IcosahedronGeometry(0.62, 1), accentMaterial));
  body.scale.set(0.85, 1.1, 0.85);
  group.add(body);
  group.add(new Mesh(new TorusGeometry(0.95, 0.04, 6, 32), HALO));
  return group;
}

/** Two eyes, white with a pupil, either side of the snout; `size` is the white's radius. */
function eyes(group: Group, x: number, y: number, z: number, size: number): void {
  for (const side of [-1, 1]) {
    const eye = new Mesh(new SphereGeometry(size, 10, 8), EYE);
    eye.position.set(x * side, y, z);
    group.add(eye);
    const pupil = new Mesh(new SphereGeometry(size * 0.5, 8, 6), PUPIL);
    pupil.position.set(x * side, y - size * 0.1, z - size * 0.8);
    group.add(pupil);
  }
}

/** The walker: a round body with two horns, origin at its feet, facing -Z. */
function walker(): Group {
  const group = new Group();
  const body = shadowed(new Mesh(new SphereGeometry(0.55, 20, 14), WALKER));
  body.position.y = 0.62;
  body.scale.set(1, 0.85, 1);
  group.add(body);
  eyes(group, 0.19, 0.82, -0.44, 0.11);
  for (const side of [-1, 1]) {
    const horn = shadowed(new Mesh(new ConeGeometry(0.08, 0.28, 8), WALKER));
    horn.position.set(0.28 * side, 1.12, -0.05);
    horn.rotation.z = -0.4 * side;
    group.add(horn);
  }
  return group;
}

/** The hopper: a squat bouncer with eyes on top, origin at its feet. */
function hopper(): Group {
  const group = new Group();
  const body = shadowed(new Mesh(new SphereGeometry(0.5, 18, 12), HOPPER));
  body.position.y = 0.5;
  body.scale.set(1.05, 0.82, 1);
  group.add(body);
  eyes(group, 0.2, 0.92, -0.18, 0.15);
  return group;
}

/**
 * The spiked walker: a low dome bristling with dark cones, origin at its feet. The cones are the
 * group named `spikes`, which its telegraph raises.
 */
function spiked(): Group {
  const group = new Group();
  const shell = shadowed(
    new Mesh(new SphereGeometry(0.72, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), SPIKED),
  );
  shell.position.y = 0.22;
  shell.scale.set(1, 0.85, 1.1);
  group.add(shell);
  const spikes = new Group();
  spikes.name = "spikes";
  spikes.position.y = 0.22;
  const spike = new ConeGeometry(0.09, 0.42, 6);
  for (let i = 0; i < 9; i += 1) {
    // One on top, then a ring of eight leaning out.
    const tip = shadowed(new Mesh(spike, SPIKE));
    const angle = (i / 8) * Math.PI * 2;
    const lean = i === 8 ? 0 : 0.75;
    tip.position.set(
      Math.sin(angle) * lean * 0.6,
      i === 8 ? 0.72 : 0.5,
      Math.cos(angle) * lean * 0.66,
    );
    tip.rotation.set(Math.cos(angle) * lean, 0, -Math.sin(angle) * lean);
    spikes.add(tip);
  }
  group.add(spikes);
  const head = shadowed(new Mesh(new SphereGeometry(0.27, 14, 10), SPIKED));
  head.position.set(0, 0.36, -0.78);
  group.add(head);
  eyes(group, 0.12, 0.46, -0.98, 0.075);
  return group;
}

// Each model is built once and every copy clones it, which shares the geometry and materials.
// The renderer batches meshes that share both, so forty coins become one instanced draw.
function shared(build: () => Group): () => Group {
  let model: Group | undefined;
  return () => {
    model ??= build();
    return model.clone();
  };
}

export const coinModel = shared(coin);
export const gemModel = shared(gem);
export const starModel = shared(star);
export const walkerModel = shared(walker);
export const hopperModel = shared(hopper);
export const spikedModel = shared(spiked);
