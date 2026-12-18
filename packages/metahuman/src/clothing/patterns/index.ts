/**
 * 2D garment pattern drafting, knife pleating and CLO3D `.zmod`/`.zfab` import for
 * `@threenative/metahuman/clothing` (PRD-1014).
 *
 * Ported from Humanoit (MIT, (c) 2026 Avetis Zakharyan and Humanoit contributors thanks to the
 * `THIRD_PARTY_NOTICES.md` entry): millimetre quadratic-Bézier pattern panels, a constrained Delaunay
 * sewing mesher, horizontal body sections for 2D-to-3D wrapping, 5-column knife pleats with a 151-pass
 * seated-lap PBD, sharp-crease 4× display subdivision, a pencil-of-planes skirt guide, and the
 * `.zmod`/`.zfab` binary importers.
 */

/**
 * Draft a garment pattern block in millimetres: panels, seams, pins and spacing.
 * @situation start a 2D skirt, shirt, dress or custom garment pattern block
 * @requires npm i @threenative/metahuman
 * @example const skirt = createPattern("skirt");
 */
export { createPattern } from "./pattern.js";
/**
 * Validate an untrusted pattern document, throwing on any malformed panel, seam or pin.
 * @situation reject a malformed garment pattern before meshing or saving it
 * @requires npm i @threenative/metahuman
 * @example validatePattern(pattern);
 */
export { validatePattern } from "./pattern.js";
/**
 * Normalize a pattern into the compact saved schema, filling defaults and clamping ranges.
 * @situation save or reload a garment pattern without transient triangulation data
 * @requires npm i @threenative/metahuman
 * @example const saved = normalizePattern(draft, "skirt", true);
 */
export { normalizePattern } from "./pattern.js";
/**
 * Mesh a pattern's 2D panels into a sewn 3D rest surface with Delaunay-interior triangles and seams.
 * @situation turn drafted 2D garment panels into a sewn cloth mesh for simulation
 * @requires npm i @threenative/metahuman
 * @example const mesh = meshPattern(createPattern("skirt"), { body, frame });
 */
export { meshPattern } from "./mesh.js";
/**
 * Mesh a knife-pleated skirt block with five columns per pleat and its crease list.
 * @situation build a knife-pleated skirt's 5-column pleat mesh with seated-lap support
 * @requires npm i @threenative/metahuman
 * @example const skirt = pleatedMesh(pattern, { body, frame, item });
 */
export { pleatedMesh } from "./pleats.js";
/**
 * Turn knife pleats on or off for a skirt garment, keeping the default pleat dimensions editable.
 * @situation enable knife pleats on a skirt garment
 * @requires npm i @threenative/metahuman
 * @example setPleats(item, true);
 */
export { setPleats } from "./pleated-skirt.js";
/**
 * Replace a skirt garment's pattern with the editable knife-pleated block.
 * @situation give a skirt garment the knife-pleated block
 * @requires npm i @threenative/metahuman
 * @example applyKnifePleats(item);
 */
export { applyKnifePleats } from "./pleated-skirt.js";
/**
 * Signed dihedral angle of the crease across edge `a-b` between `left` and `right`.
 * @situation measure a pleat crease angle from a neutral cloth cut
 * @requires npm i @threenative/metahuman
 * @example const angle = pleatAngle(rest, left, right, a, b);
 */
export { pleatAngle } from "./pleat-physics.js";
/**
 * Append the dihedral crease springs and stitch tacks of a pleated pattern mesh.
 * @situation add pressed crease and stitch-tack springs to a pleated skirt solver
 * @requires npm i @threenative/metahuman
 * @example addPleats(mesh, vertexMap, folds, tacks);
 */
export { addPleats } from "./pleat-physics.js";
/**
 * Project a seated pleated panel onto the lap guide in 151 seated-lap constraint passes.
 * @situation seat a pleated skirt panel over bent legs without knee-driven stretching
 * @requires npm i @threenative/metahuman
 * @example constrainLap(mesh, surfaceTree);
 */
export { constrainLap } from "./seated-pleats.js";
/**
 * Push moving panel vertices clear of the body on a seated lap.
 * @situation keep a seated garment panel from penetrating the lap while it moves
 * @requires npm i @threenative/metahuman
 * @example clearLap(positions, surfaceTree, pinned);
 */
export { clearLap } from "./seated-pleats.js";
/**
 * Build the one-level 4× display subdivision for a cloth state, keeping pleat crease normals sharp.
 * @situation render a pleated cloth mesh with sharp crease normals at 4× display subdivision
 * @requires npm i @threenative/metahuman
 * @example const surface = displayMesh(cloth, pattern);
 */
