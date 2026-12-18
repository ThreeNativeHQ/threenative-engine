/**
 * `@threenative/metahuman/dna` — pure-ESM DNA 2.5 codec, Creator `.body`/`.face` state
 * interchange, LOD transfer, eye-shell fitting and body identity helpers.
 *
 * Inputs and outputs stay in raw DNA units: centimetres, degrees, Y-up/+Z-forward, big-endian
 * DNA layers and little-endian Creator state records. No Node-only dependency is used so the
 * same module runs in a browser worker and in the native runtime host.
 */
import { MetaHumanAssetError } from "../errors.js";
import { fixedIdentity } from "./compatibility.js";
import {
  type IDnaDescriptor,
  type IDnaLayer,
  Reader,
  assemble,
  descriptor,
  directory,
  encodeDescriptorDocument,
  equalBytes,
  fileBytes,
  requireDNA,
  writeDescriptor,
} from "./format.js";
import {
  type DnaBodyVariant,
  type IDnaBodyArchive,
  type IDnaGeometryMesh,
  type IDnaSkin,
  readGeometry,
  writeGeometry,
} from "./geometry.js";
import { compatiblePosedRBF } from "./rbf.js";
import {
  type IBehaviorRegressionMap,
  type IDefinitionArchive,
  type IDnaDefinition,
  checkBehavior as checkBodyBehavior,
  parseDefinition,
  readDefinition,
  writeBehavior,
  writeDefinition,
} from "./rig.js";

export interface IBodyDnaBehaviorArchive {
  readonly template: Uint8Array;
  readonly regression: IBehaviorRegressionMap;
  readonly rbfb: Uint8Array;
  readonly rbfe: Uint8Array;
  readonly jbmd: Uint8Array;
  readonly twsw: Uint8Array;
  readonly mlbh: Uint8Array;
}

export interface IBodyDnaArchive extends IDnaBodyArchive {
  readonly defs: IDefinitionArchive;
  readonly behavior: IBodyDnaBehaviorArchive;
  readonly parts: Readonly<Record<string, number>>;
  readonly descriptorSource: Uint8Array;
}

export interface IBodyDnaSource {
  /** Welded neutral positions in centimetres. */
  readonly restPositions: Float32Array;
  /** Editor rest joints in centimetres. */
  readonly restJoints: Float32Array;
  readonly restRotations: Float32Array;
  readonly skin: IDnaSkin;
}

export interface IBodyDnaEncodeInput {
  readonly name: string;
  readonly variant: DnaBodyVariant;
  readonly globals: Float32Array;
  readonly descriptor?: IDnaDescriptor;
  readonly metadata?: ReadonlyMap<string, string>;
  readonly rig: IBodyDnaSource;
}

export interface IBodyDnaDocument {
  readonly version: "2.5";
  readonly name: string;
  readonly variant: DnaBodyVariant;
  readonly descriptor: IDnaDescriptor;
  readonly definition: IDnaDefinition;
  readonly rig: {
    readonly restJoints: Float32Array;
    readonly restRotations: Float32Array;
  };
  readonly meshes: readonly IDnaGeometryMesh[];
  readonly layers: Map<string, IDnaLayer>;
  readonly fixed: string | null;
}

const BODY_SOLVER_LAYERS = ["mlbh", "rbfb", "rbfe", "jbmd", "twsw"] as const;

/**
 * Assemble a body DNA 2.5 file from a neutral rest pose and 15 body globals. `defn` is written
 * with empty mappings normalized, `geom` computes polygon normals before headless body slicing,
 * and `bhvr` runs the 72-solver behavior regression.
 * @situation export a combined or headless body DNA 2.5 file from a neutral surface and 15 globals
 * @constraint descriptor, definition and geometry layers are validated and the assembled bytes are re-read before returning
 * @requires npm i @threenative/metahuman
 * @example const bytes = encodeBodyDna(input, archive, body);
 */
