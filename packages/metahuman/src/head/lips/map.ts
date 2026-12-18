export const lipMapWidth = 512;
export const lipMapHeight = 256;
export const lipMapSize = lipMapWidth * lipMapHeight * 4;
export type LipMapSource = "photo" | "generated";

/**
 * Encode a 512×256 RGBA8 lip surface chart in the portable lip1 format.
 * @situation store scalar lip material detail without the source photograph
 * @requires npm i @threenative/metahuman
 * @example const encoded = packLipMap(detailChart, "photo");
 */
export function packLipMap(bytes: Uint8Array, source: LipMapSource) {
  if (source !== "photo" && source !== "generated") throw new Error("Invalid lip map source.");
  if (!(bytes instanceof Uint8Array) || bytes.length !== lipMapSize)
    throw new Error("Invalid lip map size. Expected 512×256 RGBA8.");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `lip1:${source}:${btoa(binary)}`;
}

/**
 * Decode a lip1 chart into height, pigment variation, roughness and wetness bytes.
 * @situation read a saved personal lip material chart for a portable material
 * @requires npm i @threenative/metahuman
 * @example const { bytes, source } = unpackLipMap(personalLipMap);
 */
export function unpackLipMap(value: string): { bytes: Uint8Array; source: LipMapSource } {
  if (typeof value !== "string") throw new Error("Invalid lip map.");
  const source = value.startsWith("lip1:photo:")
    ? "photo"
    : value.startsWith("lip1:generated:")
      ? "generated"
      : undefined;
  if (!source) throw new Error("Invalid lip map source.");
  const body = value.slice(6 + source.length);
  if (body.length !== 4 * Math.ceil(lipMapSize / 3)) throw new Error("Invalid lip map size.");
  if (!/[AEIMQUYcgkosw048]=$/.test(body) || /[^A-Za-z0-9+/]/.test(body.slice(0, -1)))
    throw new Error("Invalid lip map encoding.");
  return { bytes: Uint8Array.from(atob(body), (char) => char.charCodeAt(0)), source };
}
