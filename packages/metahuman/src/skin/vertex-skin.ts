import { MetaHumanAssetError } from "../errors.js";

/** Largest stored rest-space curvature, in inverse millimetres. */
export const SKIN_CURVATURE_MAX = 1.5;
/** Largest stored tissue thickness, in millimetres; the shader clamps to this same domain. */
export const SKIN_THICKNESS_MAX = 32;

/** One vertex's decoded dermal optics: curvature in mm⁻¹ and thickness in mm. */
export interface ISkinVertexOptics {
  readonly curvature: number;
  readonly thicknessMm: number;
}

function byteOf(value: number, max: number, name: string): number {
  if (!Number.isFinite(value))
    throw new MetaHumanAssetError("TN_MH_NON_FINITE", `skin optics ${name} must be finite`);
  const clamped = Math.max(0, Math.min(max, value));
  return Math.round((clamped / max) * 255);
}

function checkByte(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 255)
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      `skin optics ${name} byte must be an integer in 0..255`,
    );
  return value;
}

/**
 * Encodes one vertex's `(curvature, thickness)` into the two bytes the skin optics attribute
 * carries: byte 0 is curvature 0..1.5 mm⁻¹, byte 1 is thickness 0..32 mm. Out-of-range finite
 * values clamp to that physical domain; a non-finite value throws rather than packing garbage.
 *
 * @situation pack a character mesh's per-vertex curvature and tissue thickness into a two-byte attribute
 * @constraint curvature covers 0..1.5 mm⁻¹ and thickness covers 0..32 mm; non-finite inputs throw TN_MH_NON_FINITE
 * @requires npm i @threenative/metahuman
 * @example const [curvatureByte, thicknessByte] = encodeSkinVertex(0.4, 4);
 */
export function encodeSkinVertex(
  curvature: number,
  thicknessMm: number,
): readonly [number, number] {
  return [
    byteOf(curvature, SKIN_CURVATURE_MAX, "curvature"),
    byteOf(thicknessMm, SKIN_THICKNESS_MAX, "thickness"),
  ];
}

/**
 * Decodes the two packed bytes back into curvature in mm⁻¹ and thickness in mm.
 *
 * @situation read a packed skin optics byte pair back into physical units
 * @constraint both bytes are integers 0..255; anything else throws TN_MH_SCHEMA
 * @requires npm i @threenative/metahuman
 * @example const { curvature, thicknessMm } = decodeSkinVertex(packed[0], packed[1]);
 */
export function decodeSkinVertex(curvatureByte: number, thicknessByte: number): ISkinVertexOptics {
  return {
    curvature: (checkByte(curvatureByte, "curvature") / 255) * SKIN_CURVATURE_MAX,
    thicknessMm: (checkByte(thicknessByte, "thickness") / 255) * SKIN_THICKNESS_MAX,
  };
}

/**
 * Packs one vertex's optics into a tightly interleaved `Uint8Array` of two bytes per vertex, the
 * buffer layout a custom `skinOptics` attribute uploads.
 *
 * @situation build the 2-byte-per-vertex skin optics attribute buffer for a character mesh
 * @constraint the result is exactly `2 × vertices.length` bytes in vertex order
 * @requires npm i @threenative/metahuman
 * @example const packed = packSkinOptics([{ curvature: 0.4, thicknessMm: 4 }]);
 */
export function packSkinOptics(vertices: readonly ISkinVertexOptics[]): Uint8Array {
  const bytes = new Uint8Array(vertices.length * 2);
  for (const [index, vertex] of vertices.entries()) {
    const [curvature, thickness] = encodeSkinVertex(vertex.curvature, vertex.thicknessMm);
    bytes[index * 2] = curvature;
    bytes[index * 2 + 1] = thickness;
  }
  return bytes;
}

/**
 * Decodes a packed 2-byte-per-vertex buffer into the interleaved `(curvature, thicknessMm)` float
 * pairs the shader's `skinOptics` attribute expects.
 *
 * @situation turn the packed skin optics buffer into a Float32 attribute for the dermal material
 * @constraint an odd byte length throws TN_MH_LENGTH; every pair becomes curvature in mm⁻¹ then thickness in mm
 * @requires npm i @threenative/metahuman
 * @example const floats = decodeSkinOptics(packed);
 */
export function decodeSkinOptics(packed: Uint8Array): Float32Array {
  if (packed.length % 2 !== 0)
    throw new MetaHumanAssetError(
      "TN_MH_LENGTH",
      `skin optics buffer has ${packed.length} bytes; expected 2 per vertex`,
    );
  const floats = new Float32Array(packed.length);
  for (let i = 0; i < packed.length; i += 2) {
    const decoded = decodeSkinVertex(packed[i] ?? 0, packed[i + 1] ?? 0);
    floats[i] = decoded.curvature;
    floats[i + 1] = decoded.thicknessMm;
  }
  return floats;
}
