/**
 * Hair groom authoring for ThreeNative: HAI1-HAI5 archive codecs, procedural
 * cuts, depth-tested strand edits, scalp/contact fields and the Ogawa Alembic
 * writer.
 */

/**
 * The 24 stations per strand, 72-float stride and 480 editable guides HAI1-HAI5 shares.
 * @requires npm i @threenative/metahuman
 * @situation size a Float32Array curve buffer or index a guide table for hair authoring
 * @example const stride = hairStride; // 72 floats per 24-station strand
 */
export { N as hairStations, stride as hairStride, guides as hairGuides } from "./curves.js";

/**
 * HAI1-HAI5 binary hair archive magic numbers.
 * @requires npm i @threenative/metahuman
 * @situation branch on which version of a decoded or encoded hair archive a file carries
 * @example if (magic === hairHai5) readStrandArchive(bytes);
 */
export {
  HAI1 as hairHai1,
  HAI2 as hairHai2,
  HAI3 as hairHai3,
  HAI4 as hairHai4,
  HAI5 as hairHai5,
} from "./import.js";

/**
 * Encode and decode fitted wig assets (HAI1-HAI4) and portrait-local strand archives (HAI5).
 * @requires npm i @threenative/metahuman
 * @situation save a solved groom, validate a downloaded hair asset, or read a strand-only HAI5 file
 * @constraint malformed counts, flow maps, coordinates and link indices throw before allocation
 * @example const bytes = encodeAsset(asset); const same = decodeAsset(bytes);
 */
export {
  encodeAsset,
  decodeAsset,
  encodeStrands,
  decodeStrands,
  validateGroomAsset,
} from "./import.js";

/**
 * Procedural hair cuts: silk, bob, waves, coils, tail, braid and cascade, plus styling and followers.
 * @requires npm i @threenative/metahuman
 * @situation generate a starting groom from a cut name, or turn a recipe plus edits into guides and children
 * @example const base = preset("braid"); const styled = style(base, settings("braid"), guideRootPositions(base.src));
 */
export {
  settings,
  preset,
  style,
  children,
  validateGroom,
  knownCut,
  region,
  guideRootPositions,
} from "./curves.js";

/**
 * Seven-ribbon curtain cascade with a thin wisp band.
 * @requires npm i @threenative/metahuman
 * @situation start a layered cascade cut or generate its 480 authored guides directly
 * @example const { src, wispStart } = cascade(480, 24);
 */
export { cascade } from "./cascade.js";

/**
 * Align fiber tangents with the symmetric tangent-tensor flow field.
 * @requires npm i @threenative/metahuman
 * @situation smooth follower strands along their neighbours without flipping signed directions
 * @example alignFlow(fibers, hairStations);
 */
export { alignFlow } from "./line-field.js";

/**
 * Sample a solved groom and group its fibers into editable guide clusters.
 * @requires npm i @threenative/metahuman
 * @situation convert a AnyHair-style solver output into guides, links and optional lock labels
 * @example const grouped = followMesh(solvedGroom, { longLocks: true });
 */
export { followMesh } from "./flow.js";

/**
 * Group flat follower paths around actual representative strands.
 * @requires npm i @threenative/metahuman
 * @situation build editable guides from 480-section fibers while preserving every render path
 * @example const grouped = groupFibers(fibers, renderLockId);
 */
export { groupFibers } from "./flow.js";

/**
 * Estimate the scalp-supported fraction of strand length for the initial hold slider.
 * @requires npm i @threenative/metahuman
 * @situation choose a starter pin/hold value from a fitted groom's geometry
 * @example const hold = rootHold(fibers);
 */
export { rootHold } from "./flow.js";

/**
 * Generate scalp surface fibers from an azimuthal flow chart around the crown.
 * @requires npm i @threenative/metahuman
 * @situation derive 20,000 head-hugging followers from a textured hair cap mesh and flow map
 * @example const surface = surfaceFibers(geo, flowMap, skinRadius); if (surface) use(surface.fibers);
 */
