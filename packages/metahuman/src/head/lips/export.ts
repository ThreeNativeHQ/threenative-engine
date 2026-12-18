import { strToU8, zipSync } from "fflate";
import { linearPng } from "../../studio/linear-png.js";

import { lipMapHeight as height, unpackLipMap, lipMapWidth as width } from "./map.js";
const stripHeight = height / 2;
const texels = width * height;

function lipNormals(relief: Uint8Array) {
  const normals = new Uint8Array(texels * 3);
  for (let i = 0; i < texels; i++) {
    const x = i % width;
    const y = Math.floor(i / width) % stripHeight;
    const left = x > 0 ? 1 : 0;
    const right = x < width - 1 ? 1 : 0;
    const top = y > 0 ? 1 : 0;
    const bottom = y < stripHeight - 1 ? 1 : 0;
    const nx =
      ((relief[i - left] as number) - (relief[i + right] as number)) / ((left + right) * 255);
    // PNG rows run downward. Sample each strip independently to preserve the contact seam.
    const ny =
      ((relief[i + bottom * width] as number) - (relief[i - top * width] as number)) /
      ((top + bottom) * 255);
    const scale = 127.5 / Math.hypot(nx, ny, 1);
    normals[i * 3] = Math.round(127.5 + nx * scale);
    normals[i * 3 + 1] = Math.round(127.5 + ny * scale);
    normals[i * 3 + 2] = Math.round(127.5 + scale);
  }
  return normals;
}

/**
 * Package the decoded RGBA8 lip-detail chart as five linear PNGs and material.json.
 * @situation share numerical lip surface maps for offline material authoring
 * @constraint provide a 512×256 chart with height, pigment variation, roughness and wetness in RGBA order
 * @requires npm i @threenative/metahuman
 * @example const zip = exportLipMaps(detailChart, "generated");
 */
export function exportLipMaps(detail: Uint8Array, source: "photo" | "generated"): Uint8Array {
  if (!(detail instanceof Uint8Array) || detail.length !== texels * 4)
    throw new Error("Invalid lip detail chart size. Expected 512×256 RGBA8.");
  if (source !== "photo" && source !== "generated") throw new Error("Invalid lip detail source.");

  const files: Record<string, Uint8Array> = {};
  const plane = new Uint8Array(texels);
  for (const [channel, name] of ["height", "pigment-variation", "roughness", "wetness"].entries()) {
    for (let i = 0; i < texels; i++) plane[i] = detail[i * 4 + channel] as number;
    files[`${name}.png`] = linearPng(plane, width, height);
    if (channel === 0) files["normal.png"] = linearPng(lipNormals(plane), width, height, 3);
  }
  files["material.json"] = strToU8(
    JSON.stringify(
      {
        format: "Humanoit lip detail",
        version: 1,
        source,
        width,
        height,
        uv: {
          origin: "top left",
          u: "Character right to character left",
          v: "Upper rim to upper contact in rows 0–127, lower contact to lower rim in rows 128–255",
        },
        interpretation:
          "Linear chart data before material controls. Relief is estimated in artistic units.",
        maps: {
          "height.png": "128 neutral, higher values raised",
          "normal.png": {
            space: "OpenGL tangent +Y up",
            derivedFrom: "height.png",
            fullRangeTexels: 1,
          },
          "pigment-variation.png": "128 neutral, higher values deepen pigment",
          "roughness.png": "128 neutral, higher values increase roughness",
          "wetness.png": "0 dry, 255 wet",
        },
      },
      null,
      2,
    ),
  );
  return zipSync(files, { level: 0, mtime: new Date(1980, 0, 1) });
}

/**
 * Export a saved lip1 detail string as a ZIP of linear PNG maps and material metadata.
 * @situation share the lip relief, pigment, roughness and wetness extracted from a portrait
 * @requires npm i @threenative/metahuman
 * @example const zip = exportLipMapZip(look.lipMap);
 */
export function exportLipMapZip(lipMap: string) {
  const { bytes, source } = unpackLipMap(lipMap);
  return exportLipMaps(bytes, source);
}
