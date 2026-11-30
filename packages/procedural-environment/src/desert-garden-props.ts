import {
  BoxGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  type Group,
  Path,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import {
  type IReferenceDimensions,
  type ReferenceSlot,
  finishReferenceKit,
  referenceAnchor,
} from "./desert-reference-materials.js";
import { StaticKitMesh, type XYZ } from "./static-kit-mesh.js";

export const gardenPropIds = [
  "shade-sail",
  "banner",
  "planter",
  "garden-trellis",
  "court-marker",
] as const;
export type GardenPropId = (typeof gardenPropIds)[number];
type Rig = StaticKitMesh<ReferenceSlot>;

const up = new Vector3(0, 1, 0);
const sides = [-1, 1] as const;

function bar(rig: Rig, slot: ReferenceSlot, start: XYZ, end: XYZ, size: number, round = false) {
  const direction = new Vector3(...end).sub(new Vector3(...start));
  const length = direction.length();
  const shape = round
    ? new CylinderGeometry(size, size, length, 10)
    : new BoxGeometry(size, length, size);
  shape.applyQuaternion(
    new Quaternion().setFromUnitVectors(up, direction.multiplyScalar(1 / length)),
  );
  shape.translate((start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2);
  rig.add(slot, shape);
}

function seam(
  rig: Rig,
  slot: ReferenceSlot,
  point: (t: number) => XYZ,
  size: number,
  segments: number,
) {
  const points = Array.from(
    { length: segments + 1 },
    (_, i) => new Vector3(...point(i / segments)),
  );
  rig.add(slot, new TubeGeometry(new CatmullRomCurve3(points), segments * 2, size, 5, false));
}

function patch(
  rig: Rig,
  slot: ReferenceSlot,
  columns: number,
  rows: number,
  point: (u: number, v: number) => XYZ,
) {
  const shape = new PlaneGeometry(1, 1, columns, rows);
  const position = shape.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    position.setXYZ(i, ...point(0.5 + position.getX(i), 0.5 - position.getY(i)));
  }
  shape.computeVertexNormals();
  rig.add(slot, shape);
}

function ball(rig: Rig, slot: ReferenceSlot, radius: number, center: XYZ) {
  rig.add(slot, new SphereGeometry(radius, 10, 6).translate(...center));
}

async function shadeSail(
  rig: Rig,
  { width, height, depth }: IReferenceDimensions,
  solid: boolean,
  accent?: string,
) {
  const foot = Math.min(0.14, width * 0.07, depth * 0.07);
  const mastX = width / 2 - foot;
  const mastZ = depth / 2 - foot;
  const tie = Math.min(0.22, width * 0.08, depth * 0.08);
  const dip = Math.min(0.28, height * 0.085, depth * 0.11);
  const mastTop = (x: number, z: number) => height - ((1 - x * z) / 2) * dip * 0.62;
  const point = (u: number, v: number): XYZ => {
    const x = 2 * u - 1;
    const z = 2 * v - 1;
    const sinU = Math.sin(Math.PI * u);
    const sinV = Math.sin(Math.PI * v);
    return [
      x * (mastX - tie) * (1 - 0.16 * sinV),
      mastTop(x, z) -
        0.09 -
        dip * (0.32 * (sinU + sinV) + 0.36 * sinU * sinV) +
        dip * 0.06 * Math.sin(5 * Math.PI * (u + v)) * (sinU + sinV),
      z * (mastZ - tie) * (1 - 0.16 * sinU),
    ];
  };
  patch(rig, "canvas", 26, 24, point);
  for (const t of [0, 1]) {
    seam(rig, "rope", (i) => point(t, i), 0.013, 18);
    seam(rig, "rope", (i) => point(i, t), 0.013, 18);
  }
  for (const split of [0.34, 0.67]) {
    seam(
      rig,
      "canvas",
      (v) => {
        const p = point(split, v);
        p[1] += 0.004;
        return p;
      },
      0.006,
      18,
    );
  }
  for (const x of sides) {
    for (const z of sides) {
      const top = mastTop(x, z);
      const mast: XYZ = [x * mastX, top - 0.06, z * mastZ];
      const corner = point((x + 1) / 2, (z + 1) / 2);
      rig.block("sandstone", [foot * 2, foot * 0.9, foot * 2], [mast[0], foot * 0.45, mast[2]]);
      rig.block(
        "wood",
        [foot * 0.95, top - 0.024, foot * 0.95],
        [mast[0], (top - 0.024) / 2, mast[2]],
      );
      rig.block("iron", [foot * 1.08, 0.048, foot * 1.08], [mast[0], top - 0.024, mast[2]], 0.01);
      bar(rig, "rope", mast, corner, 0.013, true);
      ball(rig, "rope", 0.024, corner);
    }
  }
  const group = await finishReferenceKit(
    "shade-sail",
    rig,
    ["canvas", "rope", "iron", "wood", "sandstone"],
    solid,
    accent ?? "#a64c3a",
  );
  for (const x of sides) {
    for (const z of sides) {
      referenceAnchor(group, `mount-${z > 0 ? "front" : "back"}-${x > 0 ? "right" : "left"}`, [
        x * mastX,
        mastTop(x, z) - 0.06,
        z * mastZ,
      ]);
    }
  }
  return group;
}

async function banner(
  rig: Rig,
  { width, height, depth }: IReferenceDimensions,
  solid: boolean,
  accent?: string,
) {
  const size = Math.min(width, height);
  const offset = Math.max(size * 0.055, Math.min(depth, size * 0.15));
  const point = (u: number, v: number, lift = 0): XYZ => [
    (u - 0.5) * width * (1 - 0.025 * Math.sin(Math.PI * v)),
    -v * (height - (1 - Math.abs(2 * u - 1)) * size * 0.3),
    offset +
      size *
        (0.021 * Math.cos(u * 6 * Math.PI + v * 1.3) * Math.min(1, 0.3 + v * 6) + 0.036 * v * v) +
      lift,
  ];
  const goldLine = (
    u: (t: number) => number,
    v: (t: number) => number,
    radius: number,
    segments: number,
  ) => seam(rig, "canvas-trim", (t) => point(u(t), v(t), size * 0.007), size * radius, segments);

  patch(rig, "canvas", 36, 26, point);
  for (const u of [0.045, 0.955]) {
    goldLine(
      () => u,
      (t) => t,
      0.009,
      18,
    );
    goldLine(
      () => 0.5 + (u - 0.5) * 0.94,
      (t) => t,
      0.003,
      18,
    );
  }
  for (const [start, end] of [
    [0.042, 0.5],
    [0.5, 0.958],
  ] as const) {
    goldLine(
      (t) => start + (end - start) * t,
      () => 0.986,
      0.008,
      12,
    );
  }
  goldLine(
    (t) => 0.045 + t * 0.91,
    () => 0.07,
    0.009,
    24,
  );

  const emblemAt = (angle: number, radius: number): XYZ => {
    const u = 0.5 + Math.cos(angle) * ((radius * size) / width);
    const rise = height - (1 - Math.abs(2 * u - 1)) * size * 0.3;
    return point(u, (height * 0.43 + Math.sin(angle) * radius * size) / rise, size * 0.009);
  };
  seam(rig, "canvas-trim", (t) => emblemAt(t * Math.PI * 2, 0.225), size * 0.006, 48);
  seam(
    rig,
    "canvas-trim",
    (t) => {
      const angle = t * Math.PI * 2;
      return emblemAt(angle, 0.125 + 0.062 * Math.cos(angle * 8));
    },
    size * 0.008,
    64,
  );
  ball(rig, "canvas-trim", size * 0.023, emblemAt(0, 0));
  for (const x of [-width * 0.56, width * 0.56]) {
    rig.block("iron", [size * 0.062, size * 0.12, size * 0.032], [x, -size * 0.018, size * 0.016]);
    bar(rig, "iron", [x, -size * 0.02, size * 0.015], [x, 0, offset], size * 0.012, true);
    ball(rig, "bronze", size * 0.028, [x, 0, offset]);
  }
  bar(rig, "iron", [-width * 0.565, 0, offset], [width * 0.565, 0, offset], size * 0.018, true);
  const group = await finishReferenceKit(
    "banner",
    rig,
    ["canvas", "canvas-trim", "iron", "bronze"],
    solid,
    accent ?? "#8c2924",
  );
  referenceAnchor(group, "mount-back", [0, 0, 0]);
  return group;
}

function soilRelief(u: number, v: number) {
  return (
    0.018 *
    Math.sin(Math.PI * u) *
    Math.sin(Math.PI * v) *
    (1 + Math.sin(9 * Math.PI * u) * Math.cos(7 * Math.PI * v))
  );
}

function soil(rig: Rig, width: number, height: number, depth: number, center: XYZ) {
  const [x, y, z] = center;
  rig.block("soil", [width, height - 0.004, depth], [x, y - (height + 0.004) / 2, z], 0);
  patch(rig, "soil", 16, 16, (u, v) => [
    x + (u - 0.5) * width,
    y + soilRelief(u, v),
    z + (v - 0.5) * depth,
  ]);
}

function planterWall(
  rig: Rig,
  extent: number,
  edge: number,
  height: number,
  thickness: number,
  lip: number,
  alongX: boolean,
) {
  const course = (
    slot: ReferenceSlot,
    span: number,
    count: number,
    y: number,
    h: number,
    w: number,
  ) => {
    const pitch = span / count;
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5 - count / 2) * pitch;
      const length = pitch - 0.009;
      if (alongX) rig.block(slot, [length, h, w], [x, y, edge], 0.026);
      else rig.block(slot, [w, h, length], [edge, y, x], 0.026);
    }
  };
  const courses = height >= 0.48 ? 3 : 2;
  const brickHeight = (height - lip) / courses;
  for (let row = 0; row < courses; row++) {
    const count = Math.max(2, Math.ceil(extent / 0.48) - (row % 2));
    course("masonry", extent, count, (row + 0.5) * brickHeight, brickHeight, thickness);
  }
  const capExtent = extent + (alongX ? thickness * 0.24 : -thickness * 0.24);
  course(
    "sandstone",
    capExtent,
    Math.max(2, Math.ceil(capExtent / 0.6)),
    height - lip / 2,
    lip,
    thickness * 1.24,
  );
}

