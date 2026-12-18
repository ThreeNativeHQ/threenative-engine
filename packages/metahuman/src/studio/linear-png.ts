import { strToU8, zlibSync } from "fflate";

// Write raw linear texels without a canvas color transform, alpha
// premultiplication or a PNG profile: grayscale, RGB8 and straight-alpha RGBA8.
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let i = index;
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
/**
 * Encodes raw grayscale, RGB8 or straight-alpha RGBA8 pixels as PNG without a canvas or a color profile.
 * @situation write a numerical material map without browser color conversion
 * @requires npm i @threenative/metahuman
 * @example const png = linearPng(rgb, width, height, 3);
 */
export function linearPng(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 3 | 4 = 1,
) {
  if (
    !Number.isSafeInteger(width) ||
    width < 1 ||
    !Number.isSafeInteger(height) ||
    height < 1 ||
    ![1, 3, 4].includes(channels) ||
    pixels.length !== width * height * channels
  )
    throw Error("Invalid linear texture.");
  const stride = width * channels;
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++)
    rows.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const compressed = zlibSync(rows, { level: 4 });
  const out = new Uint8Array(8 + 3 * 12 + 13 + compressed.length);
  const view = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let pos = 8;
  function chunk(name: string, data: Uint8Array) {
    view.setUint32(pos, data.length);
    out.set(strToU8(name), pos + 4);
    out.set(data, pos + 8);
    const end = pos + 8 + data.length;
    let crc = 0xffffffff;
    for (let i = pos + 4; i < end; i++)
      crc = (crc >>> 8) ^ (crcTable[(crc ^ view.getUint8(i)) & 255] as number);
    view.setUint32(end, ~crc);
    pos = end + 4;
  }
  const header = new Uint8Array(13);
  const dimensions = new DataView(header.buffer);
  dimensions.setUint32(0, width);
  dimensions.setUint32(4, height);
  header.set([8, channels === 1 ? 0 : channels === 3 ? 2 : 6], 8);
  chunk("IHDR", header);
  chunk("IDAT", compressed);
  chunk("IEND", new Uint8Array());
  return out;
}
