import {
  type BufferGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  PlaneGeometry,
  QuadraticBezierCurve3,
  RingGeometry,
  Shape,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import {
  type IReferenceDimensions,
  type ReferenceSlot,
  finishReferenceKit,
  referenceAnchor,
} from "./desert-reference-materials.js";
import { StaticKitMesh, type XYZ } from "./static-kit-mesh.js";

export const waterworkIds = ["canal", "canal-bridge", "fountain"] as const;
export type WaterworkId = (typeof waterworkIds)[number];

const TAU = Math.PI * 2;
const canalLevel = -0.48;
const canalBed = -1.22;
const deckLevel = 0.035;
const fountainTurn = Math.PI / 8;

type WaterKit = StaticKitMesh<ReferenceSlot>;

function colorWater(shape: BufferGeometry, shade: (x: number, z: number) => Color) {
  const points = shape.getAttribute("position");
  const colors = [];
  for (let i = 0; i < points.count; i++) {
    const color = shade(points.getX(i), points.getZ(i));
    colors.push(color.r, color.g, color.b);
  }
  shape.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return shape;
}

function highlight(rig: WaterKit, at: XYZ, length: number, width: number, angle: number) {
  const shape = new PlaneGeometry(2, 1, 8, 1).rotateX(-Math.PI / 2);
  const positions = shape.getAttribute("position");
  for (let i = 0; i < positions.count; i++) {
    const u = positions.getX(i);
    const edge = positions.getZ(i);
    const taper = 0.07 + 0.93 * (1 - u * u);
    positions.setXYZ(i, (u * length) / 2, 0, width * (edge * taper + u * u * 0.65));
  }
  rig.add("foam", shape.rotateY(angle).translate(...at));
}

function canalBank(rig: WaterKit, bank: number, channel: number, depth: number, side: number) {
  const bankX = (side * (channel + bank)) / 2;
  const copingDepth = 0.14;
  rig.block(
    "masonry",
    [bank, -canalBed - copingDepth + 0.005, depth],
    [bankX, (canalBed - copingDepth + 0.005) / 2, 0],
    0,
  );
  const count = Math.max(2, Math.round(depth / 0.62));
  const spacing = depth / count;
  for (let i = 0; i < count; i++) {
    const z = -depth / 2 + (i + 0.5) * spacing;
    rig.block(
      i % 4 === 1 ? "masonry" : "sandstone",
      [bank, copingDepth, spacing - 0.012],
      [bankX, -copingDepth / 2, z],
      Math.min(0.032, spacing * 0.08),
    );
  }
  for (let course = 0; course < 3; course++) {
    const offset = course % 2 ? 0.5 : 0;
    const face = side * (channel / 2 + 0.011);
    for (let i = 0; i <= count; i++) {
      const from = Math.max(0, i - offset);
      const to = Math.min(count, i + 1 - offset);
      if (to <= from) continue;
      rig.block(
        (i + course) % 5 === 0 ? "sandstone" : "masonry",
        [0.044, 0.19, (to - from) * spacing - 0.009],
        [face, -0.24 - 0.202 * course, ((from + to) * spacing) / 2 - depth / 2],
        0,
      );
    }
  }
}

function makeCanal(rig: WaterKit, width: number, depth: number) {
  const bank = Math.min(width * 0.17, 0.57);
  const channel = width - 2 * bank;
  for (const side of [-1, 1]) canalBank(rig, bank, channel, depth, side);
  rig.block("masonry", [channel, 0.16, depth], [0, canalBed - 0.08, 0], 0);
  const water = new PlaneGeometry(channel, depth, 32, Math.max(24, Math.ceil(depth * 8)))
    .rotateX(-Math.PI / 2)
    .translate(0, canalLevel, 0);
  const points = water.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    const u = (points.getX(i) / channel) * 2;
    const phase = (points.getZ(i) / depth + 0.5) * TAU;
    const wave = (1 - Math.cos(phase)) * Math.sin(9 * phase + 5 * u) * 0.0035;
    points.setY(i, canalLevel + wave * (1 - u * u));
  }
  water.computeVertexNormals();
  const deep = new Color("#176464");
  const shoal = new Color("#4ea99a");
  const glint = new Color("#a0d9c6");
  rig.add(
    "water",
    colorWater(water, (x, z) => {
      const u = (x / channel) * 2;
      const phase = (z / depth + 0.5) * TAU;
      const current = Math.sin(4 * phase + 8 * u + Math.sin(3 * phase - 4 * u));
      const ripple = Math.sin(11 * phase - 3 * u + Math.sin(2 * phase + 7 * u));
      const bankLight = 0.28 * Math.abs(u) ** 3;
      const base = deep.clone().lerp(shoal, 0.21 + bankLight + 0.14 * current);
      return base.lerp(glint, 0.24 * Math.max(0, ripple) ** 7);
    }),
  );
  const accents = Math.max(3, Math.round(depth * 2.5));
  for (let i = 0; i < accents; i++) {
    const z = ((i + 0.5) / accents - 0.5) * depth;
    const side = i % 2 ? 1 : -1;
    const x = side * channel * (0.22 + (0.22 * ((i * 7) % 11)) / 11);
    const distanceFromEnd = depth / 2 - Math.abs(z);
    highlight(
      rig,
      [x, canalLevel + 0.012, z],
      Math.min(0.27 + ((i * 13) % 8) * 0.033, distanceFromEnd * 1.8),
      0.013 + (i % 3) * 0.003,
      1.19 + 0.27 * Math.sin(i * 3.71),
    );
  }
}