export { surfaceFibers } from "./surface-flow.js";

/**
 * Pack, validate and unpack RGB flow maps for strand direction estimation.
 * @requires npm i @threenative/metahuman
 * @situation store a 1024px grayscale hair-flow map beside HAI3/HAI4 archives
 * @example const map = packFlowMap(image, coords); if (map) unpackFlowMap(map, indices.length);
 */
export { packFlowMap, validFlowMap, unpackFlowMap } from "./flow-map.js";

/**
 * Felzenszwalb 3D EDT wig fitting for hair-only meshes.
 * @requires npm i @threenative/metahuman
 * @situation infer scale/x/y/z/yaw placement for an unmounted wig mesh before fitting it to a head
 * @example const fit = wigFit({ positions, indices }); if (fit) applyWigFit(fit);
 */
export { wigFit } from "./wig-fit.js";

/**
 * Fit a Z-up OBJ or Y-up wig in its authored axis frame.
 * @requires npm i @threenative/metahuman
 * @situation pick the up axis and placement sliders for an imported wig mesh
 * @example const { up, fit } = wigPlacement({ positions, indices }, true);
 */
export { wigPlacement } from "./wig-fit.js";

/**
 * Build the 81x97x89 signed narrow-band body and garment contact field.
 * @requires npm i @threenative/metahuman
 * @situation keep hair and followers outside a dressed torso or collar
 * @example const contact = contactField(surfaces); contact.project(points, 0, 0.006);
 */
export { contactField } from "./contact.js";

/**
 * Wrap a fitted contact byte field with gap and projection queries.
 * @requires npm i @threenative/metahuman
 * @situation reuse a staged contact field without rebuilding it
 * @example const contact = fromContact(bytes); contact.project(points, 0);
 */
export { fromContact } from "./contact.js";

/**
 * Collect visible mesh layers from a Three.js group for contact-field rasterization.
 * @requires npm i @threenative/metahuman
 * @situation gather a dressed character's garment surfaces before building a contact field
 * @example const surfaces = garmentSurfaces(characterRoot);
 */
export { garmentSurfaces } from "./contact.js";

/**
 * Build the 160x96 equirectangular polar scalp skin-radius field.
 * @requires npm i @threenative/metahuman
 * @situation push follower strands onto the fitted scalp after guide displacement
 * @example const scalp = scalpField(body, head); scalp.project(points, 0, 0.002);
 */
export { scalpField } from "./scalp-field.js";

/**
 * Wrap a fitted polar scalp byte field with its projection query.
 * @requires npm i @threenative/metahuman
 * @situation reuse a staged scalp field for strand and card rendering
 * @example const scalp = fromScalp(bytes); scalp.project(points, 0);
 */
export { fromScalp } from "./scalp-field.js";

/**
 * GLSL scalp projection hook shared by strands, cards and the game player.
 * @requires npm i @threenative/metahuman
 * @situation project strand positions onto the fitted scalp in a shader
 * @example const shader = `${scalpProjectionGLSL}\n${headwearGLSL}`;
 */
export { scalpProjectionGLSL } from "./scalp-field.js";

/**
 * Fit the knit beanie cuff plane in the portrait local frame.
 * @requires npm i @threenative/metahuman
 * @situation position the headwear compression cuff for a fitted head
 * @example fitHeadwear(target, { tilt: 0, height: 50, ease: 0 });
 */
export { fitHeadwear } from "./headwear.js";

/**
 * GLSL headwear compression hook limiting hair lift under a cuff.
 * @requires npm i @threenative/metahuman
 * @situation compress strands beneath a beanie or hat opening without editing groom data
 * @example const shader = headwearGLSL;
 */
export { headwearGLSL } from "./headwear.js";

/**
 * Pure TypeScript Ogawa v1 Alembic writer for static Unreal groom .abc files.
 * @requires npm i @threenative/metahuman
 * @situation export guides and render strands to Alembic in UE +X forward / +Z up centimetres
 * @example const abc = exportGroomAlembicBytes(groomBuffers); writeFileSync("groom.abc", abc);
 */
