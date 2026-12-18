import { type IEyeFitTemplate, fitEyes } from "./eye-seam-fit.js";
/**
 * Clean-room DNA 2.5 face (head) pack/unpack orchestration.
 *
 * The face layout follows the published OpenRigLogic DNA 2.5 container: an 870-joint,
 * eight-LOD definition, a descriptor declaring eight LODs, and one mesh part per mesh entry.
 * Export transfers LODs 1-7 from the unsnapped LOD 0, runs the eye-shell fit, and snaps
 * cartilage/eye-shell seams last.
 */
import {
  DNA_LAYER_REVISION,
  type IDnaDescriptor,
  type IDnaLayer,
  Reader,
  Writer,
  assemble,
  descriptor,
  directory,
  encodeDescriptorDocument,
  requireDNA,
} from "./format.js";
import {
  type IDnaLodTransfer,
  type IDnaSkin,
  polygonNormals,
  readDnaPart,
  transferLod,
  writeDnaPart,
} from "./geometry.js";
import {
  type IDnaDefinition,
  definitionMeshes,
  definitionNames,
  encodeDefinition,
  parseDefinition,
  resolveMapping,
} from "./rig.js";

export const FACE_JOINT_COUNT = 870;
export const FACE_LOD_COUNT = 8;
export const FACE_LAYER_KEYS = [
  "desc",
  "defn",
  "bhvr",
  "geom",
  "rbfb",
  "rbfe",
  "jbmd",
  "twsw",
  "mlbh",
] as const;

export interface IFaceDnaPart {
  readonly name: string;
  /** Part-local positions in centimetres. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly skin: IDnaSkin;
  /** Big-endian encoded UV layer bytes. */
  readonly uv: Uint8Array;
  /** Big-endian encoded topology layer bytes. */
  readonly topology: Uint8Array;
}

export interface IFaceDnaDocument {
  readonly name: string;
  readonly descriptor: IDnaDescriptor;
  readonly definition: IDnaDefinition;
  readonly parts: readonly IFaceDnaPart[];
  readonly layers: Map<string, IDnaLayer>;
}

export interface IFaceDnaEncodeInput {
  readonly name: string;
  readonly descriptor: IDnaDescriptor;
  readonly definition: IDnaDefinition;
  readonly parts: readonly IFaceDnaPart[];
  /** Non-geometry layers (at least `bhvr`); geometry, definition and descriptor are generated. */
  readonly layers: ReadonlyMap<string, IDnaLayer>;
}

export function decodeFaceDna(bytes: Uint8Array): IFaceDnaDocument {
  const { layers } = directory(bytes);
  const descLayer = layers.get("desc");
  const defnLayer = layers.get("defn");
  const geomLayer = layers.get("geom");
  requireDNA(descLayer !== undefined, "Missing face DNA desc layer.", "TN_MH_DNA_LAYER");
  requireDNA(defnLayer !== undefined, "Missing face DNA defn layer.", "TN_MH_DNA_LAYER");
  requireDNA(geomLayer !== undefined, "Missing face DNA geom layer.", "TN_MH_DNA_LAYER");
  const desc = descriptor(descLayer.payload, FACE_LOD_COUNT);
  const definition = parseDefinition(defnLayer.payload, true);
  const meshes = definitionMeshes(definition);
  const geom = new Reader(geomLayer.payload);
  geom.expect(meshes.length, "mesh");
  const parts: IFaceDnaPart[] = [];
  for (let index = 0; index < meshes.length; index += 1) {
    const name = meshes[index] as string;
    const part = readDnaPart(geom.take(geom.u32()), name, FACE_JOINT_COUNT);
    parts.push({
      name,
      positions: part.positions,
      normals: part.normals,
      skin: part.skin,
      uv: part.uv,
      topology: part.topology,
    });
  }
  geom.done();
  return { name: desc.name, descriptor: desc, definition, parts, layers };
}

export function encodeFaceDna(input: IFaceDnaEncodeInput): Uint8Array {
  const names = definitionNames(input.definition);
  const meshes = definitionMeshes(input.definition);
  requireDNA(names.length === FACE_JOINT_COUNT, "Expected an 870-joint face skeleton.");
  requireDNA(
    resolveMapping(input.definition.levels).length === FACE_LOD_COUNT,
    "Expected all eight face LODs.",
  );
  requireDNA(
    meshes.length === input.parts.length,
    "Face definition meshes do not match supplied parts.",
  );
  const descriptorBytes = encodeDescriptorDocument(input.descriptor, input.name);

  const geom = new Writer();
  geom.u32(input.parts.length);
  for (let index = 0; index < input.parts.length; index += 1) {
    const part = input.parts[index] as IFaceDnaPart;
    requireDNA(
      part.name === (meshes[index] as string),
      "Face part order does not match the definition.",
    );
    requireDNA(
      part.normals.length > 0 && part.normals.length % 3 === 0 && part.normals.length / 3 <= 75000,
      "Invalid face part normal count.",
    );
    const payload = writeDnaPart({
      positions: part.positions,
      normals: part.normals,
      skin: part.skin,
      uv: part.uv,
      topology: part.topology,
    });
    geom.u32(payload.length);
    geom.raw(payload);
  }
  const definitionBytes = encodeDefinition(input.definition);
  parseDefinition(definitionBytes, true);

  const records = new Map<string, { revision: number; payload: Uint8Array }>();
  records.set("desc", { revision: DNA_LAYER_REVISION, payload: descriptorBytes });
  records.set("defn", { revision: DNA_LAYER_REVISION, payload: definitionBytes });
  for (const key of FACE_LAYER_KEYS) {
    if (key === "desc" || key === "defn" || key === "geom") continue;
    const layer = input.layers.get(key);
    if (layer) {
      records.set(key, { revision: layer.revision, payload: layer.payload });
    } else if (key === "bhvr") {
      requireDNA(false, "Missing bhvr layer.", "TN_MH_DNA_LAYER");
    }
  }
  records.set("geom", { revision: DNA_LAYER_REVISION, payload: geom.result() });
  const parts: Record<string, number> = {};
  const values: Record<string, Uint8Array> = {};
  for (const key of FACE_LAYER_KEYS) {
    const record = records.get(key);
    if (!record) continue;
    parts[key] = record.revision;
    values[key] = record.payload;
  }
  const bytes = assemble(parts, values);
  directory(bytes);
  return bytes;
}

