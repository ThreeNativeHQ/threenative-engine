import {
  DataArrayTexture,
  LinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from "three";

/**
 * Wraps 8-bit RGBA overrides in a single up-to-8K texture array per material channel.
 * @situation keep custom character textures within the fragment sampler budget
 * @requires npm i @threenative/metahuman
 * @example const normalOverrides = studioOverrideArray(packedRgba, width, height, layers);
 */
export function studioOverrideArray(
  data: Uint8Array,
  width: number,
  height: number,
  layers: number,
  srgb = false,
): DataArrayTexture {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192) ||
    !Number.isInteger(layers) ||
    layers < 1 ||
    layers > 256 ||
    data.length !== width * height * layers * 4
  ) {
    throw new Error("Invalid RGBA studio override atlas");
  }
  const texture = new DataArrayTexture(data, width, height, layers);
  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.minFilter = texture.magFilter = LinearFilter;
  if (srgb) texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