export { exportGroomAlembic, exportGroomAlembicBytes } from "./alembic-export.js";

/**
 * Export the binding scalp mesh as Wavefront OBJ text or a Blob.
 * @requires npm i @threenative/metahuman
 * @situation inspect or attach the scalp mesh that binds an exported groom
 * @example const obj = exportScalpObjText(groomBuffers);
 */
export { exportScalpObj, exportScalpObjText } from "./alembic-export.js";

/**
 * Low-level Ogawa v1 writer for callers building custom Alembic property trees.
 * @requires npm i @threenative/metahuman
 * @situation write custom Ogawa groups, leaves and objects when the static groom writer is not enough
 * @example const writer = new OgawaWriter(); const leaf = writer.leaf("P", 10, 3, bytes, true);
 */
export { OgawaWriter } from "./alembic-export.js";

/**
 * Build a persisted brush edit from picked guide hits.
 * @requires npm i @threenative/metahuman
 * @situation turn a depth-aware brush stroke into Comb/Grab/Puff/Smooth/Cut/Grow/Pin/Tint/Untint data
 * @example const edit = brushEdit("Comb", [[0, 0.75]], 0.5, [0.01, 0, 0]);
 */
export { brushEdit } from "./brush.js";

/**
 * Append a brush edit to a groom recipe in undo order.
 * @requires npm i @threenative/metahuman
 * @situation record a finished brush stroke on a hairstyle recipe
 * @example applyBrushEdit(groom, brushEdit("Puff", [[2, 1]], 0.5));
 */
export { applyBrushEdit } from "./brush.js";

/**
 * Paint signed millimetre root offsets onto guide hits.
 * @requires npm i @threenative/metahuman
 * @situation apply the Roots brush or fill selected guide root lengths
 * @example paintRoots(groom, [[3, 0.5]], 12);
 */
export { paintRoots } from "./brush.js";

/**
 * Sweep a round Cut brush across a frozen fiber projection.
 * @requires npm i @threenative/metahuman
 * @situation cut strands with a round brush while respecting depth and brush radius
 * @example const sweep = cutSweep(projection, start, 24); const hits = sweep(end);
 */
export { cutSweep } from "./brush.js";

/**
 * Build a depth-tested front layer of fiber segments for picking and cutting.
 * @requires npm i @threenative/metahuman
 * @situation occlude far hair behind nearer strands during brush or blade strokes
 * @example const front = hairLayer(projection, true); front.cover?.(0, 0, w, h);
 */
export { hairLayer } from "./lock-picker.js";

/**
 * Pick the closest visible follower of each editable guide under a brush.
 * @requires npm i @threenative/metahuman
 * @situation select depth-aware guide hits for Comb/Grab/Sculpt/Part and pigment brushes
 * @example const hits = pickLocks(projection, end, { size: 52, strength: 80 });
 */
export { pickLocks } from "./lock-picker.js";

/**
 * Sweep a paint brush across a projection, keeping one weight per guide.
 * @requires npm i @threenative/metahuman
 * @situation collect guide hits across a continuous brush stroke
 * @example const sweep = lockSweep(projection, start, ui); const hits = sweep(end);
 */
export { lockSweep } from "./lock-picker.js";

/**
 * Intersect a straight scissors blade with depth-tested fiber segments.
 * @requires npm i @threenative/metahuman
 * @situation compute per-fiber cut stations from a blade path
 * @example const hits = crossings(projection, start, end);
 */
export { crossings } from "./scissors.js";

/**
 * Intersect one blade segment and commit its cuts to a groom recipe.
 * @requires npm i @threenative/metahuman
 * @situation apply a scissors cut stroke in one call
 * @example const cutCount = cutLine(groom, projection, start, end);
 */
export { cutLine } from "./scissors.js";