export function encodeBodyDna(
  input: IBodyDnaEncodeInput,
  archive: IBodyDnaArchive,
  body: Parameters<typeof writeDefinition>[0],
): Uint8Array {
  requireDNA(
    input.variant === "combined" || input.variant === "body",
    "Select a combined or separate body mesh.",
  );
  const descriptorBytes = input.descriptor
    ? encodeDescriptorDocument(
        {
          ...input.descriptor,
          name: input.name,
        },
        input.name,
        input.metadata ?? input.descriptor.meta,
      )
    : writeDescriptor(archive.descriptorSource, input.name, input.metadata ?? new Map(), 4);
  const definitionBytes = writeDefinition(
    body,
    {
      restJoints: input.rig.restJoints,
      restRotations: input.rig.restRotations,
    },
    input.variant === "combined" ? archive.defs.combinedDef : archive.defs.bodyDef,
  );
  const geometryBytes = writeGeometry(
    {
      restPositions: input.rig.restPositions,
      skin: input.rig.skin,
      parents: body.parents,
    },
    archive,
    input.variant,
  );
  const behaviorBytes = writeBehavior(
    archive.behavior.template,
    input.globals,
    archive.behavior.regression,
  );
  const values: Record<string, Uint8Array> = {
    desc: descriptorBytes,
    defn: definitionBytes,
    bhvr: behaviorBytes,
    geom: geometryBytes,
    rbfb: archive.behavior.rbfb,
    rbfe: archive.behavior.rbfe,
    jbmd: archive.behavior.jbmd,
    twsw: archive.behavior.twsw,
    mlbh: archive.behavior.mlbh,
  };
  const bytes = assembleBodyLayers(archive.parts, values);
  const found = directory(bytes);
  descriptor((found.layers.get("desc") as IDnaLayer).payload, 4);
  parseDefinition((found.layers.get("defn") as IDnaLayer).payload, false);
  return bytes;
}

function assembleBodyLayers(
  parts: Readonly<Record<string, number>>,
  values: Readonly<Record<string, Uint8Array>>,
): Uint8Array {
  const orderedParts: Record<string, number> = {};
  const orderedValues: Record<string, Uint8Array> = {};
  for (const key of Object.keys(parts)) {
    const value = values[key];
    requireDNA(value !== undefined, `Missing ${key} layer.`, "TN_MH_DNA_LAYER");
    orderedParts[key] = parts[key] as number;
    orderedValues[key] = value;
  }
  for (const key of Object.keys(values)) {
    if (orderedParts[key] === undefined) {
      requireDNA(false, `Unexpected ${key} layer.`, "TN_MH_DNA_LAYER");
    }
  }
  return assemble(orderedParts, orderedValues);
}

/**
 * Decode a body DNA 2.5 file with the assembly archive + rig it was authored against. Validates
 * layer revisions, solver compatibility (including posed RBF re-basing), behavior layout,
 * geometry topology/UV correspondence and FixedCompatibility hashes.
 * @situation read a body DNA 2.5 file into four LOD meshes, joints, behavior and preserved layers
 * @constraint rejects missing layers, mismatched solver revisions, corrupt offsets and FixedCompatibility mismatch with typed codes
 * @requires npm i @threenative/metahuman
 * @example const doc = decodeBodyDna(bytes, archive, body);
 */
