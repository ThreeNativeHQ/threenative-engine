/**
 * Bake a tailored wardrobe preset in neutral body space with editable size and finishes.
 * @requires npm i @threenative/metahuman
 * @situation fit a wardrobe cut and override a material slot without changing its anchors
 * @example const jacket = bakeTailoredGarment("jacket", { ease: 0.016, materials: { shell: { roughness: 0.6 } } });
 */
export { bakeTailoredGarment } from "./bake.js";
/**
 * Bind neutral garment vertices to body triangles and transfer their four strongest skin influences.
 * @requires npm i @threenative/metahuman
 * @situation reproject clothing onto the same body topology after a morph or pose
 * @example const posed = bindGarment(body, garmentPositions).project(posedBodyPositions);
 */
export { bindGarment } from "./bind.js";
/**
 * Wardrobe preset cut dimensions and stable material slots.
 * @requires npm i @threenative/metahuman
 * @situation populate an editable wardrobe preset selector
 * @example const slots = tailoredGarments.motoJacket.slots;
 */
export { tailoredGarments } from "./catalog.js";
/**
 * Six curated After Hours layers in dressing order.
 * @requires npm i @threenative/metahuman
 * @situation start an outfit with a coordinated set of wardrobe presets
 * @example const outfit = wardrobeLooks.Heather.map((id) => bakeTailoredGarment(id));
 */
export { wardrobeLooks } from "./catalog.js";
/**
 * Write wardrobe geometry and top-four body weights into a self-contained skinned GLB.
 * @requires npm i @threenative/metahuman
 * @situation export neutral garments against the game character's skeleton
 * @example const glb = garmentBinder(body, jacket.parts, bones);
 */
export { garmentBinder } from "./export.js";
/**
 * Clip a neutral skin shell at a selected hem and bind it to the posed body.
 * @requires npm i @threenative/metahuman
 * @situation fit thigh-high hosiery without a garment texture or third-party mesh
 * @example const stocking = fittedHosiery(body, 0.68, 0.001);
 */
export { fittedHosiery } from "./hosiery.js";
/**
 * Evaluate the moving convex support envelope at the toes with 189 directions.
 * @requires npm i @threenative/metahuman
 * @situation keep fitted knit clear of toes in a curled pose
 * @example const tip = toeEnvelope(posedToePoints, toeFrame, 0.001).cast(direction);
 */
export { toeEnvelope } from "./hosiery.js";
/**
 * Prepare a topology-local grip falloff with a spring return to rest.
 * @requires npm i @threenative/metahuman
 * @situation pull on a stocking without affecting nearby disconnected folds
 * @example const positions = createHosieryGrip(rest, triangles, hitVertex, 0.12).pull(drag, elapsedSeconds);
 */
export { createHosieryGrip } from "./hosiery.js";
/**
 * Measure knit wale stretch at the ankle independently of hoop stretch.
 * @requires npm i @threenative/metahuman
 * @situation drive stocking compression folds from posed skin
 * @example const wale = ankleStrain(rest, posed, triangles);
 */
export { ankleStrain } from "./hosiery.js";
/**
 * Read a self-contained custom garment GLB and bind its triangles to the wearer's neutral surface.
 * @requires npm i @threenative/metahuman
 * @situation conform a custom clothing model to a morphable character
 * @example const pieces = await importCustomGarmentGlb(body, bytes, { clearance: 0.004 });
 */
export { importCustomGarmentGlb } from "./import.js";
/**
 * Sweep a validated flat jewelry design around an editable elliptical bore.
 * @requires npm i @threenative/metahuman
 * @situation bake a rigid ring or cuff from strips and mitered paths
 * @example const ring = bakeMandrelJewelry(silverJewelry.designs[3], { radius: 0.009 });
 */
export { bakeMandrelJewelry } from "./jewelry.js";
/**
 * Validate the version, fit and draft paths of an accessory package.
 * @requires npm i @threenative/metahuman
 * @situation load an editable humanoit-accessories-1 jewelry package
 * @example const jewelry = validateJewelryPackage(localPackage);
 */
export { validateJewelryPackage } from "./jewelry.js";
/**
 * Four silver mandrel jewelry recipes, including two toe rings and two cuffs.
 * @requires npm i @threenative/metahuman
 * @situation start a jewelry edit from a known silver wardrobe design
 * @example const ring = silverJewelry.designs.find((design) => design.id === "silverRing");
 */
export { silverJewelry } from "./jewelry.js";
/**
 * Build a rigid transform between neutral and posed toe landmark frames.
 * @requires npm i @threenative/metahuman
 * @situation keep a jewelry bore aligned during toe curl
 * @example const ringMotion = toeTracker(neutralToe, posedToe);
 */
export { toeTracker } from "./jewelry.js";
/**
 * Pack contact masks for up to eight worn items into a single-channel atlas.
 * @requires npm i @threenative/metahuman
 * @situation project soft jewelry shadows onto skin using a single sampler
 * @example const masks = jewelryContactAtlas([{ design: ring, matrix: ringWorld }]);
 */
export { jewelryContactAtlas } from "./jewelry.js";
/**
 * Create editable tear and ladder state with room for 128 marks.
 * @requires npm i @threenative/metahuman
 * @situation add and repair hosiery damage marks during play
 * @example const damage = createKnitDamage();
 */
export { createKnitDamage } from "./knit.js";
/**
 * Bake procedural weave and damage into an RGBA8 knit texture.
 * @requires npm i @threenative/metahuman
 * @situation export a knit damage pattern without bundled image assets
 * @example const bytes = bakeKnitAtlas(512, 512, damage.marks);
 */
export { bakeKnitAtlas } from "./knit.js";
/**
 * Build owned box-filtered mip levels for a power-of-two knit atlas.
 * @requires npm i @threenative/metahuman
 * @situation prepare procedural damage mips for a GPU array texture
 * @example const levels = knitMipmaps(bytes, 512, 512);
 */
export { knitMipmaps } from "./knit.js";
export type { IGarmentPart } from "./bake.js";
export type { IGarmentBody } from "./bind.js";
export type { GarmentId, IGarmentControls, IGarmentMaterial } from "./catalog.js";
export type { IGarmentBone } from "./export.js";
export type { IGarmentFitOptions } from "./import.js";
export type {
  IJewelryBakeOptions,
  IJewelryDesign,
  IJewelryPackage,
  IJewelryPath,
  IToeFrame,
} from "./jewelry.js";
export type { IKnitMark } from "./knit.js";
/**
 * Fit a wardrobe cut over neutral skin and pose its welded parts on the same body topology.
 * @requires npm i @threenative/metahuman
 * @situation settle a tailored Sand cut against a character and maintain clearance when posed
 * @example const parts = fitTailoredGarment("sandTop", body).pose(posedBodyPositions);
 */
export { fitTailoredGarment } from "./fit.js";
/**
 * Describe editable wardrobe controls, material slots and copyable bake calls.
 * @requires npm i @threenative/metahuman
 * @situation populate a wardrobe editor with preset dimensions and finish overrides
 * @example const controls = describeTailoredGarment("motoJacket");
 */
export { describeTailoredGarment } from "./catalog.js";

export type { IFootwearPose } from "./fit.js";
/**
 * List the Asset Library wardrobe descriptors with grouped fit and material controls.
 * @requires npm i @threenative/metahuman
 * @situation register editable wardrobe metadata with an Asset Library source
 * @example const catalog = wardrobeAssetCatalog();
 */
export { wardrobeAssetCatalog } from "./catalog.js";
