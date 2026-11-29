// Generated for you. The chamber's meshes, built from the tables in `src/level.ts`.
//
// Everything in `solid` becomes a fixed collider (the scene hands it to `buildStaticColliders`),
// so a portal shot and a footstep meet exactly the walls the player sees. The marked panels are
// thin overlays on those walls: drawn, never collided with.
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3 } from "three";
import { BUTTON, type Box, FLOORS, MARKED_PANELS, PIT_FLOOR, WALLS } from "../level.js";
import { floorMaterial, markedMaterial, structureMaterial, worldGridUVs } from "./materials.js";
import { createButton } from "./props.js";

/** The pit bottom reads as a drop: the floor grid, darkened. */
const pitMaterial = new MeshStandardMaterial({ color: 0x24262b, roughness: 0.9 });

export interface IChamber {
  /** Floors and walls: what blocks feet and portal shots. */
  readonly solid: Group;
  /** Marked panels and the button: drawn, not collided with. */
  readonly dressing: Group;
  readonly button: ReturnType<typeof createButton>;
}

export function createChamber(): IChamber {
  const solid = new Group();
  solid.name = "chamber-solid";
  const dressing = new Group();
  dressing.name = "chamber-dressing";
  const block = ([x, y, z, width, height, depth]: Box, material: MeshStandardMaterial): void => {
    const geometry = new BoxGeometry(width, height, depth);
    geometry.translate(x, y, z);
    const mesh = new Mesh(worldGridUVs(geometry), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    solid.add(mesh);
  };
  for (const floor of FLOORS) block(floor, floorMaterial);
  block(PIT_FLOOR, pitMaterial);
  for (const wall of WALLS) block(wall, structureMaterial);

  // Each marked panel: a plane one centimetre proud of its surface, facing out along its normal.
  const normal = new Vector3();
  for (const panel of MARKED_PANELS) {
    normal.set(...panel.normal);
    const geometry = new PlaneGeometry(panel.width, panel.height);
    if (normal.y > 0.5) geometry.rotateX(-Math.PI / 2);
    else geometry.rotateY(Math.atan2(normal.x, normal.z));
    geometry.translate(
      panel.x + normal.x * 0.005,
      panel.y + normal.y * 0.005,
      panel.z + normal.z * 0.005,
    );
    const mesh = new Mesh(worldGridUVs(geometry), markedMaterial);
    mesh.name = `marked-${panel.id}`;
    mesh.receiveShadow = true;
    dressing.add(mesh);
  }
  const button = createButton(BUTTON.radius);
  button.root.position.set(BUTTON.x, 0, BUTTON.z);
  dressing.add(button.root);
  return { solid, dressing, button };
}