export function decodeBodyDna(
  bytes: Uint8Array | ArrayBuffer,
  archive: IBodyDnaArchive,
  body: Parameters<typeof readDefinition>[0],
): IBodyDnaDocument {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const { layers } = directory(data);
  const descLayer = layers.get("desc");
  const defnLayer = layers.get("defn");
  const geomLayer = layers.get("geom");
  const bhvrLayer = layers.get("bhvr");
  requireDNA(descLayer !== undefined, "Missing body DNA desc layer.", "TN_MH_DNA_LAYER");
  requireDNA(defnLayer !== undefined, "Missing body DNA defn layer.", "TN_MH_DNA_LAYER");
  requireDNA(geomLayer !== undefined, "Missing body DNA geom layer.", "TN_MH_DNA_LAYER");
  requireDNA(bhvrLayer !== undefined, "Missing body DNA bhvr layer.", "TN_MH_DNA_LAYER");
  const desc = descriptor(descLayer.payload, 4);
  const fixed = defnLayer.payload.length === 19828 ? fixedIdentity(layers, archive) : null;
  const rig = readDefinition(
    body,
    defnLayer.payload,
    { combinedDef: archive.defs.combinedDef, bodyDef: archive.defs.bodyDef },
    fixed,
  );
  const variant = rig.variant;
  const definition = parseDefinition(defnLayer.payload, false);
  if (!fixed) {
    for (const key of BODY_SOLVER_LAYERS) {
      const layer = layers.get(key);
      requireDNA(
        layer !== undefined && layer.revision === archive.parts[key],
        "Expected matching MetaHuman body solvers.",
        "TN_MH_DNA_LAYER",
      );
      if (equalBytes(layer.payload, archive.behavior[key])) continue;
      requireDNA(
        variant === "combined" &&
          key === "rbfb" &&
          compatiblePosedRBF(layer.payload, archive.behavior.rbfb),
        "Expected matching MetaHuman body solvers.",
        "TN_MH_DNA_LAYER",
      );
    }
    checkBodyBehavior(bhvrLayer.payload, archive.behavior.template);
  }
  const meshes = readGeometry(geomLayer.payload, archive, variant, fixed !== null);
  return {
    version: "2.5",
    name: desc.name,
    variant,
    descriptor: desc,
    definition,
    rig: { restJoints: rig.restJoints, restRotations: rig.restRotations },
    meshes,
    layers,
    fixed,
  };
}

/**
 * Route a DNA file to `face`, `combined` or `body` from its descriptor LOD count and first mesh
 * point count, before loading either assembly archive.
 * @situation sniff an uploaded MetaHuman DNA file before choosing the face or body assembly archive
 * @constraint validates the desc and geom layers and rejects unsupported LOD or point counts with typed codes
 * @requires npm i @threenative/metahuman
 * @example const kind = await sniffDna(fileOrBytes);
 */
export async function sniffDna(input: unknown): Promise<"face" | "combined" | "body"> {
  const bytes = await fileBytes(input);
  const { layers } = directory(bytes);
  const descLayer = layers.get("desc");
  requireDNA(descLayer !== undefined, "Missing desc layer.", "TN_MH_DNA_LAYER");
  let face = false;
  try {
    descriptor(descLayer.payload, 8);
    face = true;
  } catch (error) {
    if (!(error instanceof MetaHumanAssetError)) throw error;
  }
  if (face) return "face";
  descriptor(descLayer.payload, 4);
  const geomLayer = layers.get("geom");
  requireDNA(geomLayer !== undefined, "Missing geom layer.", "TN_MH_DNA_LAYER");
  const geom = new Reader(geomLayer.payload);
  const lodCount = geom.u32();
  requireDNA(lodCount === 4, "This detail level does not exist.");
  const first = new Reader(geom.take(geom.u32()));
  const points = first.u32();
  requireDNA(
    points === 54412 || points === 30455,
    "Choose a matching MetaHuman body or face DNA file.",
  );
  return points === 54412 ? "combined" : "body";
}

/**
 * Decode a synthetic or authored face DNA 2.5 file into its eight-LOD definition, descriptor,
 * mesh parts and layer payloads.
 * @situation read a face DNA file's neutral parts, normals, skin and layers without an editor
 * @constraint rejects invalid offsets, layers, skeleton sizes and part topology with typed codes
 * @requires npm i @threenative/metahuman
 * @example const doc = decodeFaceDna(bytes);
 */
