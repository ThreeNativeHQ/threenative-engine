/** What names a colour space in a picture file: an ICC profile (JPEG, PNG, WebP), PNG's own chunks, AVIF's box. */
const COLOUR_SPACE = /ICC_PROFILE|ICCP|iCCP|gAMA|cHRM|cICP|colr/u;

/**
 * The browser's decoder with three's rule for textures: the file's own numbers, no colour conversion.
 * Chrome copies the pixels of a picture that asks for that a second time on the page's own thread, 3 to 5 ms for
 * 2048x2048. A file that names no colour space has nothing to convert, so it does not ask.
 */
export function decodePicture(
  bytes: Uint8Array<ArrayBuffer>,
  type: string,
  options: ImageBitmapOptions = {},
): Promise<ImageBitmap> {
  // A JPEG's profile may follow a 64 KB thumbnail. A word that the pixels spell by chance costs the copy, no more.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1 << 17));
  return createImageBitmap(
    new Blob([bytes], { type }),
    COLOUR_SPACE.test(head) ? { ...options, colorSpaceConversion: "none" } : options,
  );
}