export { displayMesh } from "./loose-surface.js";
/**
 * Build the solver-ready cloth state for a meshed pattern: pinned mask, thickness and fields.
 * @situation prepare a meshed garment pattern for a cloth solver
 * @requires npm i @threenative/metahuman
 * @example const cloth = patternSurface(mesh, item);
 */
export { patternSurface } from "./loose.js";
/**
 * Measure edge strain and body contact of a displayed pattern solution.
 * @situation read strain and body-contact diagnostics from a garment pattern solution
 * @requires npm i @threenative/metahuman
 * @example measurePattern(cloth, rest, surfaceTree);
 */
export { measurePattern } from "./loose.js";
/**
 * Build the pencil-of-planes skirt guide over a body and its bone index table.
 * @situation guide a pleated skirt's rings so they cannot invert in a deep squat
 * @requires npm i @threenative/metahuman
 * @example const fit = makeFit(body, bones);
 */
export { makeFit } from "./skirt-fit.js";
/**
 * Build the knife-pleated skirt geometry generator over the pencil-of-planes guide.
 * @situation generate a knife-pleated skirt's skinned geometry over a posed body
 * @requires npm i @threenative/metahuman
 * @example const skirt = createSkirt(body); skirt.update(frame, length);
 */
export { createSkirt } from "./skirt.js";
/**
 * Read a CLO3D `.zfab` fabric's physical properties into the normalized fabric schema.
 * @situation import a CLO3D .zfab fabric's physical properties
 * @requires npm i @threenative/metahuman
 * @example const fabric = readZfab(bytes);
 */
export { readZfab } from "./zfab.js";
/**
 * Derive the editable weight, weft, warp, shear, bend and friction preview from a fabric record.
 * @situation show a CLO3D fabric as editable physical sliders
 * @requires npm i @threenative/metahuman
 * @example const sliders = physicalPreview(fabric);
 */
export { physicalPreview } from "./zfab.js";
/**
 * Apply a `.zfab` fabric's physical preview to one garment region, or all with "whole".
 * @situation load a CLO3D .zfab fabric onto a garment region
 * @requires npm i @threenative/metahuman
 * @example applyZfab(item, "whole", bytes);
 */
export { applyZfab } from "./zfab.js";
/**
 * Read a CLO3D `.zmod` modular block as editable 2D patterns, joins and fabrics.
 * @situation import a CLO3D .zmod modular block as editable 2D pattern pieces
 * @requires npm i @threenative/metahuman
 * @example const item = readZmod(bytes);
 */
export { readZmod } from "./zmod.js";
/**
 * Append one imported custom block to another, remapping every panel ID, seam and pin.
 * @situation add a second imported CLO3D block to a custom garment
 * @requires npm i @threenative/metahuman
 * @example appendBlock(item, block);
 */
export { appendBlock } from "./zmod.js";

export type {
  IPattern,
  IPatternElastic,
  IPatternLayout,
  IPatternPanel,
  IPatternPin,
  IPatternPleats,
  IPatternPoint,
  IPatternSeam,
  IPatternSpan,
  PatternKind,
} from "./pattern.js";
export type {
  IArrangedPoint,
  IPatternBody,
  IPatternFitItem,
  IPatternFitSettings,
  IPatternFrame,
  IPatternMeshOptions,
  ISurfaceQuery,
} from "./fit.js";
export type {
  IClothFieldState,
  ILapState,
  IPatternAnchor,
  IPatternMesh,
  IPatternMeshGroup,
  IPatternSeamEntry,
} from "./mesh-types.js";
export type { PleatFold, PleatTack } from "./pleat-physics.js";
export type { IPatternCloth, IPatternClothItem } from "./loose.js";
export type {
  ISkirtBody,
  ISkirtBasis,
  ISkirtBoneIndices,
  ISkirtFit,
  ISkirtFrame,
  ISkirtProfile,
} from "./skirt-fit.js";
export type { ISkirtBodyInput, ISkirtGeometry } from "./skirt.js";
export type {
  IPhysicalPreview,
  IZfabFabric,
  IZfabItem,
  IZfabRegion,
  ZfabCurve,
  ZfabValue,
} from "./zfab.js";
export type { IZmodGarment, IZmodItem, IZmodStats } from "./zmod.js";
export type { ISeatedBody, ISeatedFrame, ISurfaceClosest } from "./seated-pleats.js";
export type { IDisplaySurface } from "./loose-surface.js";
export type { IPleatItem } from "./pleated-skirt.js";

export * from "../couture/index.js";

export * from "../tailored/index.js";
