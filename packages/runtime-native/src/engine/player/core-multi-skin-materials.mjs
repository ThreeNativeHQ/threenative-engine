// The owned engine's half of core's multi-skin-materials.ts (PRD-1017): the engine skin shader sums every
// `joints_k`/`weights_k` set in its colour, depth and shadow passes, so enableFullSkin never patches a
// material here, and upstream three's TSL and depth-material imports stay out of the native bundle.
export function patchMultiSkinMaterials() {
  throw new Error("TN_NATIVE_MULTI_SKIN_PATCH: the owned engine skins every JOINTS_n set itself; no material patch exists");
}
