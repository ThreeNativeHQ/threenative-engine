import { spawnSync } from "node:child_process";
import { PNG } from "pngjs";
import { decodeImageBytes } from "./decode-image.js";

let version: string | undefined;

// Optional build-host tool. Its availability and version affect both model and image caches.
function jpegtranVersion(): string {
  if (version === undefined) {
    const probe = spawnSync("jpegtran", ["-version"], { encoding: "utf8", timeout: 2000 });
    version = probe.status === 0 ? (probe.stdout || probe.stderr).trim() : "";
  }
  return version;
}

export function imagePackingKey(): string {
  return `png-v1/jpegtran:${jpegtranVersion()}`;
}

interface IPixels {
  data: Uint8Array;
  width: number;
  height: number;
}

// Re-filter only plain 8-bit RGB(A). Keep palettes, animation, colour metadata and other chunks.
function plainPng(input: Buffer) {
  if (input[24] !== 8 || (input[25] !== 2 && input[25] !== 6)) return false;
  for (let i = 33; i + 12 <= input.length; i += input.readUInt32BE(i) + 12) {
    const type = input.toString("ascii", i + 4, i + 8);
    if (type === "IEND") return true;
    if (type !== "IDAT") return false;
  }
  return false;
}

export async function repackImage(input: Buffer, pixels: IPixels): Promise<Buffer> {
  let candidate: Buffer;
  if (input[0] === 0x89 && plainPng(input)) {
    const png = new PNG({ width: pixels.width, height: pixels.height });
    png.data = Buffer.from(pixels.data);
    candidate = PNG.sync.write(png, {
      colorType: input[25] === 2 ? 2 : 6,
      deflateStrategy: 0,
      deflateLevel: 9,
    });
  } else if (input[0] === 0xff && input[1] === 0xd8 && jpegtranVersion()) {
    const result = spawnSync("jpegtran", ["-copy", "all", "-optimize"], {
      input,
      maxBuffer: input.length,
      timeout: 10000,
    });
    if (result.status !== 0) return input;
    candidate = result.stdout;
  } else return input;
  if (candidate.length >= input.length) return input;
  const decoded = await decodeImageBytes(candidate, "lossless candidate").catch(() => undefined);
  if (!decoded) return input;
  return decoded.width === pixels.width &&
    decoded.height === pixels.height &&
    Buffer.from(decoded.data).equals(pixels.data)
    ? candidate
    : input;
}
