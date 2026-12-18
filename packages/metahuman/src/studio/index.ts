/**
 * Reads a tagged, uncooked material instance embedded in a local Unreal package.
 * @situation inspect parent and texture paths for a character slot
 * @requires npm i @threenative/metahuman
 * @example const material = readMaterialInstance(await file.arrayBuffer());
 */
export {
  type IMaterialInstance,
  readMaterialInstance,
} from "../../../ueformat/src/material-instance.js";
export { bakeOutfit, dilateStudioMaps, type IStudioBakeSurface, studioUvRaster } from "./bake.js";
export { studioFigure } from "./figure.js";
export { linearPng } from "./linear-png.js";
export { captureAlphaFrame, type IAlphaCaptureRenderer, type IAlphaFrame } from "./capture.js";
export { type StudioMaterialSlot, studioMaterialSlots } from "./material-layout.js";
export { studioLens } from "./optics.js";
export { studioOverrideArray } from "./overrides.js";
export {
  type IStudioLookOverrides,
  type StudioQuality,
  studioBudget,
  studioQualityOptions,
} from "./quality-bridge.js";
export { studioSlotSurface } from "./slot-surface.js";
export { frameStudioCrop, type IStudioBounds, type StudioCrop, studioCrops } from "./view.js";
export { studioAlembic, studioObj, studioVoiceZip } from "./export/export.js";
export { type IStudioAtlas, studioUdimZip } from "./export/material-export.js";
export { studioMeasurements } from "./export/measurement-report.js";
export { readHumanoitProject, writeHumanoitProject } from "./export/project-file.js";
export { type IStudioGlbInput, studioGlb } from "./export/rig-export.js";