function extrusion(outline: [number, number][], depth: number) {
  const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)));
  return new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}

function bridgeArches(rig: WaterKit, width: number, depth: number) {
  const centers = [-width * 0.23, width * 0.23];
  const radius = width * 0.169;
  const spring = -0.76;
  const rise = 0.6;
  const invert = canalBed - 0.08;
  const divisions = 11;
  const archPoint = (center: number, step: number, trim: number): [number, number] => {
    const angle = Math.PI * (1 - step / divisions);
    return [center + (radius + trim) * Math.cos(angle), spring + (rise + trim) * Math.sin(angle)];
  };
  const trimDepth = Math.min(0.05, depth / 12);
  const bodyDepth = depth - trimDepth * 2;
  rig.add(
    "masonry",
    extrusion(
      [
        [-width / 2, deckLevel - 0.067],
        [-width / 2, invert],
        ...centers.flatMap((c): [number, number][] => [
          [c - radius, invert],
          ...Array.from({ length: divisions + 1 }, (_, i) => archPoint(c, i, 0)),
          [c + radius, invert],
        ]),
        [width / 2, invert],
        [width / 2, deckLevel - 0.067],
      ],
      bodyDepth,
    ),
  );
  const trim = Math.min(width * 0.034, 0.122);
  for (const center of centers) {
    for (let i = 0; i < divisions; i++) {
      const cut = 0.036;
      const wedgeDepth = i === Math.floor(divisions / 2) ? depth : depth - trimDepth * 0.45;
      rig.add(
        "sandstone",
        extrusion(
          [
            archPoint(center, i + cut, -0.009),
            archPoint(center, i + 1 - cut, -0.009),
            archPoint(center, i + 1 - cut, trim),
            archPoint(center, i + cut, trim),
          ],
          wedgeDepth,
        ),
      );
    }
    for (const side of [-1, 1]) {
      const x = center + side * (radius + (trim - 0.009) / 2);
      const lift = (spring - invert) / 3;
      for (let i = 0; i < 3; i++) {
        rig.block(
          "sandstone",
          [trim + 0.009, lift - 0.006, depth - trimDepth * 0.4],
          [x, invert + (i + 0.5) * lift, 0],
          0,
        );
      }
    }
  }
}

function makeBridge(rig: WaterKit, width: number, depth: number, height: number) {
  bridgeArches(rig, width, depth);
  rig.block("masonry", [width, 0.065, depth], [0, deckLevel - 0.063, 0], 0);
  const paving = Math.max(3, Math.round(width / 0.48));
  for (let i = 0; i < paving; i++) {
    const x = ((i + 0.5) / paving - 0.5) * width;
    rig.block("sandstone", [width / paving - 0.008, 0.036, depth], [x, deckLevel - 0.018, 0], 0);
  }

  const rail = Math.min(0.23, depth * 0.17);
  const pillars = Math.max(3, Math.round(width / 0.96) + 1);
  const pier = Math.min(width / (pillars * 2), 0.25);
  const cap = Math.min(height * 0.18, 0.1);
  const step = (width - pier) / (pillars - 1);
  for (const side of [-1, 1]) {
    const z = (side * (depth - rail * 1.2)) / 2;
    rig.block("masonry", [width, height * 0.1, rail], [0, deckLevel + height * 0.05, z], 0);
    for (let i = 0; i < pillars; i++) {
      const x = (i - (pillars - 1) / 2) * step;
      rig.block("masonry", [pier, height - cap, rail], [x, deckLevel + (height - cap) / 2, z]);
      rig.block("sandstone", [pier, cap, rail * 1.19], [x, deckLevel + height - cap / 2, z]);
      if (i === pillars - 1) continue;
      const gap = step - pier;
      const middle = x + step / 2;
      const railHeight = height * 0.58;
      rig.block("masonry", [gap, railHeight, rail * 0.63], [middle, deckLevel + railHeight / 2, z]);
      rig.block("sandstone", [gap, cap, rail * 0.89], [middle, deckLevel + railHeight, z]);
    }
  }
}

