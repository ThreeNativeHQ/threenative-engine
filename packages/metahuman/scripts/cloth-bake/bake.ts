import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { bakeClothMotion } from "../../src/clothing/bake/index.js";

interface IClothMesh {
  positions: Float32Array;
  triangles: Uint32Array;
}

export function auditCloth(
  executable: string,
  body: IClothMesh,
  cloth: IClothMesh,
): { minGap: number; crossings: number } {
  const input = [
    body.positions.length / 3,
    body.triangles.length / 3,
    cloth.positions.length / 3,
    cloth.triangles.length / 3,
    body.positions.join(" "),
    body.triangles.join(" "),
    cloth.positions.join(" "),
    cloth.triangles.join(" "),
  ].join("\n");
  const output = execFileSync(executable, { input, encoding: "utf8" }).trim().split(/\s+/u);
  if (output.length !== 2) throw new Error("Invalid cloth contact audit output");
  const [minGap = Number.NaN, crossings = Number.NaN] = output.map(Number);
  return { minGap, crossings };
}

function positions(value: unknown): Float32Array {
  if (!Array.isArray(value) || !value.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new Error("Expected numeric cloth position array");
  }
  return Float32Array.from(value);
}

function triangles(value: unknown): Uint32Array {
  if (
    !Array.isArray(value) ||
    !value.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff)
  ) {
    throw new Error("Expected unsigned cloth triangle indices");
  }
  return Uint32Array.from(value);
}

export function bakeClothFile(executable: string, source: string): Buffer {
  const motion = JSON.parse(source) as {
    poses?: unknown;
    solved?: unknown;
    body?: unknown;
    bodyTriangles?: unknown;
    triangles?: unknown;
  } | null;
  if (
    !Array.isArray(motion?.poses) ||
    !Array.isArray(motion.solved) ||
    !Array.isArray(motion.body) ||
    motion.body.length !== motion.poses.length
  ) {
    throw new Error("Expected posed cloth, solved cloth, and body at each key");
  }
  const bodyFaces = triangles(motion.bodyTriangles);
  const bodies = motion.body.map(positions);
  const keys = bakeClothMotion({
    poses: motion.poses.map(positions),
    solved: motion.solved.map(positions),
    triangles: triangles(motion.triangles),
    contact: (positions, triangles, key) =>
      auditCloth(
        executable,
        { positions: bodies[key] as Float32Array, triangles: bodyFaces },
        { positions, triangles },
      ),
  });
  const output = Buffer.alloc(keys.reduce((bytes, offsets) => bytes + offsets.byteLength, 0));
  let offset = 0;
  for (const key of keys) {
    for (const value of key) offset = output.writeInt16LE(value, offset);
  }
  return output;
}

const [script, executable, input] = process.argv.slice(1);
if (script && pathToFileURL(script).href === import.meta.url) {
  if (!executable || !input)
    throw new Error("Usage: bake.ts <tn_cloth_bake executable> <motion.json>");
  process.stdout.write(bakeClothFile(executable, readFileSync(input, "utf8")));
}