async function planter(rig: Rig, { width, height, depth }: IReferenceDimensions, solid: boolean) {
  const thickness = Math.min(0.22, Math.min(width, depth) * 0.18);
  const lip = Math.min(height * 0.21, 0.13);
  const grade = (height - lip) * 0.94;
  for (const sign of sides) {
    planterWall(rig, width, (sign * (depth - thickness)) / 2, height, thickness, lip, true);
    planterWall(
      rig,
      depth - thickness * 2,
      (sign * (width - thickness)) / 2,
      height,
      thickness,
      lip,
      false,
    );
  }
  soil(rig, width - thickness * 1.92, grade, depth - thickness * 1.92, [0, grade, 0]);
  const group = await finishReferenceKit("planter", rig, ["masonry", "sandstone", "soil"], solid);
  referenceAnchor(group, "plant-center", [0, grade + soilRelief(0.5, 0.5), 0]);
  referenceAnchor(group, "edge-front", [0, 0, depth / 2 + thickness * 0.12]);
  referenceAnchor(group, "edge-back", [0, 0, -depth / 2 - thickness * 0.12], Math.PI);
  referenceAnchor(group, "edge-left", [-width / 2 - thickness * 0.12, 0, 0], -Math.PI / 2);
  referenceAnchor(group, "edge-right", [width / 2 + thickness * 0.12, 0, 0], Math.PI / 2);
  return group;
}

