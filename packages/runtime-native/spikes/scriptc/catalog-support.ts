import type { Material as ScriptwMaterial } from "./bindings.js";
import { Lent, pushAllLent } from "./runtime.js";

export function pushMaterials(materials: ScriptwMaterial[]): void {
  pushAllLent(materials.map((material) => new Lent(material.handle.id, 0, null)));
}
