// Generated for you. The battlefield's meshes, built from the table in `src/level.ts`.
// Walls and cover are drawn from the same boxes the sight lines and bullets are traced against.
import { type BufferGeometry, Group, Mesh, PlaneGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { BOXES, COLS, ROWS } from "../level.js";
import { floorMaterial, propMaterial, structureMaterial, worldGridUVs } from "./materials.js";

const BEVEL = 0.03;

function merged(kind: "wall" | "cover"): BufferGeometry | undefined {
  const parts = BOXES.filter((box) => box.kind === kind).map((box) => {
    const geometry = new RoundedBoxGeometry(box.x1 - box.x0, box.height, box.z1 - box.z0, 2, BEVEL);
    geometry.translate((box.x0 + box.x1) / 2, box.height / 2, (box.z0 + box.z1) / 2);
    return worldGridUVs(geometry);
  });
  return parts.length === 0 ? undefined : mergeGeometries(parts);
}

/** Floor, walls and cover. Cover is the one blue thing: the colour of what a unit can use. */
export function createField(): Group {
  const field = new Group();
  field.name = "field";
  const floor = new Mesh(
    worldGridUVs(new PlaneGeometry(COLS + 30, ROWS + 30).rotateX(-Math.PI / 2)),
    floorMaterial,
  );
  floor.receiveShadow = true;
  field.add(floor);
  for (const [kind, material] of [
    ["wall", structureMaterial],
    ["cover", propMaterial],
  ] as const) {
    const geometry = merged(kind);
    if (geometry === undefined) continue;
    const mesh = new Mesh(geometry, material);
    mesh.name = kind;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    field.add(mesh);
  }
  return field;
}