async function gardenTrellis(
  rig: Rig,
  { width, height, depth }: IReferenceDimensions,
  solid: boolean,
) {
  const beam = Math.min(0.12, width * 0.06, depth * 0.06, height * 0.12);
  const grade = Math.min(0.195, height * 0.15);
  const rowWidth = width * 0.3;
  const rowDepth = depth - beam * 2;
  const rowX = (width - rowWidth) / 2 - beam;
  const postX = width / 2 - beam;
  const postZ = depth / 2 - beam;
  for (const x of sides) {
    soil(rig, rowWidth, grade, rowDepth, [x * rowX, grade, 0]);
    for (const side of sides) {
      rig.block(
        "wood",
        [beam * 0.45, grade, rowDepth + beam * 0.45],
        [x * rowX + (side * rowWidth) / 2, grade / 2, 0],
        0.01,
      );
      rig.block(
        "wood",
        [rowWidth, grade, beam * 0.45],
        [x * rowX, grade / 2, (side * rowDepth) / 2],
        0.01,
      );
    }
    for (const z of sides) {
      rig.block("sandstone", [beam * 1.7, 0.18, beam * 1.7], [x * postX, 0.09, z * postZ]);
      rig.block(
        "wood",
        [beam, height - beam * 0.7, beam],
        [x * postX, (height - beam * 0.7) / 2, z * postZ],
      );
      const brace = Math.min(0.38, height * 0.23, depth * 0.14, width * 0.14);
      const foot: XYZ = [x * postX, height - brace - beam, z * postZ];
      bar(rig, "wood", foot, [x * (postX - brace), height - beam, z * postZ], beam * 0.53);
      bar(rig, "wood", foot, [x * postX, height - beam, z * (postZ - brace)], beam * 0.53);
    }
    rig.block("wood", [beam, beam, depth], [x * postX, height - beam, 0]);
    rig.block("wood", [width, beam, beam], [0, height - beam, x * postZ]);
  }
  const rafters = Math.max(4, Math.ceil(depth / 0.59));
  const slats = Math.max(2, Math.ceil(rowWidth / 0.27));
  for (let i = 0; i < rafters; i++) {
    const z = postZ * ((2 * i) / (rafters - 1) - 1);
    rig.block("wood", [width, beam * 0.52, beam * 0.65], [0, height - beam * 0.66, z], 0.019);
  }
  for (const x of sides) {
    for (let i = 0; i < slats; i++) {
      const offset = ((i + 0.5 - slats / 2) * rowWidth) / slats;
      rig.block(
        "wood",
        [beam * 0.34, beam * 0.4, depth],
        [x * rowX + offset, height - beam * 0.2, 0],
        0.01,
      );
    }
  }
  const group = await finishReferenceKit(
    "garden-trellis",
    rig,
    ["soil", "wood", "sandstone"],
    solid,
  );
  for (const x of sides) {
    const side = x > 0 ? "right" : "left";
    referenceAnchor(group, `plant-front-${side}`, [
      x * rowX,
      grade + soilRelief(0.5, 0.79),
      rowDepth * 0.29,
    ]);
    referenceAnchor(group, `plant-center-${side}`, [x * rowX, grade + soilRelief(0.5, 0.5), 0]);
    referenceAnchor(group, `plant-back-${side}`, [
      x * rowX,
      grade + soilRelief(0.5, 0.21),
      -rowDepth * 0.29,
    ]);
  }
  return group;
}