/**
 * Trace a Sculpt, Part or through-layer stroke into a Shape edit.
 * @requires npm i @threenative/metahuman
 * @situation displace selected guides with view-local falloff and save hundredth-millimetre deltas
 * @example const stroke = sculptStroke(styled, ui, size, hits, camera, root); const edit = stroke(points);
 */
export { sculptStroke } from "./sculpt.js";

/**
 * Trace a visible follower path into a Shape edit with 0.01 mm integer deltas.
 * @requires npm i @threenative/metahuman
 * @situation sculpt or retrace a single visible lock without moving its root
 * @example const stroke = shapeStroke(projection, hits, camera, root)(points); if (stroke) commitShape(groom, stroke);
 */
export { shapeStroke } from "./shape-stroke.js";

/**
 * Merge additive Shape strokes and compact them into one recipe row.
 * @requires npm i @threenative/metahuman
 * @situation persist sequential Shape strokes without crossing a positional brush edit
 * @example commitShape(groom, stroke);
 */
export { commitShape } from "./shape-stroke.js";

/**
 * Convert a Shape stroke into per-guide RGBA delta values for previews.
 * @requires npm i @threenative/metahuman
 * @situation preview lock sculpting before committing it
 * @example const deltas = shapePreviewDelta(stroke, guideCount);
 */
export { shapePreviewDelta } from "./lock-shape.js";

/**
 * Apply a Shape stroke's deltas to cloned guide positions for preview.
 * @requires npm i @threenative/metahuman
 * @situation show a provisional lock-shape result without rebuilding followers
 * @example const previewGuides = applyShapePreview(guides, stroke);
 */
export { applyShapePreview } from "./lock-shape.js";

/**
 * Trace and commit one headless lock-shape stroke.
 * @requires npm i @threenative/metahuman
 * @situation run the lock-shape tool from scripts or tests without a browser canvas
 * @example const stroke = lockShapeStroke(groom, projection, hits, camera, root, points);
 */
export { lockShapeStroke } from "./lock-shape.js";

/**
 * Plan a selection-wide brush change before opening an undo checkpoint.
 * @requires npm i @threenative/metahuman
 * @situation apply Roots/Tint/Untint/Pin to every guide in a section or lock group
 * @example const plan = planSelectionEdit(groom, styled, { zone: 1, tool: "Tint", strength: 80 });
 */
export { planSelectionEdit } from "./paint-selection.js";

/**
 * Apply a selection-wide brush change and return how many guides changed.
 * @requires npm i @threenative/metahuman
 * @situation tint, pin or regrow a whole section or lock group in one call
 * @example const changed = paintSelectedGuides(groom, styled, { tool: "Pin", strength: 90 });
 */
export { paintSelectedGuides } from "./paint-selection.js";

/**
 * Stable per-guide root-length fill variation in [-1, 1].
 * @requires npm i @threenative/metahuman
 * @situation vary root regrowth lengths by guide while keeping fills repeatable
 * @example const mm = shift + rootVariation(id) * spread;
 */
export { rootVariation } from "./paint-selection.js";

/**
 * Identify the cut-list key a follower draws with.
 * @requires npm i @threenative/metahuman
 * @situation map a rendered follower back to its scissors cut row
 * @example const key = fiberKey(base, count, i);
 */
export { fiberKey } from "./trim.js";

/**
 * Merge scissors cut stations into one sparse per-groom cut list.
 * @requires npm i @threenative/metahuman
 * @situation persist repeated blade cuts without lengthening an existing cut
 * @example commitTrim(groom, [[key, 12.5]]);
 */
export { commitTrim } from "./trim.js";

/**
 * Compute the valid source-height cut range in millimetres.
 * @requires npm i @threenative/metahuman
 * @situation constrain the cut-height slider before trimming source curves
 * @example const { min, max } = cutBounds(asset);
 */
export { cutBounds } from "./trim.js";

/**
 * Trim source fibers and matching guides to a recipe end height with per-follicle variation.
 * @requires npm i @threenative/metahuman
 * @situation change a cut height reversibly before styling and follower generation
 * @example const trimmed = cutSource(asset, groom);
 */