export { decodeFaceDna } from "./face-dna.js";
/**
 * Encode a face DNA 2.5 file from a definition, parts and preserved non-geometry layers.
 * @situation pack face mesh parts and metadata into a native eight-LOD DNA 2.5 file
 * @constraint definition mesh order and 870-joint skeleton dimensions are validated and the output is re-read before returning
 * @requires npm i @threenative/metahuman
 * @example const bytes = encodeFaceDna({ name, descriptor, definition, parts, layers });
 */
export { encodeFaceDna } from "./face-dna.js";
/**
 * Resolve face parts in the required order: transfer LODs 1-7 from unsnapped LOD 0, fit the eye
 * shell, snap cartilage/eye-shell seams last, then compute polygon normals.
 * @situation build face DNA parts without baking LOD fitting or seam snap order into meshes
 * @constraint lower LOD transfers read an immutable unsnapped LOD 0 snapshot, seam snaps run after fitEyes
 * @requires npm i @threenative/metahuman
 * @example const parts = buildFaceParts({ driverPositions, parts, eyeFit, seamSnaps });
 */
export { buildFaceParts } from "./face-dna.js";
/**
 * Fit the eye shell and tear line to the two eyeball archetypes with Gauss-Newton + Jacobi-CG.
 * @situation fit eye-shell/tear-line meshes to a head's eyeball archetypes in centimetres
 * @constraint locked vertices keep their input positions and tear corners close to zero gap
 * @requires npm i @threenative/metahuman
 * @example fitEyes(template, { 3: eyeRight, 4: eyeLeft, 5: shell, 7: edge });
 */
export { fitEyes } from "./eye-seam-fit.js";
/**
 * Transfer one lower LOD's vertices onto a neutral mesh using barycentric TBN anchors.
 * @situation derive LOD 1-7 positions from a welded LOD 0 neutral surface
 * @constraint rejects a collapsed driver triangle instead of emitting NaN positions
 * @requires npm i @threenative/metahuman
 * @example const positions = transferLod(archive.transfers[1], restPositionsCm);
 */
export { transferLod } from "./geometry.js";
/**
 * Accumulate polygon area normals for a quad/triangle face layout before any index slicing.
 * @situation compute neutral vertex normals in DNA polygon layout before slicing headless body indices
 * @constraint rejects a vertex with no usable area normal
 * @requires npm i @threenative/metahuman
 * @example const normals = polygonNormals(positionsCm, archive.faces[0]);
 */
export { polygonNormals } from "./geometry.js";
/**
 * Reduce the welded 54,412-vertex skin to a lower LOD's 12/8/8/4 influence limits.
 * @situation derive a lower LOD's skin weights from the welded body skin and joint rules
 * @constraint sorts influences by weight, respects the LOD limit and rejects a vertex with no influences
 * @requires npm i @threenative/metahuman
 * @example const skin = reduceSkin(archive, 3, weldedSkin, parents);
 */
export { reduceSkin } from "./geometry.js";
/**
 * Estimate the body control prior from a welded surface with a Cholesky solve.
 * @situation recover body control coordinates from an imported neutral body surface
 * @constraint solves the sparse normal equations with a free vertical translation and clamps raw controls to +-6
 * @requires npm i @threenative/metahuman
 * @example const prior = estimatePrior(basis, positionsCm);
 */
export { estimatePrior } from "./identity.js";
/**
 * Fit a preview-only head from the baseline identity and diffuse joint mismatch over 20 rings.
 * @situation fill a missing head mesh around a separate imported body while keeping body seams fixed
 * @constraint body vertices stay Dirichlet boundaries and only missing head vertices receive diffused residual
 * @requires npm i @threenative/metahuman
 * @example fillHead({ headJoint, baseline, rig, lookup, positions, topology, exact });
 */
export { fillHead } from "./identity.js";
/**
 * Solve a symmetric positive-definite system in place with a lower-triangular Cholesky factor.
 * @situation solve dense SPD normal equations in the identity prior fitter
 * @constraint only the lower triangle of `a` is read and dimensions must match `x`
 * @requires npm i @threenative/metahuman
 * @example solvePositiveDefinite(matrix, rhs);
 */
