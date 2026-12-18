import { strToU8 } from "fflate";
import { N, stride } from "../curves.js";
import type { IGroomLock } from "./cluster.js";
import { sectionsPerFiber, spansPerSection, viewDirections } from "./exposure.js";
import type { bakePortraitArchive } from "./portrait-bake.js";
import type { PreparedHairGroom } from "./prepare.js";

export function hairRuntimeFiles(
  groom: PreparedHairGroom,
  { rails, size }: Pick<ReturnType<typeof bakePortraitArchive>, "rails" | "size">,
): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  const arrays: Record<
    string,
    { file: string; type: string; shape: number[]; byteLength: number }
  > = {};
  if (new Uint8Array(Uint16Array.of(1).buffer)[0] !== 1)
    throw new Error("Hair lock export requires a little-endian host.");
  function add(
    name: string,
    data: Float32Array | Uint16Array | Uint32Array | Uint8Array,
    ...shape: number[]
  ) {
    const type =
      data instanceof Float32Array
        ? "f32"
        : data instanceof Uint16Array
          ? "u16"
          : data instanceof Uint32Array
            ? "u32"
            : "u8";
    const file = name === "fibers" ? "fibers.f32" : `locks/${name.replaceAll(".", "/")}.${type}`;
    files[file] = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    arrays[name] = { file, type, shape, byteLength: data.byteLength };
    return name;
  }
  const { locks, parents, paths } = groom;
  const count = paths.length / stride;
  add("fibers", paths, count, N, 3);
  const fiberLocks = new Uint16Array(count);
  const parent = new Uint16Array(locks.length);
  for (const [id, lock] of locks.entries()) {
    for (const fiber of lock.members) fiberLocks[fiber] = id;
  }
  for (const [id, lock] of parents.entries()) {
    for (const child of lock.members) parent[child] = id;
  }
  add("fiberLocks", fiberLocks, count);
  add("parent", parent, locks.length);
  add(
    "representatives",
    Uint16Array.from(locks, (lock) => lock.representative),
    locks.length,
  );
  add(
    "parentRepresentatives",
    Uint16Array.from(parents, (lock) => lock.representative),
    parents.length,
  );
  add(
    "seams",
    Uint16Array.from(locks, (lock) => lock.seam),
    locks.length,
  );
  for (const key of [
    "centers",
    "normals",
    "binormals",
    "tangents",
    "widths",
    "depths",
    "roll",
  ] as const) {
    const size = (locks[0] as IGroomLock)[key].length;
    const data = new Float32Array(locks.length * size);
    locks.forEach((lock, id) => data.set(lock[key], id * size));
    add(`frames.${key}`, data, locks.length, N, size / N);
  }
  const masks = new Uint32Array(
    groom.exposure.length * (groom.exposure[0] as Uint32Array<ArrayBufferLike>).length,
  );
  groom.exposure.forEach((mask, view) => masks.set(mask, view * mask.length));
  const exposure = {
    version: 1,
    resolution: 4,
    blockSize: spansPerSection,
    blocksPerFiber: sectionsPerFiber,
    viewCount: groom.exposure.length,
    wordsPerView: (groom.exposure[0] as Uint32Array<ArrayBufferLike>).length,
    directions: add(
      "exposure.directions",
      Float32Array.from(viewDirections().flatMap((v) => v.toArray())),
      66,
      3,
    ),
    masks: add(
      "exposure.masks",
      masks,
      groom.exposure.length,
      (groom.exposure[0] as Uint32Array<ArrayBufferLike>).length,
    ),
  };
  const atlas = groom.atlas.levels.map(({ width, height, data }, i) => ({
    width,
    height,
    coverage: add(`atlas.${i}.coverage`, data, height, width, 4),
  }));
  const visibility = new Float32Array(locks.length * N * 4);
  const sheen = new Float32Array(locks.length * N * 3);
  groom.lighting.forEach((sample, id) => {
    visibility.set(sample.visibility, id * N * 4);
    sheen.set(sample.sheen, id * N * 3);
  });
  add("visibility", visibility, locks.length, N, 4);
  add("sheen", sheen, locks.length, N, 3);
  const vertices = rails.cardLock.length;
  const triangles = rails.indices.length / 3;
  const frameAtlas = groom.atlas.levels[0] as PreparedHairGroom["atlas"]["levels"][number];
  const uv = rails.uv.map((v, i) => (v * size) / (i % 2 ? frameAtlas.height : frameAtlas.width));
  add("cards.positions", rails.position, vertices, 3);
  add("cards.uv", uv, vertices, 2);
  add("cards.lockIds", rails.cardLock, vertices);
  add("cards.indices", rails.indices, triangles, 3);
  add(
    "cards.stations",
    Float32Array.from(rails.cardLock, (_, i) => rails.path[i * 4 + 3] as number),
    vertices,
  );
  add("cards.ranges", rails.ranges, rails.ranges.length);
  add("cards.orders", rails.orders, 66, rails.ranges.length - 1);
  const manifest = {
    format: "forma.hair.locks",
    schema: "forma.hair.locks",
    version: 1,
    byteOrder: "little",
    layout: "row-major, last dimension contiguous",
    space: {
      origin: "portrait-local",
      units: "m",
      up: "+Y",
      front: "+Z",
      handedness: "right",
      angles: "rad",
    },
    counts: {
      fibers: count,
      locks: locks.length,
      parents: parents.length,
      stations: N,
      vertices,
      triangles,
      strips: rails.ranges.length - 1,
    },
    binding: {
      columns: ["normals", "binormals", "tangents"],
      center: "frames.centers",
      fiber: "fiberLocks[i] * stations + j",
      roll: "rotate N and B about T",
    },
    arrays,
    exposure,
    textures: { format: "RGBA8_UNORM", origin: "bottom-left", levels: atlas },
  };
  files["locks/manifest.json"] = strToU8(JSON.stringify(manifest));
  return files;
}