export { cutSource } from "./trim.js";

/**
 * Redistribute retained original knots across a fixed 24-station strand.
 * @requires npm i @threenative/metahuman
 * @situation apply scissors cut and lock-refine stagger ends while preserving original station times
 * @example trimFibers(base, { out, ids }, groom);
 */
export { trimFibers } from "./trim.js";

/**
 * Sweep a root-regrowth stroke and invert the hairGrowth smoothstep into signed root offsets.
 * @requires npm i @threenative/metahuman
 * @situation paint regrowth length along a freehand stroke across visible strands
 * @example const sweep = rootLine(projection, start, ui, groom); const hits = sweep(end);
 */
export { rootLine } from "./root-line.js";

/**
 * Clamp a guide's global plus brush root length to metres.
 * @requires npm i @threenative/metahuman
 * @situation read a guide's effective root regrowth length for CPU or GPU sampling
 * @example const metres = rootLength(groom, guideId);
 */
export { rootLength } from "./root-pigment.js";

/**
 * Build per-guide root lengths when painted lengths are active.
 * @requires npm i @threenative/metahuman
 * @situation pass guide regrowth lengths to strand rendering or export
 * @example const lengths = guideRootLengths(groom);
 */
export { guideRootLengths } from "./root-pigment.js";

/**
 * Average guide root lengths onto coverage-card locks.
 * @requires npm i @threenative/metahuman
 * @situation bind card root lengths to the mean of their represented fibers
 * @example const locks = lockRootLengths({ fiberLocks, rig }, fibers, roots);
 */
export { lockRootLengths } from "./root-pigment.js";

/**
 * Pack root dye weight and length into one negative float channel.
 * @requires npm i @threenative/metahuman
 * @situation store sub-millimetre root regrowth lengths beside pigment weights in game packets
 * @example const packed = packDye(0.5, 0.045);
 */
export { packDye } from "./root-pigment.js";

/**
 * Build linear root dye and span lengths in metres for game materials.
 * @requires npm i @threenative/metahuman
 * @situation configure root pigment material uniforms from a groom recipe
 * @example const material = rootMaterial(groom);
 */
export { rootMaterial } from "./root-pigment.js";

/**
 * Sample root-to-tip pigment colours for CPU vertex colours and Alembic export.
 * @requires npm i @threenative/metahuman
 * @situation compute a strand colour at a rest distance with painted root regrowth
 * @example const sample = pigmentSampler(groom, tint); const color = sample(0.5, 0, 0.03, id);
 */
export { pigmentSampler } from "./root-pigment.js";

/**
 * Derive Pin edit weights for the head-supported part of each guide.
 * @requires npm i @threenative/metahuman
 * @situation keep scalp-supported hair in place after a brush or styling change
 * @example const pin = balancePins(styled, 1); if (pin) groom.edits.push(pin);
 */
export { balancePins } from "./balance-pins.js";

/**
 * Read a guide's local width as a percentage multiplier.
 * @requires npm i @threenative/metahuman
 * @situation scale one guide's local thickness without changing source taper
 * @example const factor = guideWidth(groom, 4);
 */
export { guideWidth } from "./guide-width.js";

/**
 * Set or clear guide width percentages, deleting the table when all are 100.
 * @requires npm i @threenative/metahuman
 * @situation apply Guide-Width edits to a groom recipe and reset them cleanly
 * @example setGuideWidth(groom, [0, 4], 120);
 */
export { setGuideWidth } from "./guide-width.js";

/**
 * Pack a guide width percentage into the fractional float bits of a lock ID.
 * @requires npm i @threenative/metahuman
 * @situation pass guide widths through float32 hybrid detail bindings
 * @example const packed = packLockWidth(4, 120);
 */
export { packLockWidth } from "./guide-width.js";

/**
 * Unpack a float32 lock ID back into integer lock and percentage.
 * @requires npm i @threenative/metahuman
 * @situation read a packed hybrid binding's guide width
 * @example const { lock, percent } = unpackLockWidth(packed);
 */