function turned(
  rig: WaterKit,
  slot: ReferenceSlot,
  profile: readonly (readonly [number, number])[],
  sides = 40,
) {
  rig.add(
    slot,
    new LatheGeometry(
      profile.map(([r, y]) => new Vector2(r, y)),
      sides,
    ).rotateY(fountainTurn),
  );
}

function fountainProfile(profile: [number, number][], radius: number, height: number, y = 0) {
  return profile.map(([r, h]): [number, number] => [r * radius, (y + h) * height]);
}

function pool(rig: WaterKit, radius: number, y: number, octagonal: boolean) {
  const shape = new RingGeometry(0.004, radius, 64, 14, fountainTurn).rotateX(-Math.PI / 2);
  const points = shape.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i);
    const z = points.getZ(i);
    const distance = Math.hypot(x, z);
    const angle = Math.atan2(z, x);
    const sector = angle - (Math.PI / 4) * Math.round(angle / (Math.PI / 4));
    const edge = octagonal ? Math.cos(fountainTurn) / Math.cos(sector) : 1;
    const ripple = 0.003 * Math.sin((distance / radius) * TAU * 4 + 2 * Math.cos(5 * angle));
    points.setXYZ(i, x * edge, y + ripple, z * edge);
  }
  shape.computeVertexNormals();
  const turquoise = new Color("#3baca3");
  const jade = new Color("#135c63");
  const glow = new Color("#90e1ce");
  rig.add(
    "water",
    colorWater(shape, (x, z) => {
      const distance = Math.hypot(x, z) / radius;
      const angle = Math.atan2(z, x);
      const wave = Math.sin(
        TAU * (distance * 6 + 0.09 * Math.cos(7 * angle) + 0.08 * Math.sin(13 * angle)),
      );
      return jade
        .clone()
        .lerp(turquoise, 0.23 + 0.52 * distance)
        .lerp(glow, 0.25 * Math.max(0, wave) ** 6);
    }),
  );
}

function jet(rig: WaterKit, start: XYZ, crest: XYZ, end: XYZ, diameter: number) {
  const curve = new QuadraticBezierCurve3(
    new Vector3(...start),
    new Vector3(...crest),
    new Vector3(...end),
  );
  const turquoise = new Color("#73c4c1");
  const glint = new Color("#c2e9df");
  rig.add(
    "water",
    colorWater(new TubeGeometry(curve, 18, diameter / 2, 6, false), (x, z) =>
      turquoise.clone().lerp(glint, 0.42 + 0.31 * Math.sin(45 * x + 28 * z)),
    ),
  );
}