async function courtMarker(
  rig: Rig,
  { width }: IReferenceDimensions,
  solid: boolean,
  mark: "A" | "B",
) {
  const radius = width / 2;
  const markShape = new Shape();
  const counter = new Path();
  if (mark === "A") {
    markShape.moveTo(-0.57, -0.52);
    markShape.lineTo(-0.105, 0.54);
    markShape.lineTo(0.105, 0.54);
    markShape.lineTo(0.57, -0.52);
    markShape.lineTo(0.36, -0.52);
    markShape.lineTo(0.24, -0.25);
    markShape.lineTo(-0.24, -0.25);
    markShape.lineTo(-0.36, -0.52);
    markShape.closePath();
    counter.moveTo(-0.17, -0.09);
    counter.lineTo(0.17, -0.09);
    counter.lineTo(0, 0.32);
    counter.closePath();
  } else {
    markShape.moveTo(-0.4, 0.54);
    markShape.lineTo(0.05, 0.54);
    markShape.bezierCurveTo(0.48, 0.54, 0.58, 0.15, 0.29, 0.05);
    markShape.bezierCurveTo(0.63, -0.04, 0.56, -0.53, 0.1, -0.53);
    markShape.lineTo(-0.4, -0.53);
    markShape.closePath();
    counter.moveTo(-0.21, 0.37);
    counter.lineTo(0.04, 0.37);
    counter.bezierCurveTo(0.26, 0.37, 0.29, 0.13, 0.03, 0.13);
    counter.lineTo(-0.21, 0.13);
    counter.closePath();
    const lower = new Path();
    lower.moveTo(-0.21, -0.04);
    lower.lineTo(0.07, -0.04);
    lower.bezierCurveTo(0.36, -0.04, 0.36, -0.36, 0.07, -0.36);
    lower.lineTo(-0.21, -0.36);
    lower.closePath();
    markShape.holes.push(lower);
  }
  markShape.holes.push(counter);
  const surface = 0.008;
  rig.add(
    "paint",
    new RingGeometry(radius * 0.898, radius, 64).rotateX(-Math.PI / 2).translate(0, surface, 0),
  );
  rig.add(
    "paint",
    new ShapeGeometry(markShape, 16)
      .scale(radius, radius, 1)
      .rotateX(-Math.PI / 2)
      .translate(0, surface, 0),
  );
  return finishReferenceKit("court-marker", rig, ["paint"], solid);
}

export async function buildGardenProp(
  id: GardenPropId,
  dims: IReferenceDimensions,
  solid: boolean,
  accent?: string,
  mark: "A" | "B" = "A",
): Promise<Group> {
  const rig = new StaticKitMesh<ReferenceSlot>();
  switch (id) {
    case "shade-sail":
      return shadeSail(rig, dims, solid, accent);
    case "banner":
      return banner(rig, dims, solid, accent);
    case "planter":
      return planter(rig, dims, solid);
    case "garden-trellis":
      return gardenTrellis(rig, dims, solid);
    case "court-marker":
      return courtMarker(rig, dims, solid, mark);
  }
}
