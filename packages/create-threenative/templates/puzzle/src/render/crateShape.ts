import { BoxGeometry, type BufferGeometry } from "three";
import { worldGridUVs } from "./materials.js";

export const CRATE_SIZE = 0.92;
const geometry = worldGridUVs(new BoxGeometry(CRATE_SIZE, CRATE_SIZE, CRATE_SIZE));

export function crateGeometry(): BufferGeometry {
  return geometry;
}
