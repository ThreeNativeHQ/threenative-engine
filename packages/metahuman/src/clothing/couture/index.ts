/**
 * Generate a fitted, gathered suntunic with an eight-gore peplum and suspended cascade.
 * @situation cut a tunic over a neutral MHR body using caller-owned material finishes
 * @requires npm i @threenative/metahuman
 * @example const tunic = createSuntunic(body, { peplumDrop: 0.28, materials: { gold: { metalness: 0.8 } } });
 */
export { createSuntunic } from "./couture.js";
/**
 * Cut a rectangular sunveil with a cylindrical sliding wrap and voxel-coupled train.
 * @situation fit a multilayer shawl and animate it from head, spine and pelvis poses
 * @requires npm i @threenative/metahuman
 * @example const sunveil = createSunveil(body, { longWrap: true }); sunveil.update(pose, 1 / 60);
 */
export { createSunveil } from "./couture.js";
/**
 * Bake soft, area-weighted occlusion from overlapping cloth into a per-vertex attribute.
 * @situation shade a garment under an outer layer without adding material or renderer dependencies
 * @requires npm i @threenative/metahuman
 * @example const occlusion = bakeLayerLight(tunic, [sunveil.mesh]);
 */
export { bakeLayerLight } from "./layer-light.js";
export type {
  CoutureSlot,
  ICoutureBody,
  ICoutureGroup,
  ICoutureMaterial,
  ICoutureMesh,
  ICouturePose,
  ISuntunicOptions,
  ISunveil,
  ISunveilOptions,
} from "./couture.js";
export type { ICoutureLayer, ICoutureSurface } from "./layer-light.js";
export type { IWrapPhysics } from "./shawl-solve.js";