function makeFountain(rig: WaterKit, width: number, height: number) {
  const r = width / 2;
  const h = height;
  const band = (slot: ReferenceSlot, top: number, bottom: number, height: number, y: number) =>
    rig.add(
      slot,
      new CylinderGeometry(top * r, bottom * r, height * h, 8)
        .rotateY(fountainTurn)
        .translate(0, y * h, 0),
    );
  band("masonry", 0.985, 1, 0.046, 0.023);
  band("sandstone", 0.932, 0.97, 0.041, 0.065);
  band("masonry", 0.9, 0.912, 0.05, 0.103);
  turned(
    rig,
    "sandstone",
    [
      [0.886 * r, 0.122 * h],
      [0.886 * r, 0.241 * h],
      [0.854 * r, 0.252 * h],
      [0.791 * r, 0.252 * h],
      [0.76 * r, 0.234 * h],
      [0.76 * r, 0.118 * h],
      [0.886 * r, 0.118 * h],
    ],
    8,
  );
  turned(
    rig,
    "tile",
    [
      [0.894 * r, 0.148 * h],
      [0.894 * r, 0.203 * h],
    ],
    8,
  );
  for (const y of [0.143, 0.204, 0.232]) {
    turned(
      rig,
      "tile-trim",
      [
        [0.9 * r, y * h],
        [0.9 * r, (y + 0.009) * h],
      ],
      8,
    );
  }
  pool(rig, 0.764 * r, 0.204 * h, true);

  for (let i = 0; i < 8; i++) {
    const theta = (i * TAU) / 8;
    const normal = new Vector3(Math.sin(theta), 0, Math.cos(theta));
    const face = 0.899 * r * Math.cos(fountainTurn);
    const plaque = new CylinderGeometry(0.037 * width, 0.043 * width, 0.022, 8)
      .rotateX(Math.PI / 2)
      .rotateY(theta)
      .translate(normal.x * face, h * 0.175, normal.z * face);
    rig.add("tile-trim", plaque);
    rig.add(
      "tile",
      new CylinderGeometry(0.024 * width, 0.024 * width, 0.024, 4)
        .rotateX(Math.PI / 2)
        .rotateY(theta)
        .translate(normal.x * (face + 0.01), h * 0.175, normal.z * (face + 0.01)),
    );
  }
  turned(
    rig,
    "masonry",
    fountainProfile(
      [
        [0.24, 0.13],
        [0.26, 0.16],
        [0.25, 0.19],
        [0.21, 0.21],
        [0.21, 0.27],
        [0.17, 0.285],
      ],
      r,
      h,
    ),
    8,
  );
  turned(
    rig,
    "sandstone",
    fountainProfile(
      [
        [0.17, 0.275],
        [0.18, 0.315],
        [0.123, 0.337],
        [0.091, 0.405],
        [0.098, 0.472],
        [0.131, 0.5],
        [0.148, 0.508],
      ],
      r,
      h,
    ),
  );
  for (const [size, level] of [
    [0.37, 0.531],
    [0.216, 0.765],
  ] as const) {
    turned(
      rig,
      "sandstone",
      fountainProfile(
        [
          [0.4, -0.028],
          [0.53, -0.019],
          [0.76, -0.008],
          [0.88, 0.013],
          [1, 0.032],
          [0.99, 0.05],
          [0.91, 0.05],
          [0.83, 0.019],
          [0.53, 0],
          [0, 0],
        ],
        size * r,
        h,
        level,
      ),
    );
    turned(rig, "tile-trim", [
      [size * r, (level + 0.032) * h],
      [size * r, (level + 0.039) * h],
    ]);
    pool(rig, size * 0.923 * r, (level + 0.0335) * h, false);
  }
  turned(
    rig,
    "sandstone",
    fountainProfile(
      [
        [0.127, 0.561],
        [0.126, 0.579],
        [0.068, 0.604],
        [0.052, 0.685],
        [0.082, 0.732],
        [0.097, 0.741],
      ],
      r,
      h,
    ),
  );
  turned(rig, "bronze", [
    [0.076 * r, 0.799 * h],
    [0.059 * r, 0.82 * h],
    [0.033 * r, 0.872 * h],
    [0.045 * r, 0.885 * h],
    [0.017 * r, 0.907 * h],
    [0, 0.907 * h],
  ]);

  jet(rig, [0, h * 0.905, 0], [0.04 * r, h * 1.104, 0], [0.123 * r, h * 0.799, 0], width * 0.008);
  for (let i = 0; i < 8; i++) {
    const angle = (i * TAU) / 8 + fountainTurn;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    jet(
      rig,
      [0.213 * x * r, h * 0.806, 0.213 * z * r],
      [0.248 * x * r, h * 0.816, 0.248 * z * r],
      [0.3 * x * r, h * 0.565, 0.3 * z * r],
      width * 0.0043,
    );
    jet(
      rig,
      [0.369 * x * r, h * 0.572, 0.369 * z * r],
      [0.435 * x * r, h * 0.579, 0.435 * z * r],
      [0.535 * x * r, h * 0.205, 0.535 * z * r],
      width * 0.005,
    );
    for (const ring of [0.514, 0.557]) {
      highlight(
        rig,
        [x * r * ring, h * 0.204 + 0.005, z * r * ring],
        width * 0.049,
        width * 0.0035,
        -angle + Math.PI / 2,
      );
    }
  }
}

export async function buildWaterwork(id: WaterworkId, dims: IReferenceDimensions, solid: boolean) {
  const { width, height, depth } = dims;
  const rig = new StaticKitMesh<ReferenceSlot>();
  if (id === "canal") {
    makeCanal(rig, width, depth);
    const group = await finishReferenceKit(
      id,
      rig,
      ["masonry", "sandstone", "water", "foam"],
      solid,
    );
    referenceAnchor(group, "snap-front", [0, 0, depth / 2]);
    referenceAnchor(group, "snap-back", [0, 0, -depth / 2], Math.PI);
    referenceAnchor(group, "waterline", [0, canalLevel, 0]);
    return group;
  }
  if (id === "canal-bridge") {
    makeBridge(rig, width, depth, height);
    const group = await finishReferenceKit(id, rig, ["masonry", "sandstone"], solid);
    referenceAnchor(group, "snap-left", [-width / 2, deckLevel, 0], -Math.PI / 2);
    referenceAnchor(group, "snap-right", [width / 2, deckLevel, 0], Math.PI / 2);
    return group;
  }

  makeFountain(rig, width, height);
  const group = await finishReferenceKit(
    id,
    rig,
    ["masonry", "sandstone", "tile", "tile-trim", "water", "foam", "bronze"],
    solid,
  );
  referenceAnchor(group, "base", [0, 0, 0]);
  referenceAnchor(group, "waterline", [0, 0.204 * height, 0]);
  referenceAnchor(group, "spout", [0, 0.907 * height, 0]);
  return group;
}
