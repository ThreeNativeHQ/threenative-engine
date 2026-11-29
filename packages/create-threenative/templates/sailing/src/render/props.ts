// Generated for you. Geometry for the sailing kit lives in this file, and ThreeNative does not read
// it. Everything here is a plain primitive on the test-lab materials in `materials.ts`: the hull is
// one extruded outline, the rig is cylinders, and the sails are simulated canvas driven by
// `SoftBody3D`. Change the vessel completely without touching `Ship.ts`; it only reads the node
// named "hull" and the pivot named "rudder".
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  type Material,
  MathUtils,
  Mesh,
  Shape,
  SphereGeometry,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { floorMaterial, propMaterial, structureMaterial, worldGridUVs } from "./materials.js";

/**
 * One sail, authored flat, ready for `SoftBody3D` to put the wind in it.
 *
 * `belliedSail` bakes the belly into the vertices, which is the right answer for a sail that will
 * never move and the wrong one for a sail that will: a baked curve is the same curve in a flat
 * calm and a gale, and this game already shows the player a wind percentage counting down. Cloth
 * gets the belly from the simulation instead, so the canvas fills as the wind rises and goes slack
 * as it dies — which is the one thing the whole passage turns on and the only part of the ship
 * that ever said it.
 *
 * The grid is flat and a good deal finer than `belliedSail`'s: springs are built from the
 * triangles, so the tessellation *is* the cloth's resolution, and six rows of canvas bends like a
 * garage door.
 */
