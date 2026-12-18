import {
  type IPortraitPose,
  portraitByteLimit,
  validPortraitLayout,
  validatePortraitPose,
} from "./portrait-pose.js";

const encodings = {
  u8: Uint8Array,
  u16: Uint16Array,
  i16: Int16Array,
  u32: Uint32Array,
  f32: Float32Array,
};
const align = (n: number) => Math.ceil(n / 4) * 4;

function requirePortrait(ok: unknown, part: string): asserts ok {
  if (!ok) throw new Error(`Invalid UHP1 portrait ${part}.`);
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function vector(value: unknown, count: number, min: number, max: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === count &&
    value.every((x) => typeof x === "number" && x >= min && x <= max)
  );
}

export function readPortraitArchive(input: Uint8Array) {
  requirePortrait(
    input instanceof Uint8Array && input.byteLength >= 12 && input.byteLength <= portraitByteLimit,
    "size",
  );
  requirePortrait(new Uint8Array(Uint16Array.of(1).buffer)[0] === 1, "byte order");
  // Own the validated bytes so later input writes cannot invalidate a decoded archive.
  const bytes = Uint8Array.from(input);
  const view = new DataView(bytes.buffer);
  const headerBytes = view.getUint32(4, true);
  const start = align(8 + headerBytes);
  requirePortrait(
    view.getUint32(0, true) === 0x31504855 &&
      headerBytes > 0 &&
      headerBytes <= 65536 &&
      start < bytes.length,
    "header",
  );
  let header: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(8, 8 + headerBytes)),
    );
    requirePortrait(value && typeof value === "object" && !Array.isArray(value), "metadata");
    header = value as Record<string, unknown>;
  } catch {
    throw new Error("Invalid UHP1 portrait metadata.");
  }
  const {
    pose,
    layout,
    version,
    fibers,
    cards,
    vertices,
    triangles,
    size,
    levels,
    support,
    scalp,
  } = header;
  requirePortrait(
    version === 1 &&
      validPortraitLayout(pose) &&
      layout &&
      typeof layout === "object" &&
      !Array.isArray(layout),
    "version and pose layout",
  );
  let offset = 0;
  let fields = 0;
  function read<K extends keyof typeof encodings>(name: string, type: K, count: number) {
    const entry = (layout as Record<string, { type?: unknown; count?: unknown; offset?: unknown }>)[
      name
    ];
    const Type = encodings[type];
    const length = count * Type.BYTES_PER_ELEMENT;
    requirePortrait(
      entry?.type === type &&
        entry.count === count &&
        entry.offset === offset &&
        start + offset + length <= bytes.length,
      name,
    );
    const array = new Type(bytes.buffer, start + offset, count) as InstanceType<
      (typeof encodings)[K]
    >;
    requirePortrait(type !== "f32" || (array as Float32Array).every(Number.isFinite), name);
    offset += align(length);
    fields++;
    return array;
  }
  const samples = pose.locks * pose.stations;
  const data = read("poseData", "u16", pose.width * pose.height * 4);
  const index = read("poseIndex", "u32", samples);
  const result: IPortraitPose = { ...pose, data, index };
  validatePortraitPose(result);
  requirePortrait(
    integer(fibers, 1, 20000) &&
      integer(cards, 1, 8192) &&
      integer(vertices, 4, 250000) &&
      integer(triangles, 2, 500000) &&
      typeof size === "number" &&
      [128, 256, 512, 1024, 2048].includes(size) &&
      integer(levels, 1, 5) &&
      typeof support === "boolean" &&
      typeof scalp === "boolean" &&
      vector(header.scale, 3, 0, 0.01) &&
      vector(header.tint, 3, 0, 1) &&
      vector(header.accent, 3, 0, 1) &&
      vector(header.finish, 4, 0, 10) &&
      typeof header.coverage === "number" &&
      header.coverage >= 0 &&
      header.coverage <= 1.5,
    "dimensions",
  );
  const cardLock = read("cardLock", "u16", vertices);
  const position = read("position", "f32", 3 * vertices);
  const uv = read("uv", "f32", 2 * vertices);
  const path = read("path", "f32", 4 * vertices);
  const strip = read("strip", "f32", 3 * vertices);
  const direction = read("direction", "i16", 3 * vertices);
  const width = read("width", "i16", 3 * vertices);
  const packedDye = header.packedDye === true;
  if (header.rootSpan !== undefined || header.rootDye !== undefined || packedDye)
    requirePortrait(
      vector(header.rootSpan, 2, 0, 0.12) &&
        (header.rootSpan[1] as number) >= 0.001 &&
        (header.rootSpan[1] as number) <= 0.08 &&
        vector(header.rootDye, 3, 0, 1),
      "root dye",
    );
  const dye = packedDye ? read("dye", "f32", vertices) : read("dye", "u8", vertices);
  const indices = read("indices", "u32", 3 * triangles);
  const ranges = read("ranges", "u32", cards + 1);
  const orders = read("orders", "u16", 66 * cards);
  requirePortrait(
    cardLock.every((i) => i < pose.locks) &&
      indices.every((i) => i < vertices) &&
      ranges[0] === 0 &&
      ranges[cards] === indices.length &&
      ranges.every((value, i) => value % 3 === 0 && (!i || value > (ranges[i - 1] as number))) &&
      path.every((value, i) => i % 4 !== 3 || integer(value, 0, pose.stations - 1)) &&
      (!packedDye || dye.every((value) => integer(value, -16777216, -1))),
    "card binding",
  );
  const seen = new Uint8Array(cards);
  orders.forEach((id, i) => {
    const stamp = 1 + Math.floor(i / cards);
    requirePortrait(id < cards && seen[id] !== stamp, "draw order");
    seen[id] = stamp;
  });
  const visibility = read("visibility", "u8", samples * 4);
  const sheen = read("sheen", "u8", samples * 4);
  const detail = read("detail", "u16", Math.ceil(fibers / 8) * 8 * pose.stations * 4);
  const info = read("info", "f32", Math.ceil(fibers / 256) * 256 * 4);
  for (let i = 0; i < fibers; i++) {
    const binding = info[i * 4] as number;
    const id = Math.floor(binding);
    const paint = info[i * 4 + 2] as number;
    requirePortrait(
      integer(id, 0, pose.locks - 1) &&
        (id === binding ||
          (header.packedWidths === true && integer((binding - id) * 256, 50, 180))) &&
        (packedDye ? integer(paint, -16777216, -1) : paint >= 0 && paint <= 1),
      "fiber binding",
    );
  }
  const sections = Math.ceil((pose.stations - 1) / 4);
  const flags = read("flags", "u8", fibers * sections);
  const cells = read("cells", "u8", 8 * 4 * 4 * 2 * 3);
  const words = Math.ceil((fibers * sections) / 32);
  const masks = read("masks", "u32", words * 66);
  requirePortrait(
    flags.every((flag) => flag === 0 || flag === 3 || flag === 7) &&
      cells.every((cell) => cell < 66),
    "view selection",
  );
  const padding = (fibers * sections) % 32;
  if (padding) {
    for (let i = 1; i <= 66; i++)
      requirePortrait((masks[i * words - 1] as number) >>> padding === 0, "view mask padding");
  }
  const supportData = support ? read("support", "u8", pose.keys * 81 * 97 * 4) : undefined;
  const scalpData = scalp ? read("scalp", "u8", 160 * 96) : undefined;
  const atlas = Array.from({ length: levels }, (_, i) => {
    const width = size >> i;
    return {
      width,
      coverage: read(`coverage${i}`, "u8", 4 * width ** 2),
      flow: read(`flow${i}`, "u8", 4 * width ** 2),
    };
  });
  const span = header.rootSpan as number[] | undefined;
  const arcLengths = packedDye || span?.[0] ? read("arcLengths", "f32", samples) : undefined;
  requirePortrait(
    !arcLengths ||
      arcLengths.every((x, i) =>
        i % pose.stations === 0 ? x === 0 : x >= (arcLengths[i - 1] as number),
      ),
    "root lengths",
  );
  requirePortrait(
    start + offset === bytes.length && Object.keys(layout).length === fields,
    "layout",
  );
  return {
    ...result,
    metadata: header,
    geometry: {
      cardLock,
      position,
      uv,
      path,
      strip,
      direction,
      width,
      dye,
      indices,
      ranges,
      orders,
    },
    fibers: { detail, info, flags, cells, masks },
    optics: { visibility, sheen, atlas, support: supportData, scalp: scalpData, arcLengths },
  };
}