export { unpackLockWidth } from "./guide-width.js";

/**
 * Combine a guide selection with Replace, Add or Remove mode.
 * @requires npm i @threenative/metahuman
 * @situation build lock-group selections from brush or guide picks
 * @example const next = selectGuides(current, [1, 2], "Add");
 */
export { selectGuides } from "./lock-groups.js";

/**
 * Save, update or delete a named lock group on a recipe.
 * @requires npm i @threenative/metahuman
 * @situation persist named guide groups for brushes and selection filters
 * @example writeLockGroup(groom, "Fringe", [1, 2, 4]);
 */
export { writeLockGroup } from "./lock-groups.js";

/**
 * Read the current lock-refinement rows from a recipe.
 * @requires npm i @threenative/metahuman
 * @situation inspect per-guide gather, bend and stagger refinements
 * @example const rows = refinementRows(groom);
 */
export { refinementRows } from "./lock-refine.js";

/**
 * Validate lock-refinement rows against the guide count.
 * @requires npm i @threenative/metahuman
 * @situation reject malformed Refine edits before styling
 * @example if (!validRefinement(rows, hairGuides)) throw new Error("bad refine");
 */
export { validRefinement } from "./lock-refine.js";

/**
 * Set or clear per-guide refinement rows, removing empty edit entries.
 * @requires npm i @threenative/metahuman
 * @situation edit gather, bend smoothing and stagger on selected guides
 * @example setRefinement(groom, [3], [40, null, 10]);
 */
export { setRefinement } from "./lock-refine.js";

/**
 * Apply refinement rows to generated follower positions.
 * @requires npm i @threenative/metahuman
 * @situation gather followers across their guide and soften bends with staggered tips
 * @example refineFollowers(out, ids, styled.out, rows, hairStride);
 */
export { refineFollowers } from "./lock-refine.js";

/**
 * Compute a stable staggered tip station for one cut fiber.
 * @requires npm i @threenative/metahuman
 * @situation vary strand tip lengths deterministically by follicle key
 * @example const end = staggerEnd(out, start, hairStations, key, 15);
 */
export { staggerEnd } from "./lock-refine.js";

/**
 * Plan resetting one category of edits on a guide scope.
 * @requires npm i @threenative/metahuman
 * @situation clear shape, scissors, tint or root edits without touching saved lock groups
 * @example const plan = planEditReset(groom, base, zones, {}, "Cut"); plan.apply(groom);
 */
export { planEditReset } from "./reset-edits.js";

/**
 * Map an edit or tool name to its reset category.
 * @requires npm i @threenative/metahuman
 * @situation group Sculpt/Part/Grab/Scissors/Untint under their reset category
 * @example const kind = resetCategory("Part"); // "Shape"
 */
export { resetCategory } from "./reset-edits.js";

export { resetCategories } from "./reset-edits.js";

export type {
  IHairAsset,
  IHairEdit,
  IHairFit,
  IHairRecipe,
  IHairZone,
  IFlowMap,
  IStrandAsset,
  IGroomBuffers,
  IContactField,
  IScalpField,
  IWigFit,
  IHairGeometry,
  IFiberProjection,
  IHairLayerDepth,
  IBaseGroom,
  IStyledGroom,
} from "./types.js";
export type { HairCut, IPresetResult, ISampledGroom, IChildrenResult } from "./curves.js";
export type { IContactSurface, IScalpBody, IScalpHead } from "./types.js";
export type { IHairHit, IPickUi } from "./lock-picker.js";
export type { IShapeHit, IShapeProjection } from "./shape-stroke.js";
export type { IRootLineHit, IRootLineSweep, IRootLineUi } from "./root-line.js";
export type { IEditResetPlan, IResetKind, IResetScope } from "./reset-edits.js";
export type { ISelectionEditPlan, IPaintSelectionOptions } from "./paint-selection.js";
export type { ISculptHit, ISculptUi, ICameraRig, IRootRig } from "./sculpt.js";
export type { IHeadwearFit, IVector4Target } from "./headwear.js";
export type { IMatrix4Like, IMeshLike } from "./contact.js";
export type { IWigMesh } from "./wig-fit.js";
export type { ISurfaceChart } from "./surface-flow.js";
export type { ITrimFiberBuffers, TrimAsset } from "./trim.js";