export { solvePositiveDefinite } from "./identity.js";
/**
 * Identify one of the 18 FixedCompatibility rigs by SHA-256 over its native layers.
 * @situation recognize an older FixedCompatibility body DNA layer bundle before relaxing UV checks
 * @constraint requires every rig layer at the archive revision and hashes their length-prefixed payloads
 * @requires npm i @threenative/metahuman
 * @example const fixed = fixedIdentity(layers, archive);
 */
export { fixedIdentity } from "./compatibility.js";
/**
 * Accept a single rigid change of basis per driver across all 72 posed RBF targets.
 * @situation validate a posed body DNA's `rbfb` layer against the bundled neutral template
 * @constraint every repeated driver shares one unit change quaternion and every target is the transformed neutral sample
 * @requires npm i @threenative/metahuman
 * @example if (compatiblePosedRBF(candidateRbfb, templateRbfb)) accept();
 */
export { compatiblePosedRBF } from "./rbf.js";
/**
 * Write posed target quaternions into an `rbfb` payload after rigid-basis validation.
 * @situation store posed RBF target quaternions in a body DNA layer
 * @constraint the target count must match all 72 solvers and the result must pass compatiblePosedRBF
 * @requires npm i @threenative/metahuman
 * @example writePosedTargets(rbfb, targetQuaternions);
 */
export { writePosedTargets } from "./rbf.js";
/**
 * Read a validated posed behavior layer into 72 RBF drivers and scaled sparse rows.
 * @situation consume a posed body DNA behavior table as metres/radians regression rows
 * @constraint solver count, driver order and pose order must match the template `rbfb`
 * @requires npm i @threenative/metahuman
 * @example const posed = readPosedBehavior({ bhvr, rbfb }, archive.behavior);
 */
export { readPosedBehavior } from "./rbf.js";
/**
 * Convert neutral body quaternions to column-major 3x3 axis matrices for a `.body` record.
 * @situation export a Creator `.body` state from neutral joint rotations
 * @constraint requires all 342 joint quaternions and reads the DNA centimetre layout
 * @requires npm i @threenative/metahuman
 * @example const axes = bodyAxesFromRotations(restRotations);
 */
export { bodyAxesFromRotations } from "./state/body.js";
/**
 * Recover hemisphere-aligned quaternions from Creator `.body` axis matrices.
 * @situation import a Creator `.body` state's bind transforms as neutral quaternions
 * @constraint rejects axis matrices whose determinant is not rotation-sized and aligns each sign to the reference quaternion
 * @requires npm i @threenative/metahuman
 * @example const rotations = bodyRotationsFromAxes(state.axes, referenceRotations);
 */
export { bodyRotationsFromAxes } from "./state/body.js";
/**
 * Normalize a patch quaternion and flip its sign into the reference hemisphere.
 * @situation align Creator `.face` patch quaternions to a reference hemisphere before export
 * @constraint rejects zero-length quaternions with TN_MH_STATE_FORMAT
 * @requires npm i @threenative/metahuman
 * @example const aligned = alignQuaternionHemisphere(patchQuaternion, reference);
 */
export { alignQuaternionHemisphere } from "./state/face.js";
/**
 * Re-emit a Creator `.body` state, returning the exact original bytes when unmodified.
 * @situation export a `.body` state without changing any byte of an untouched record
 * @constraint compares every field dimensionally before deciding to return the original buffer
 * @requires npm i @threenative/metahuman
 * @example const bytes = writeBodyStatePreserving(state, originalBytes);
 */
export { writeBodyStatePreserving } from "./state/body.js";
/**
 * Re-emit a Creator `.face` state, returning the exact original bytes when unmodified.
 * @situation export a `.face` state without changing any byte of an untouched record
 * @constraint compares every patch, marker and normal array before returning the original buffer
 * @requires npm i @threenative/metahuman
 * @example const bytes = writeFaceStatePreserving(state, originalBytes);
 */
