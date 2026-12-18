/**
 * Rig export helpers: exact four-weight QP reduction, multi-weight layout, sparse GLB compaction
 * and the 51-ARKit `ARK1` shape archive. Part of `@threenative/metahuman/rig`.
 */

/**
 * Solves the constrained four-influence skin weight QP over the probability simplex.
 * @situation reduce a vertex with more than four authored skin influences to the exact best four
 * @constraint only supports of size one through four are considered and n must fit the weights workspace
 * @requires npm i @threenative/metahuman
 * @example const weights = bestFour(gram, 5);
 */
export { bestFour } from "./reduce.js";
/**
 * Fits facial vertex influences across animated poses and keeps the exact best four.
 * @situation reduce facial skin weights to four influences on an exported game rig
 * @constraint neck-seam body influences carry the 250 regularisation penalty and every returned row has at most four finite weights
 * @requires npm i @threenative/metahuman
 * @example const result = await reduceWeights({ vertices, influences, poseWorld, poseCount, bodyBoneCount, reference });
 */
export { reduceWeights } from "./reduce.js";
/**
 * Builds the multi-weight skin layout that budgets each facial branch to its body ancestor.
 * @situation export a body + face rig with `JOINTS_0..N` / `WEIGHTS_0..N` attribute sets
 * @constraint every facial branch stays within its body ancestor's weight budget and invalid vertex rows throw
 * @requires npm i @threenative/metahuman
 * @example const layout = multiWeightLayout({ parents, bodyBoneCount, skin, full, anchorVertexCount, headVertexCount });
 */
export { multiWeightLayout } from "./multi.js";
/**
 * Splits and validates a binary glTF container into its JSON and binary chunks.
 * @situation read the JSON and binary chunks of a GLB rig export
 * @constraint malformed headers, versions, lengths, chunk types or trailing bytes throw
 * @requires npm i @threenative/metahuman
 * @example const { json, bin } = chunks(glbBytes);
 */
export { chunks } from "./sparse.js";
/**
 * Writes a GLB container from JSON and binary chunks with four-byte alignment.
 * @situation write a compacted rig GLB with aligned JSON and binary chunks
 * @constraint both chunks are padded to a four-byte multiple and the header length matches the output
 * @requires npm i @threenative/metahuman
 * @example const glb = writeGlb(json, bin);
 */
export { writeGlb } from "./sparse.js";
/**
 * Compacts a rig GLB: hoists skinned roots, writes sparse morph targets and aliases identical clocks.
 * @situation shrink a rig GLB whose morph targets and animation clocks carry redundant data
 * @constraint animation samples are never resampled and every nonzero morph component is preserved
 * @requires npm i @threenative/metahuman
 * @example const compact = compactGlb(glbBytes);
 */
export { compactGlb } from "./sparse.js";
/**
 * The 51 ARKit expression poses packed into the `ARK1` archive.
 * @situation inspect or iterate the 51 ARKit poses a baked facial shape archive carries
 * @constraint the list always contains 51 distinct poses and never `mouthClose`
 * @requires npm i @threenative/metahuman
 * @example const names = poses.map((pose) => pose.name);
 */
export { poses } from "./morphs.js";
/**
 * Builds a raw-control vector from one sparse ARKit channel map.
 * @situation drive one ARKit expression pose from named faceboard channels
 * @constraint an unknown channel name throws instead of posing nothing
 * @requires npm i @threenative/metahuman
 * @example const raw = poseRaw(head.rawControls, { jawOpen: 1 });
 */
export { poseRaw } from "./morphs.js";
/**
 * Fits the 51 ARKit deltas against a head and returns the gzipped `ARK1` archive.
 * @situation bake the 51-ARKit expression shape archive for a MetaHuman rig export
 * @constraint every fitted pose has a finite peak between 1e-6 and 0.4 metres or the bake throws
 * @requires npm i @threenative/metahuman
 * @example const bytes = await fittedShapes(head, settings, progress);
 */
export { fittedShapes } from "./morphs.js";
/**
 * Fits the 51 ARKit deltas into shared uncompressed views.
 * @situation export a game character with 51 blendshapes without writing a gzipped archive
 * @constraint the returned deltas are views into one shared buffer and must not be mutated
 * @requires npm i @threenative/metahuman
 * @example const shapes = await transientShapes(head, settings);
 */
export { transientShapes } from "./morphs.js";
/**
 * Decodes and validates a gzipped `ARK1` expression shape archive.
 * @situation load a baked 51-ARKit expression shape archive into a rig
 * @constraint incompatible tags, versions, counts, strides, lengths or deltas past 0.4 m throw
 * @requires npm i @threenative/metahuman
 * @example const shapes = decodeShapes(archiveBytes);
 */
export { decodeShapes } from "./morphs.js";
export type {
  ArkPreviewPose,
  ArkProgress,
  IArkPose,
  IArkShapeHead,
  IDecodedShape,
} from "./morphs.js";
export type {
  IReduceWeightsInput,
  IReduceWeightsResult,
  IWeightMetric,
  WeightInfluence,
} from "./reduce.js";
export type {
  IMultiWeightGeometry,
  IMultiWeightLayout,
  IMultiWeightLayoutInput,
  IMultiWeightSkinSource,
} from "./multi.js";
export type {
  IGlbAccessor,
  IGlbBufferView,
  IGlbChunks,
  IGlbJson,
  IGlbNode,
  IGlbScene,
} from "./sparse.js";
export { alignFaceBind } from "./alignment.js";
export { bodyMotionBasis, fitBodyWeights } from "./body-fit.js";
export { joinRig } from "./combined.js";
export type { ICombinedRig, ICombinedRigInput, IRigMeshPart } from "./combined.js";
export { reduceGameRig } from "./game.js";
export type { GameMotionSamples } from "./game.js";
export { portableTangents, shapeNormals } from "./surface.js";
export { facialTransfer } from "./transfer.js";
export * from "./posing/index.js";
