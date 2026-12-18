import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MeshoptSimplifier } from "meshoptimizer";
import { packSkullPart, readSkullAtlas } from "../src/head/tissue/atlas.ts";

// BodyParts3D 4.0, © The Database Center for Life Science, CC BY 4.0.
const records = [
  ["leftSclera", "FJ1317", "3c455a83af15ca6465a381370a1f50fe38b8fe1dded2d5218afc8dbb567813b4"],
  ["rightSclera", "FJ1368", "4496dc14776327963099d46a2c0d79fdb15071fde103ad573e43b432848834b0"],
  ["ethmoid", "FJ3199", "695b3068a1baa854723d94aa8351469d0b47f3fff076aec8bfb67234a3f74913"],
  ["frontal", "FJ3200", "c1b6006a7512f12a5ced0a16bfd51d937599d48855aedb31b8329c22c6c4cbbf"],
  ["leftLacrimal", "FJ3265", "63a323409de37a396f5843d913582883ee010fb99b30bfb9c0829e19f1a9e306"],
  ["leftMaxilla", "FJ3269", "4b2fc7ca9807f2ff698356bd6db32d4eb784fd399c0aa14b032bb8c01ce34626"],
  ["leftNasal", "FJ3272", "3d2d6e0108168bea26afe6ecbc67ac071ac9d36554c779537d458a91beab6798"],
  ["leftPalatine", "FJ3273", "6cc647347d365728a110aecdeee0b04c7e2942e222f11943584114e5153739a4"],
  ["leftZygoma", "FJ3287", "f980079df389bd6022ee8c62ee6a86fd7295a7de4df04c6c86161d05fec9404c"],
  ["rightLacrimal", "FJ3371", "35ad9b8362703d264d263b9ef3e748b7fa057102254793168a326f710191ab27"],
  ["rightMaxilla", "FJ3375", "57c6fc64a4de7ee70888609dae3e61304e6fafb0cbd103b40133e8f2dcb47f9c"],
  ["rightNasal", "FJ3378", "0f520a998385d99a6690ae1210ef772ff42668290f7cb9f680663d9ba859dd1c"],
  ["rightPalatine", "FJ3379", "1afc5cf78d1e04ba48644f19c2cf160cc2aaaf214c6a0b3701cd75ba5f27689e"],
  ["rightZygoma", "FJ3392", "f57ad5a328448831906197c664eb6f867a5129686118ec13ad2fe266397af263"],
  ["sphenoid", "FJ3394", "a26bc20212d6be9d94f59b9dd73f52fe243084542008041abe559e8eb1fe70aa"],
];

async function loadPart(directory, [name, id, sha256]) {
  const bytes = await readFile(join(directory, `${id}.obj`));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, id);
  const vertices = [];
  const indices = [];
  for (const row of bytes.toString("utf8").split("\n")) {
    const [kind, ...fields] = row.trim().split(/\s+/);
    if (kind === "v") {
      const vertex = fields.map(Number);
      assert.ok(vertex.length === 3 && vertex.every(Number.isFinite), id);
      vertices.push(vertex);
    } else if (kind === "f") {
      assert.equal(fields.length, 3, id);
      indices.push(...fields.map((field) => Number(field.split("/")[0]) - 1));
    }
  }
  assert.ok(
    indices.every((i) => Number.isInteger(i) && i >= 0 && i < vertices.length),
    id,
  );
  return { name, vertices, indices };
}

async function build(directory) {
  // Algebraic sphere fit to same-side sclera only. FJ1368 also contains contralateral vertices.
  function center({ vertices }, side) {
    const a = Array.from({ length: 4 }, () => [0, 0, 0, 0, 0]);
    for (const [x, y, z] of vertices)
      if (x * side > 0) {
        const v = [2 * x, 2 * y, 2 * z, 1, x * x + y * y + z * z];
        for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) a[i][j] += v[i] * v[j];
      }
    for (let i = 0; i < 4; i++) {
      const d = a[i][i];
      for (let j = i; j < 5; j++) a[i][j] /= d;
      for (let k = 0; k < 4; k++)
        if (k !== i) {
          const scale = a[k][i];
          for (let j = i; j < 5; j++) a[k][j] -= scale * a[i][j];
        }
    }
    return a.slice(0, 3).map((r) => r[4]);
  }
  const parts = await Promise.all(records.map((record) => loadPart(directory, record)));
  const left = center(parts[0], 1);
  const right = center(parts[1], -1);
  const [cx, cy, cz] = left.map((v, i) => (v + right[i]) / 2);
  const map = ([x, y, z]) => [x - cx, z - cz, cy - y];
  await MeshoptSimplifier.ready;
  const data = {};
  for (const { name, vertices, indices } of parts.slice(2)) {
    // The source OBJ duplicates positions at hard normal seams. Weld exact matches
    // before simplification, then verify the topology on the *decoded* triangles.
    const welded = [];
    const lookup = new Map();
    const ids = vertices.map((v) => {
      const key = v.join(",");
      if (!lookup.has(key)) {
        lookup.set(key, welded.length);
        welded.push(v);
      }
      return lookup.get(key);
    });
    const points = Float32Array.from(welded.flatMap(map));
    // Collapsing the small canals in either maxilla introduces duplicate edges.
    // Retain those two meshes at original resolution.
    const tris = Uint32Array.from(indices, (j) => ids[j]);
    const [f] = name.endsWith("Maxilla")
      ? [tris, 0]
      : MeshoptSimplifier.simplify(
          tris,
          points,
          3,
          3 * Math.max(120, Math.floor(indices.length / 12)),
          0.22,
          ["ErrorAbsolute"],
        );
    const [remap, count] = MeshoptSimplifier.compactMesh(f);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < remap.length; i++)
      if (remap[i] < count) {
        positions.set(points.subarray(3 * i, 3 * i + 3), 3 * remap[i]);
      }
    data[name] = packSkullPart({ positions, triangles: f });
  }
  return JSON.stringify(data);
}

const [input, output] = process.argv.slice(2);
if (!input || !output)
  throw new Error(
    "Usage: pnpm exec tsx packages/metahuman/scripts/build-skull-atlas.mjs <BodyParts3D OBJ directory> <atlas.json> | --check <atlas.json>",
  );
if (input === "--check") {
  readSkullAtlas(await readFile(output, "utf8"));
} else {
  const json = await build(input);
  readSkullAtlas(json);
  await writeFile(output, json, { flag: "wx" });
}
