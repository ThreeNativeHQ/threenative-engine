// The arena: a square slab of light grid the fighters circle on, a dark grid plinth under it and
// four corner posts that show the axis turning. Every surface uses the metre-grid materials, so a
// grid square is one metre and the sim's `ARENA_HALF` is the slab's edge.
import { Group, Mesh } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ARENA_HALF } from "../sim/constants.js";
import { floorMaterial, propMaterial, structureMaterial, worldGridUVs } from "./materials.js";

const BEVEL = 0.04;
const SLAB = 0.14;
const PLINTH = 0.6;
const POST = 0.5;
const POST_HEIGHT = 2.4;

function block(
  width: number,
  height: number,
  depth: number,
  position: { x: number; y: number; z: number },
  material: Mesh["material"],
): Mesh {
  const geometry = new RoundedBoxGeometry(width, height, depth, 2, BEVEL);
  geometry.translate(position.x, position.y, position.z);
  const mesh = new Mesh(worldGridUVs(geometry), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createStage(): Group {
  const stage = new Group();
  stage.name = "stage";
  const size = ARENA_HALF * 2 + 1;
  stage.add(
    block(size + 0.6, PLINTH, size + 0.6, { x: 0, y: -SLAB - PLINTH / 2, z: 0 }, structureMaterial),
  );
  stage.add(block(size, SLAB, size, { x: 0, y: -SLAB / 2, z: 0 }, floorMaterial));
  const corner = ARENA_HALF + 0.5 - POST / 2;
  for (const x of [-corner, corner])
    for (const z of [-corner, corner])
      stage.add(block(POST, POST_HEIGHT, POST, { x, y: POST_HEIGHT / 2, z }, propMaterial));
  return stage;
}