export { writeFaceStatePreserving } from "./state/face.js";
/**
 * Compute the concatenated 4-LOD body normals (73,823 vertices) used by Creator `.face` records.
 * @situation recompute `.face` state normals from a body surface and 4-LOD topology
 * @constraint counts must match 54,412/13,575/4,597/1,239 and lower LODs transfer from LOD 0
 * @requires npm i @threenative/metahuman
 * @example const { normals, lods } = bodyNormals(positionsCm, source);
 */
export { bodyNormals } from "./state/normals.js";
/**
 * Read a little-endian Creator `.body` record with strict template dimension guards.
 * @situation decode a `.body` v14/v15 archive into GUI controls, matrices and targets
 * @constraint every matrix, target and attribute is dimension-checked and bounded to the 6 MB state cap
 * @requires npm i @threenative/metahuman
 * @example const state = readBodyState(bytes);
 */
export { readBodyState } from "./state/binary.js";
/**
 * Write a little-endian Creator `.body` record after validating the written bytes.
 * @situation encode a `.body` v14/v15 archive with deterministic Eigen column-major layouts
 * @constraint rejects wrong matrix dimensions, duplicate targets, bad locks and NaN values
 * @requires npm i @threenative/metahuman
 * @example const bytes = writeBodyState(state);
 */
export { writeBodyState } from "./state/binary.js";
/**
 * Read a little-endian Creator `.face` record with strict patch and normal guards.
 * @situation decode a `.face` v2/v3 archive into 22 patches, markers and 4-LOD normals
 * @constraint patch matrices, unit quaternions, unique markers, normal counts and LOD counts are validated
 * @requires npm i @threenative/metahuman
 * @example const state = readFaceState(bytes);
 */
export { readFaceState } from "./state/binary.js";
/**
 * Write a little-endian Creator `.face` record after validating the written bytes.
 * @situation encode a `.face` v2/v3 archive with deterministic patch and normal layouts
 * @constraint rejects duplicate or out-of-range markers, non-unit patch quaternions and wrong dimensions
 * @requires npm i @threenative/metahuman
 * @example const bytes = writeFaceState(state);
 */
export { writeFaceState } from "./state/binary.js";
/**
 * Identify a Creator state buffer as `body` or `face` from its little-endian magic.
 * @situation branch on an uploaded `.body`/`.face` record before decoding it
 * @constraint returns null for short or unknown buffers instead of throwing
 * @requires npm i @threenative/metahuman
 * @example if (stateType(bytes) === "body") readBodyState(bytes);
 */
export { stateType } from "./state/binary.js";

export type { IDnaDirectory, IDnaDescriptor, IDnaLayer } from "./format.js";
export type {
  DnaBodyVariant,
  IDnaBodyArchive,
  IDnaGeometryMesh,
  IDnaPartData,
  IDnaSkin,
  IDnaLodTransfer,
} from "./geometry.js";
export type {
  IBodyRestPose,
  IBodyRigSource,
  IBehaviorRegressionMap,
  IDefinitionArchive,
  IDnaDefinition,
  IDnaMapping,
  IDnaRig,
} from "./rig.js";
export type { IPosedBehavior, IPosedRbfDriver } from "./rbf.js";
export type { IFillHeadInput, IPriorBasis } from "./identity.js";
export type {
  IEyeFitMeshParams,
  IEyeFitPart,
  IEyeFitTemplate,
  IEyePositionSet,
} from "./eye-seam-fit.js";
export type {
  IFaceDnaBuildInput,
  IFaceDnaDocument,
  IFaceDnaEncodeInput,
  IFaceDnaPart,
  IFaceDnaSourcePart,
  IFaceSeamSnap,
} from "./face-dna.js";
export type { IBodyState, IFacePatchState, IFaceState } from "./state/binary.js";
export type { INormalLodSource } from "./state/normals.js";