export interface IFaceDnaSourcePart {
  readonly name: string;
  /** Explicit positions (LOD 0 or precomputed). */
  readonly positions?: Float32Array;
  /** When present, positions are transferred from the unsnapped LOD 0 driver surface. */
  readonly transfer?: IDnaLodTransfer;
  /** Polygon layout for area-normal computation when `normals` is omitted. */
  readonly polygons?: Int32Array;
  readonly normals?: Float32Array;
  readonly skin: IDnaSkin;
  readonly uv: Uint8Array;
  readonly topology: Uint8Array;
}

export interface IFaceSeamSnap {
  readonly part: number;
  readonly vertex: number;
  readonly targetPart: number;
  readonly targetVertex: number;
}

export interface IFaceDnaBuildInput {
  readonly driverPositions: Float32Array;
  readonly parts: readonly IFaceDnaSourcePart[];
  readonly eyeFit?: {
    readonly template: IEyeFitTemplate;
    /** Eye-fit position index (3, 4, 5, 7) to index in `parts`. */
    readonly slots: Readonly<Record<number, number>>;
  };
  readonly seamSnaps?: readonly IFaceSeamSnap[];
}

/**
 * Resolve a face DNA parts list: lower-LOD transfers read the unsnapped LOD 0 snapshot, then the
 * eye fit runs on LOD 0, then cartilage/eye-shell seams snap last, and finally area normals are
 * computed for every part.
 */
export function buildFaceParts(input: IFaceDnaBuildInput): IFaceDnaPart[] {
  const unsnapped = input.driverPositions.slice();
  const working: {
    name: string;
    positions: Float32Array;
    normals: Float32Array | null;
    polygons: Int32Array | undefined;
    skin: IDnaSkin;
    uv: Uint8Array;
    topology: Uint8Array;
  }[] = input.parts.map((source) => {
    const positions: Float32Array | null = source.transfer
      ? transferLod(source.transfer, unsnapped)
      : source.positions
        ? source.positions.slice()
        : null;
    requireDNA(positions !== null, "Face part has neither positions nor a transfer lattice.");
    return {
      name: source.name,
      positions,
      normals: source.normals ? source.normals.slice() : null,
      polygons: source.polygons,
      skin: source.skin,
      uv: source.uv,
      topology: source.topology,
    };
  });
  if (input.eyeFit) {
    const positions: Record<number, Float32Array | undefined> = {};
    for (const key of Object.keys(input.eyeFit.slots)) {
      const slot = Number(key);
      const partIndex = input.eyeFit.slots[slot] as number;
      const part = working[partIndex];
      requireDNA(part !== undefined, "Eye fit slot references a missing face part.");
      positions[slot] = part.positions;
    }
    fitEyes(input.eyeFit.template, positions);
  }
  if (input.seamSnaps) {
    for (const snap of input.seamSnaps) {
      const source = working[snap.part];
      const target = working[snap.targetPart];
      requireDNA(
        source !== undefined && target !== undefined,
        "Seam snap references a missing face part.",
      );
      requireDNA(
        snap.vertex >= 0 &&
          3 * snap.vertex + 2 < source.positions.length &&
          snap.targetVertex >= 0 &&
          3 * snap.targetVertex + 2 < target.positions.length,
        "Seam snap vertex out of range.",
      );
      for (let axis = 0; axis < 3; axis += 1) {
        source.positions[3 * snap.vertex + axis] = target.positions[
          3 * snap.targetVertex + axis
        ] as number;
      }
    }
  }
  return working.map((part) => {
    let normals: Float32Array;
    if (part.normals !== null) {
      normals = part.normals;
    } else {
      const polygons = part.polygons;
      requireDNA(
        polygons !== undefined,
        `Face part ${part.name} has no normals or polygon layout.`,
      );
      normals = polygonNormals(part.positions, polygons);
    }
    return {
      name: part.name,
      positions: part.positions,
      normals,
      skin: part.skin,
      uv: part.uv,
      topology: part.topology,
    };
  });
}
