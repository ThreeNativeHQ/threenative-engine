import { strToU8, zipSync } from "fflate";
import { linearPng } from "../linear-png.js";
import { epicNotice, zipDate } from "./export-terms.js";

export interface IStudioAtlas {
  width: number;
  height: number;
  /** RGBA8 raster rows in WebGPU top-down order, with alpha marking coverage. */
  baseColor: Uint8Array;
  normal: Uint8Array;
  roughnessMetalness: Uint8Array;
  /** Occlusion, cavity and garment mask in RGB, respectively. */
  surface?: Uint8Array;
}

const srgb = Uint8Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
});

function tile(
  atlas: IStudioAtlas,
  source: Uint8Array,
  neutral: readonly number[],
  channels: readonly number[],
  baseColor = false,
  flipY = false,
) {
  const { width, height } = atlas;
  if (
    !Number.isInteger(width) ||
    width < 1 ||
    width > 4096 ||
    !Number.isInteger(height) ||
    height < 1 ||
    height > 4096 ||
    source.length !== width * height * 4
  )
    throw Error("Invalid studio atlas dimensions.");
  const count = channels.length === 1 ? 1 : 3;
  const pixels = new Uint8Array(width * height * count);
  for (let row = 0; row < height; row++) {
    const sourceRow = flipY ? height - row - 1 : row;
    for (let x = 0; x < width; x++) {
      const src = (sourceRow * width + x) * 4;
      const dst = (row * width + x) * count;
      for (const [i, channel] of channels.entries()) {
        const sample = (source[src + 3] ? source[src + channel] : neutral[i]) as number;
        pixels[dst + i] = baseColor ? (srgb[sample] as number) : sample;
      }
    }
  }
  return linearPng(pixels, width, height, count);
}

export function studioAtlasPng(atlas: IStudioAtlas) {
  // Keep glTF UV attributes as written by Three and change only the embedded image rows.
  return [
    tile(atlas, atlas.baseColor, [0, 0, 0], [0, 1, 2], true, true),
    tile(atlas, atlas.roughnessMetalness, [255, 128, 0], [0, 1, 2], false, true),
    tile(atlas, atlas.normal, [128, 128, 255], [0, 1, 2], false, true),
  ] as const;
}

/**
 * Writes face UDIM 1001 and optional body UDIM 1002 as lossless PNGs with a material descriptor.
 * @situation exchange baked character materials with an external texture pipeline
 * @requires npm i @threenative/metahuman
 * @example const zip = studioUdimZip({ face: bakedFace, body: bakedBody });
 */
export function studioUdimZip(input: {
  face: IStudioAtlas;
  body?: IStudioAtlas;
  epic?: boolean;
}): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const tiles = [];
  for (const [region, id, atlas] of [
    ["Face", 1001, input.face],
    ["Body", 1002, input.body],
  ] as const) {
    if (!atlas) continue;
    const surfaces = atlas.surface;
    const maps = [
      ["BaseColor", tile(atlas, atlas.baseColor, [0, 0, 0], [0, 1, 2], true), "sRGB"],
      ["Normal", tile(atlas, atlas.normal, [128, 128, 255], [0, 1, 2]), "linear"],
      ["Roughness", tile(atlas, atlas.roughnessMetalness, [128], [1]), "linear"],
      ["Metallic", tile(atlas, atlas.roughnessMetalness, [0], [2]), "linear"],
    ];
    if (surfaces) {
      maps.push(
        ["Occlusion", tile(atlas, surfaces, [255], [0]), "linear"],
        ["Cavity", tile(atlas, surfaces, [255], [1]), "linear"],
      );
      if (id === 1002) maps.push(["GarmentMask", tile(atlas, surfaces, [0], [2]), "linear"]);
    }
    tiles.push({
      region,
      id,
      width: atlas.width,
      height: atlas.height,
      maps: Object.fromEntries(
        maps.map(([name, data, colorSpace]) => {
          const filename = `${region}/${name}.${id}.png`;
          files[filename] = data as Uint8Array;
          return [name, { filename, colorSpace }];
        }),
      ),
    });
  }
  files["materials.json"] = strToU8(
    JSON.stringify({
      format: "Humanoit surface",
      version: 1,
      normal: "OpenGL +Y",
      uv: "bottom-left",
      tiles,
    }),
  );
  files["README.txt"] = strToU8(
    `Face occupies UDIM 1001 and body occupies UDIM 1002. BaseColor is sRGB. Other maps are linear.\n${input.epic ? epicNotice : ""}`,
  );
  return zipSync(files, { level: 0, mtime: zipDate });
}