function sailCloth(
  width: number,
  height: number,
  taper: number,
  belly: number,
): { geometry: BufferGeometry; pinned: number[] } {
  // The cloth's own resolution. Springs are built from the triangles, so this grid is how many
  // springs the canvas has: at ten by eight a course bends in four visible facets and reads as a
  // folded card rather than as a sheet of sailcloth. Fourteen by ten still solves in a fraction of
  // a millisecond and gives the belly eight segments to curve through.
  const columns = 14;
  const rows = 10;
  const positions: number[] = [];
  const pinned: number[] = [];
  const at = (u: number, v: number): [number, number, number] => {
    // `taper` narrows the **foot**, which is the difference between a square course and a lateen.
    //
    // The other way round — the way `belliedSail` reads it, because that sail hangs from its
    // centre — puts the narrow end at the head, and the head is the edge bent to the yard: the
    // mizzen came out as a wedge suspended from a point and widening downwards, which is a lateen
    // upside down.
    const spread = MathUtils.lerp(taper, 1, v);
    // The cut carries a belly, and that is what gives the cloth room to move.
    //
    // Springs hold *distances*, so a sail cut dead flat and bent at its head and both clews can
    // only fill by stretching, and the solver answers a stretch with a restoring force: at any
    // stiffness that keeps the canvas its own size, the wind cannot get into it at all. Cutting
    // the belly in gives the interior slack it can spend — the sail deepens as the wind rises and
    // sags back towards its cut as the wind dies, without a single spring leaving its rest length.
    return [
      (u - 0.5) * width * spread,
      (v - 1) * height,
      Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * belly,
    ];
  };
  const push = (u: number, v: number): void => {
    const index = positions.length / 3;
    positions.push(...at(u, v));
    // The head, bent to the yard, and nothing else.
    //
    // Pinning the clews as well is what a set course actually has, and it was tried both ways.
    // Held at three edges the canvas has nowhere to put the wind but into its own slack, and it
    // gathers: the courses came back as lumps balled against the masts rather than as sails. Hung
    // from the head alone the sail swings, which is a motion the springs never resist, and it
    // reads as a square rig running before the wind — which is the passage this game is.
    if (v === 1) pinned.push(index);
  };
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const u0 = column / columns;
      const u1 = (column + 1) / columns;
      const v0 = row / rows;
      const v1 = (row + 1) / rows;
      push(u0, v0);
      push(u1, v0);
      push(u1, v1);
      push(u0, v0);
      push(u1, v1);
      push(u0, v1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.computeVertexNormals();
  return { geometry, pinned };
}

/**
 * Where each sail hangs in the hull's own authored units, and how big it is.
 *
 * The cloth cannot be a child of the hull: `SoftBody3D` detaches itself permanently the moment it
 * is removed from the scene, and `ctx.add` is what attaches it to the renderer, so it lives at the
 * scene root and `Ship` carries each one to its yard every frame. The hull is authored 6 units
 * long and `normaliseToMetres` scales it to 4.6 m, so these are in that same raw space.
 */
export const SHIP_SAILS = [
  // Fore course, bent to the fore yard.
  { belly: 0.5, height: 2.3, pitch: 0, taper: 1, width: 2.4, x: 0, y: 4.95, yaw: 0, z: -1.6 },
  // Main course, bent to the main yard. The deepest cut, because the chase camera looks at it most.
  { belly: 0.7, height: 2.9, pitch: 0, taper: 1, width: 3.1, x: 0, y: 5.75, yaw: 0, z: 0.5 },
] as const;

/** The cloth meshes for `SHIP_SAILS`, in the same order, each on the material the caller owns. */
export function createSails(material: Material): {
  mesh: Mesh;
  pinned: number[];
}[] {
  return SHIP_SAILS.map((sail) => {
    const { geometry, pinned } = sailCloth(sail.width, sail.height, sail.taper, sail.belly);
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.name = "sail-cloth";
    return { mesh, pinned };
  });
}

/**
 * Collects rigid pieces and emits one mesh per material.
 *
 * None of the rig or the headland moves relative to its parent, so baking them costs nothing and
 * keeps the draw-call count under the production budget. The merged mesh gets its grid texture
 * coordinates from world metres, so one grid tile is one metre on every face.
 */
class RigidAssembly {
  readonly #byMaterial = new Map<Material, Mesh[]>();

  add(mesh: Mesh): void {
    const bucket = this.#byMaterial.get(mesh.material as Material);
    if (bucket === undefined) this.#byMaterial.set(mesh.material as Material, [mesh]);
    else bucket.push(mesh);
  }

  attachTo(root: Group): void {
    for (const [material, meshes] of this.#byMaterial) {
      const geometry = mergeGeometries(
        meshes.map((mesh) => {
          mesh.updateMatrix();
          // `mergeGeometries` refuses a mix of indexed and non-indexed inputs.
          const placed = mesh.geometry.clone().applyMatrix4(mesh.matrix);
          const cloned = placed.index === null ? placed : placed.toNonIndexed();
          for (const name of Object.keys(cloned.attributes)) {
            if (name !== "position") cloned.deleteAttribute(name);
          }
          return cloned;
        }),
        false,
      );
      if (geometry === null) throw new Error("mergeGeometries returned null for a rigid part.");
      geometry.computeVertexNormals();
      worldGridUVs(geometry);
      const merged = new Mesh(geometry, material);
      merged.castShadow = meshes[0]?.castShadow ?? true;
      merged.receiveShadow = true;
      root.add(merged);
    }
  }
}

/** Hull outline in the deck plane, bow at +y (turned to -Z below): stern square, pointed stem. */
const HULL_HALF_BEAM = 0.95;
const HULL_HALF_LENGTH = 3;

/**
 * The vessel, oriented to this game's convention: bow at -Z, y = 0 at the design waterline.
 *
 * A hull is one extruded outline, a deck plate sits on it, two masts carry yards, and a masthead
 * vane shows which way the wind blows. The group named "hull" is what `measureHull` reads, and the
 * group named "rudder" is the pivot the helm turns. The masthead vane is named "vane".
 */
export function createHullModel(): Group {
  const ship = new Group();
  const outline = new Shape();
  outline.moveTo(-HULL_HALF_BEAM, -HULL_HALF_LENGTH);
  outline.lineTo(HULL_HALF_BEAM, -HULL_HALF_LENGTH);
  outline.lineTo(HULL_HALF_BEAM, 1.2);
  outline.lineTo(0, HULL_HALF_LENGTH);
  outline.lineTo(-HULL_HALF_BEAM, 1.2);
  outline.closePath();
  const hullGeometry = new ExtrudeGeometry(outline, { bevelEnabled: false, depth: 2.2 });
  // Extrusion runs along +z and the outline's +y is the bow: lay it flat, bow towards -Z.
  hullGeometry.rotateX(-Math.PI / 2);
  hullGeometry.translate(0, -0.5, 0);
  hullGeometry.computeVertexNormals();
  worldGridUVs(hullGeometry);
  const hull = new Mesh(hullGeometry, structureMaterial);
  hull.name = "hull";
  hull.castShadow = true;
  hull.receiveShadow = true;
  ship.add(hull);

  const rigid = new RigidAssembly();
  const deck = new Mesh(new BoxGeometry(1.6, 0.06, 4.6), floorMaterial);
  deck.position.set(0, 1.73, 0.3);
  deck.receiveShadow = true;
  rigid.add(deck);
  const mast = (z: number, top: number): void => {
    const pole = new Mesh(new CylinderGeometry(0.07, 0.09, top, 8), structureMaterial);
    pole.position.set(0, top / 2 + 1.7, z);
    pole.castShadow = true;
    rigid.add(pole);
  };
  mast(-1.6, 3.4);
  mast(0.5, 4.2);
  for (const sail of SHIP_SAILS) {
    const yard = new Mesh(new CylinderGeometry(0.04, 0.04, sail.width, 6), structureMaterial);
    yard.rotation.z = Math.PI / 2;
    yard.position.set(0, sail.y, sail.z);
    yard.castShadow = true;
    rigid.add(yard);
  }
  rigid.attachTo(ship);

  // The blade hangs from the stern post and answers the helm.
  const rudder = new Group();
  rudder.name = "rudder";
  rudder.position.set(0, 0.45, HULL_HALF_LENGTH);
  const blade = new Mesh(new BoxGeometry(0.06, 0.7, 0.5), propMaterial);
  blade.position.set(0, -0.35, 0.25);
  blade.castShadow = true;
  rudder.add(blade);
  ship.add(rudder);

  // The masthead vane: a thin accent bar that points the way the wind blows, so the player reads
  // the wind without the HUD.
  const vane = new Group();
  vane.name = "vane";
  vane.position.set(0, 6.05, 0.5);
  const bar = new Mesh(new BoxGeometry(0.06, 0.06, 0.8), propMaterial);
  bar.position.z = -0.3;
  vane.add(bar);
  ship.add(vane);
  return ship;
}

/** A course mark: an accent float, a pole and a flag, standing about three metres out of the sea. */
export function createBuoy(): Group {
  const buoy = new Group();
  const rigid = new RigidAssembly();
  const body = new Mesh(new CylinderGeometry(0.34, 0.44, 1.1, 12), propMaterial);
  body.position.y = 0.2;
  body.castShadow = true;
  const pole = new Mesh(new CylinderGeometry(0.05, 0.06, 2.6, 6), structureMaterial);
  pole.position.y = 2.05;
  pole.castShadow = true;
  const flag = new Mesh(new BoxGeometry(0.06, 0.5, 0.9), propMaterial);
  flag.position.set(0, 3.05, 0.45);
  flag.castShadow = true;
  for (const part of [body, pole, flag]) rigid.add(part);
  rigid.attachTo(buoy);
  return buoy;
}

/**
 * A headland: a grid beach that meets the water in a ring, and two grid mounds. A skirt that runs
 * out under the surface, so the line where land meets water is a ring the swell runs over.
 */
export function createIsland(): Group {
  const island = new Group();
  const rigid = new RigidAssembly();
  const beach = new Mesh(new CylinderGeometry(3.4, 8.6, 2.8, 30, 1, true), floorMaterial);
  beach.position.y = -0.2;
  beach.scale.z = 0.78;
  beach.receiveShadow = true;
  rigid.add(beach);
  const dune = new Mesh(new CylinderGeometry(3.4, 3.9, 0.9, 30), floorMaterial);
  dune.position.y = 1.25;
  dune.scale.z = 0.78;
  dune.receiveShadow = true;
  rigid.add(dune);
  const headland = new Mesh(new SphereGeometry(3.7, 14, 9), structureMaterial);
  headland.position.set(-1.2, 1.1, -1.1);
  headland.scale.set(1, 0.72, 0.8);
  headland.castShadow = true;
  headland.receiveShadow = true;
  rigid.add(headland);
  const knoll = new Mesh(new SphereGeometry(2.2, 12, 8), structureMaterial);
  knoll.position.set(2.6, 0.95, 1.1);
  knoll.scale.set(1, 0.58, 0.85);
  knoll.castShadow = true;
  rigid.add(knoll);
  rigid.attachTo(island);
  island.position.set(-15, 0, -19);
  return island;
}
