/**
 * Maps the thirteen studio surfaces to MetaHuman LODs and shader binding names.
 * @situation bind a studio material surface to its visible MetaHuman meshes
 * @requires npm i @threenative/metahuman
 * @example const bodyBinding = studioMaterialSlots.Body.binding;
 */
export const studioMaterialSlots = {
  LOD0: { lods: [0], binding: "head_shader_shader" },
  LOD1: { lods: [1], binding: "head_LOD1_shader_shader" },
  LOD2: { lods: [2], binding: "head_LOD2_shader_shader" },
  LOD3: { lods: [3], binding: "head_LOD3_shader_shader" },
  LOD4: { lods: [4], binding: "head_LOD4_shader_shader" },
  LOD5to7: { lods: [5, 6, 7], binding: "head_LOD57_shader_shader" },
  EyeLeft: { lods: [0, 1, 2, 3, 4, 5, 6, 7], binding: "eyeLeft_shader_shader" },
  EyeRight: { lods: [0, 1, 2, 3, 4, 5, 6, 7], binding: "eyeRight_shader_shader" },
  EyeShell: { lods: [0, 1, 2, 3, 4], binding: "eyeshell_shader_shader" },
  LacrimalFluid: { lods: [0, 1, 2, 3], binding: "eyeEdge_shader_shader" },
  Teeth: { lods: [0, 1, 2, 3, 4, 5, 6, 7], binding: "Teeth" },
  Eyelashes: {
    lods: [0, 1, 2, 3],
    binding: "eyelashes_shader_shader",
    alternate: { lods: [2, 3], binding: "eyelashes_HiLOD_shader_shader" },
  },
  Body: { lods: [0, 1, 2, 3, 4, 5, 6, 7], binding: "body_shader_shader" },
} as const;

export type StudioMaterialSlot = keyof typeof studioMaterialSlots;