/**
 * Bake clustered groom locks, card coverage, view exposure and density from resampled fibers.
 * @requires npm i @threenative/metahuman
 * @situation bake layered hair from 24-point fibers
 * @example const prepared = prepareHairGroom(fibers, { seams });
 */
export { prepareHairGroom } from "./groom/prepare.js";

/**
 * Allocate a groom density texture when a fragment sampler is available.
 * @requires npm i @threenative/metahuman
 * @situation budget volumetric hair shadow on a skin or cloth material
 * @example const shadow = strandShadow(usedSamplers, 16, prepared.optics);
 */
export { strandShadow } from "./groom/optics.js";

/**
 * Draw groom coverage, fringe and fine hairs with editable game-owned materials.
 * @requires npm i @threenative/metahuman
 * @situation render layered groom locks and fine silhouette hairs in three passes
 * @example const hair = new HairGroom3D(prepared, (surface) => createGroomMaterial(surface, look));
 */
export { HairGroom3D } from "./groom/render.js";

/**
 * Compress the displacement and roll of each lock station into an L1 key.
 * @requires npm i @threenative/metahuman
 * @situation encode a sparse groom motion key
 * @example const packet = packLockMotion(motion);
 */
export { packLockMotion } from "./groom/codec.js";

/**
 * Expand a validated L1 groom key into signed translation and roll.
 * @requires npm i @threenative/metahuman
 * @situation decode an L1 groom motion packet
 * @example const motion = unpackLockMotion(packet);
 */
export { unpackLockMotion } from "./groom/codec.js";

/**
 * Dampen a velocity discontinuity across four samples at the join of a motion loop.
 * @requires npm i @threenative/metahuman
 * @situation smooth the join in a groom motion loop
 * @example smoothLockSeam(keys);
 */
export { smoothLockSeam } from "./groom/codec.js";

/**
 * Compute static or kinetic hair contact correction and lateral spread.
 * @requires npm i @threenative/metahuman
 * @situation make loose hair grip or slip across a moving garment
 * @example const contact = lockFriction(sample);
 */
export { lockFriction } from "./groom/friction.js";

/**
 * Refit a dressed contact field and track garment material displacement.
 * @requires npm i @threenative/metahuman
 * @situation track garment motion under a resting hair lock
 * @example const field = createLockField().update(garmentLayers);
 */
export { createLockField } from "./groom/field.js";

/**
 * Solve fixed 60 Hz lock motion with hierarchy, capsule and garment contact.
 * @requires npm i @threenative/metahuman
 * @situation simulate friction and roll on coarse and fine hair locks
 * @example const live = createLockMotion(prepared, { colliders }); live.step(garmentField);
 */
export { createLockMotion } from "./groom/motion.js";

/**
 * Bridge core guide simulation at two 120 Hz substeps to the moving groom frames.
 * @requires npm i @threenative/metahuman
 * @situation drive a groom from core hair strands, wind and body capsules
 * @example const dense = createDenseGroomMotion(prepared, HairStrands3D, { bone, colliders });
 */
export { createDenseGroomMotion } from "./groom/dynamics.js";

/**
 * Pack guide slot indices and signed rest-frame follower offsets into textures.
 * @requires npm i @threenative/metahuman
 * @situation bind fine hair followers to dense guide slots
 * @example const { slotMap, followerOffsets, scale } = packDenseFollowers(prepared);
 */
export { packDenseFollowers } from "./groom/dynamics.js";

