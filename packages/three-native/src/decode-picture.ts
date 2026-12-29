/** What names a colour space in a file of another kind than JPEG, PNG and WebP: AVIF's box, or an ICC profile. */
const COLOUR_SPACE = /ICC_PROFILE|ICCP|iCCP|gAMA|cHRM|cICP|colr/u;
/** Enough for most headers. A JPEG's profile may follow a 64 KB thumbnail. */
const HEADS = [1 << 12, 1 << 17];

const name = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + length));

function jpegNamesColourSpace(head: Uint8Array): boolean | undefined {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  for (let at = 2; at + 15 <= head.length; at += 2 + view.getUint16(at + 2)) {
    // The pixels start.
    if (head[at] !== 0xff || head[at + 1] === 0xda) return false;
    if (head[at + 1] === 0xe2 && name(head, at + 4, 11) === "ICC_PROFILE") return true;
  }
  return undefined;
}

function pngNamesColourSpace(head: Uint8Array): boolean | undefined {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  for (let at = 8; at + 8 <= head.length; at += 12 + view.getUint32(at)) {
    const chunk = name(head, at + 4, 4);
    if (/^(?:iCCP|gAMA|cHRM|cICP)$/u.test(chunk)) return true;
    if (chunk === "IDAT") return false;
  }
  return undefined;
}

/** Whether the header names a colour space. It reads the headers of the parts and no pixels. Undefined: `head` ends too early. */
function namesColourSpace(head: Uint8Array): boolean | undefined {
  if (head[0] === 0xff && head[1] === 0xd8) return jpegNamesColourSpace(head);
  if (name(head, 1, 3) === "PNG") return pngNamesColourSpace(head);
  // The extended header has one bit for a profile. The two simple kinds have no place for one.
  if (name(head, 0, 4) === "RIFF" && name(head, 8, 4) === "WEBP" && head.length > 20)
    return name(head, 12, 4) === "VP8X" && ((head[20] ?? 0) & 0x20) !== 0;
  return undefined;
}

/** Whether the header says that no pixel can be clear. A header that ends too early says nothing, so it is false. */
function opaque(head: Uint8Array): boolean {
  if (head[0] === 0xff && head[1] === 0xd8) return true;
  if (name(head, 1, 3) === "PNG") {
    if (((head[25] ?? 4) & 4) !== 0) return false;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    for (let at = 8; at + 8 <= head.length; at += 12 + view.getUint32(at)) {
      const chunk = name(head, at + 4, 4);
      if (chunk === "tRNS" || chunk === "IDAT") return chunk === "IDAT";
    }
    return false;
  }
  if (name(head, 0, 4) !== "RIFF" || name(head, 8, 4) !== "WEBP" || head.length < 25) return false;
  const kind = name(head, 12, 4);
  if (kind === "VP8X") return ((head[20] ?? 0) & 0x10) === 0;
  return kind === "VP8 " || (kind === "VP8L" && ((head[24] ?? 0) & 0x10) === 0);
}

/**
 * The browser's decoder with three's rule for textures: the file's own numbers, no colour conversion.
 * Chrome copies the pixels of a picture that asks for that a second time on the page's own thread, 3 to 5 ms for
 * 2048x2048. A file that names no colour space has nothing to convert, so it does not ask.
 * `premultiplyAlpha: "none"` costs the same copy, and a picture without alpha has nothing to multiply.
 * A Blob from the network stays outside the page's memory: only its header comes in.
 */
export async function decodePicture(
  picture: Uint8Array<ArrayBuffer> | Blob,
  type: string,
  options: ImageBitmapOptions = {},
): Promise<ImageBitmap> {
  const file = picture instanceof Blob ? picture : new Blob([picture], { type });
  let named: boolean | undefined;
  let solid = false;
  for (const size of HEADS) {
    const head =
      picture instanceof Blob
        ? new Uint8Array(await file.slice(0, size).arrayBuffer())
        : picture.subarray(0, size);
    named = namesColourSpace(head);
    if (named === undefined && (size === HEADS.at(-1) || head.length < size))
      named = COLOUR_SPACE.test(new TextDecoder("latin1").decode(head));
    solid = opaque(head);
    if (named !== undefined) break;
  }
  const asked: ImageBitmapOptions = { ...options };
  if (named) asked.colorSpaceConversion = "none";
  if (solid && asked.premultiplyAlpha === "none") asked.premultiplyAlpha = "default";
  return createImageBitmap(file, asked);
}
