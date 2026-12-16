import {
  createWaterMesh as coastalMesh,
  oceanLook,
} from "../../../../../packages/terrain/starter/coastal/render/water/ocean.js";
import { waterProofMode } from "./waterProof.js";
export {
  SEA,
  SEA_EXTENT,
  SURFACE,
  createOcean,
} from "../../../../../packages/terrain/starter/coastal/render/water/ocean.js";

// Editor writes must stay local to this preview.
export const OCEAN_LOOK = oceanLook();
export function createWaterMesh(
  ocean: Parameters<typeof coastalMesh>[0],
  data: Parameters<typeof coastalMesh>[1],
) {
  return coastalMesh(ocean, data, { look: OCEAN_LOOK, diagnostics: waterProofMode() });
}