export type { IGroomClusterOptions, IGroomLock } from "./groom/cluster.js";
export type { IGroomDensity } from "./groom/optics.js";
export type { PreparedHairGroom } from "./groom/prepare.js";
export type { HairGroomPass, IHairGroomSurface, IHairGroomRenderOptions } from "./groom/render.js";
export type { HairLockKind, ILockFrictionSample } from "./groom/friction.js";
export type { IGroomGarment, ILockField } from "./groom/field.js";
export type { IGroomCapsule, ILockMotionOptions } from "./groom/motion.js";
export type { IDenseGroomOptions } from "./groom/dynamics.js";

/**
 * Convert an indexed hair sculpture to guide and render curves using AnyHair.
 * @requires npm i @threenative/metahuman
 * @situation derive an editable or Alembic-ready groom from a hair cap and optional head barrier
 * @constraint input is +Y-up metres, output is Blender +Z-up metres
 * @example const groom = await solveMeshToGroom(mesh, { head, strandCount: 20000 });
 */
export { solveMeshToGroom } from "./mesh-solve.js";
export type { AnyHairGroom, IAnyHairMesh, IAnyHairOptions } from "./mesh-wire.js";

/**
 * Write the guides and render strands from an AnyHair solve to Ogawa Alembic.
 * @requires npm i @threenative/metahuman
 * @situation export a mesh-to-groom result to Unreal or a DCC
 * @example const bytes = exportAnyHairAlembicBytes(await solveMeshToGroom(mesh));
 */
export { exportAnyHairAlembicBytes } from "./alembic-export.js";

/**
 * Bake four head-local game hair meshes with hard vertex budgets and locked silhouette vertices.
 * @requires npm i @threenative/metahuman
 * @situation bake a fitted groom for projected head sizes on game characters
 * @example const levels = await bakeGameHairLods(prepared);
 */
export { bakeGameHairLods } from "./groom/game.js";

/**
 * Write a little-endian UHP1 portrait archive with sparse quantized keyframes.
 * @requires npm i @threenative/metahuman
 * @situation archive a fitted console portrait groom and its head-local animation
 * @example const archive = writePortraitArchive(prepared, { motion, fps: 30, loop: true });
 */
export { writePortraitArchive } from "./groom/portrait-bake.js";

/**
 * Validate and decode the UHP1 portrait pose, geometry and render data.
 * @requires npm i @threenative/metahuman
 * @situation open a baked portrait groom from a game package
 * @example const pose = readPortraitArchive(bytes);
 */
export { readPortraitArchive } from "./groom/portrait-player.js";

/**
 * Expand a validated portrait pose into three RGBA32F texels per lock station.
 * @requires npm i @threenative/metahuman
 * @situation sample a UHP1 animation on the CPU as a reference for palette compute
 * @example const palette = expandPortraitPalette(pose, elapsedSeconds);
 */
export { expandPortraitPalette } from "./groom/portrait-pose.js";

/**
 * Package the four game GLBs, UHP1 portrait archive and editable lock data into a ZIP.
 * @requires npm i @threenative/metahuman
 * @situation export a fitted groom and its optional animation for a head socket
 * @example const zip = await packageGameHair(prepared, { name: "Swept bob", motion });
 */
export { packageGameHair } from "./groom/package.js";

export type { IGameHairClipOptions } from "./groom/game-clip.js";
export type { IGameHairLod } from "./groom/game.js";
export type { IGameHairPackageOptions } from "./groom/package.js";
export type { IPortraitPose, IPortraitPoseLayout } from "./groom/portrait-pose.js";

/**
 * Upload a UHP1 pose once and expand its palette into a WebGPU RGBA32F texture.
 * @requires npm i @threenative/metahuman
 * @constraint dispatch on the browser WebGPU device used by the draws that sample the texture
 * @situation sample a baked portrait animation once for multiple WebGPU draws
 * @example const palette = await createPortraitPaletteCompute(device, pose); palette.dispatch(elapsedSeconds);
 */
export { createPortraitPaletteCompute } from "./groom/portrait-compute.js";
