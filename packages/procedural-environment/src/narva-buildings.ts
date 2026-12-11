import {
  BoxGeometry,
  BufferGeometry,
  DodecahedronGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Shape,
  Vector2,
} from "three";
import { civicMural } from "./narva-facade-art.js";
import type { INarvaDimensions, NarvaMesh, NarvaSlot, NarvaState } from "./narva-kit.js";

type XY = [number, number];

function profile(kit: NarvaMesh, slot: NarvaSlot, outline: XY[], depth: number, y = 0, z = 0) {
  const shape = new Shape();
  outline.forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();
  kit.add(
    slot,
    new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, y, z - depth / 2),
  );
}

function panelWeathering(
  kit: NarvaMesh,
  slot: NarvaSlot,
  width: number,
  height: number,
  depth: number,
  center: [number, number, number],
  lowerPanel = false,
) {
  const [x, y] = center;
  const stainX = (kit.next() - 0.5) * width * 0.54;
  const strength = 0.12 + kit.next() * 0.26;
  const tint = 0.79 + kit.next() * 0.21;
  const mesh = new BoxGeometry(
    width,
    height,
    depth,
    Math.ceil(width * 2.6),
    Math.ceil(height * 2.1),
    1,
  );
  kit.add(slot, mesh.translate(...center), 2.7, (px, py) => {
    const top = Math.max(0, Math.min(1, (py - y + height * 0.5) / height));
    const run = Math.exp(-(((px - x - stainX) / 0.235) ** 2));
    const streak = Math.exp(-(((px - x - stainX + width * 0.19) / 0.17) ** 2));
    const tide = lowerPanel ? top ** 2 : (1 - top) ** 2;
    const edge = Math.abs(px - x) > width * 0.42 ? 0.06 : 0;
    return (
      tint - strength * (run + streak * 0.26) * tide - edge - 0.06 * Math.sin(px * 1.22 + py * 2.3)
    );
  });
}

function apartmentWindow(
  kit: NarvaMesh,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  side: number,
  wear: number,
) {
  kit.box("void", [width + 0.015, height + 0.015, 0.048], [x, y, z - side * 0.115]);
  const split = width * (0.42 + kit.next() * 0.17);
  const profile = 0.045;
  const glassY = height - 2 * profile;
  for (const [offset, span] of [
    [-width / 2 + split / 2, split],
    [split / 2, width - split],
  ] as const) {
    const roll = kit.next();
    const covered = roll > 0.82;
    kit.box(
      roll < wear * 0.65 ? "void" : covered ? "canvas" : "glass",
      [span - 0.055, glassY, 0.023],
      [x + offset, y, z - side * 0.087],
      0,
      covered ? 0.37 + kit.next() * 0.2 : 0.38 + kit.next() * 0.27,
    );
    if (covered) {
      kit.box(
        "wood",
        [span - 0.06, 0.065, 0.034],
        [x + offset, y - height * 0.24, z - side * 0.061],
        0,
        0.52,
      );
    }
  }
  for (const offset of [-width / 2 + profile / 2, split - width / 2, width / 2 - profile / 2]) {
    kit.box("frame", [profile, height, 0.043], [x + offset, y, z - side * 0.05]);
    kit.box("steel", [0.01, height, 0.007], [x + offset - profile * 0.35, y, z - side * 0.024]);
  }
  for (const offset of [-height / 2 + profile / 2, height / 2 - profile / 2]) {
    kit.box("frame", [width, profile, 0.048], [x, y + offset, z - side * 0.05]);
  }
  kit.box(
    "aggregate",
    [width + 0.135, 0.069, 0.244],
    [x, y - height / 2 - 0.03, z + side * 0.015],
    0,
    0.8,
  );
}

function facade(
  kit: NarvaMesh,
  x: number,
  floor: number,
  z: number,
  width: number,
  height: number,
  side: number,
  mode: string,
) {
  const y = floor * height;
  const frame = mode === "stairwell" ? "brick" : "concrete";
  const w =
    mode === "end"
      ? 0
      : Math.min(
          width * (mode === "stairwell" ? 0.32 : mode === "panel-paired" ? 0.73 : 0.56),
          3.05,
        );
  const h = height * (mode === "stairwell" ? 0.56 : 0.43);
  const sill = height * 0.27;
  const header = height - sill - h;
  if (mode !== "stairwell") {
    kit.box(
      "plaster",
      [width - 0.068, 0.24, 0.026],
      [x, y + sill * 0.31, z + side * 0.133],
      0,
      0.83 + kit.next() * 0.15,
    );
  }
  panelWeathering(kit, frame, width - 0.02, sill - 0.014, 0.27, [x, y + sill / 2, z], true);
  panelWeathering(kit, frame, width - 0.02, header - 0.014, 0.27, [
    x,
    y + sill + h + header / 2,
    z,
  ]);
  const pier = (width - w) / 2;
  for (const sign of [-1, 1]) {
    panelWeathering(kit, frame, pier - 0.012, h, 0.27, [
      x + (sign * (w + pier)) / 2,
      y + sill + h / 2,
      z,
    ]);
  }
  if (mode === "panel-paired") {
    for (const sign of [-1, 1])
      apartmentWindow(
        kit,
        x + (sign * w) / 4,
        y + sill + h / 2,
        z + side * 0.134,
        w / 2 - 0.07,
        h,
        side,
        0.24,
      );
  } else if (w) apartmentWindow(kit, x, y + sill + h / 2, z + side * 0.134, w, h, side, 0.22);
  if (mode === "balcony" && floor > 0) {
    const width = w + 0.46;
    const slab = z + side * 0.62;
    kit.box("concrete", [width, 0.15, 1.2], [x, y + 0.15, slab]);
    kit.box("paint", [width - 0.07, 0.65, 0.049], [x, y + 0.57, z + side * 1.18]);
    for (const edge of [-width / 2, width / 2]) {
      kit.box("steel", [0.045, 0.78, 1.1], [x + edge, y + 0.61, slab]);
    }
    kit.box("steel", [width, 0.045, 0.06], [x, y + 0.99, z + side * 1.18]);
  }
}

export function apartment(
  kit: NarvaMesh,
  dimensions: INarvaDimensions,
  state: NarvaState,
  mode: string,
) {
  const { width, height, depth, floors } = dimensions;
  const pitch = height;
  const count = mode === "apartment" ? Math.max(4, Math.round(width / 3.55)) : 1;
  const bay = width / count;
  const damageSide = kit.next() > 0.5 ? 1 : -1;
  const local = mode !== "apartment";
  const bayFloors: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = (i + 0.5) * bay - width / 2;
    const edge = damageSide > 0 ? count - i - 1 : i;
    const style = local ? mode : i % 5 === 2 ? "stairwell" : i % 3 === 0 ? "balcony" : "panel";
    const surviving =
      state === "ruined"
        ? Math.max(1, Math.ceil(floors * ([0.48, 0.15, 0.38, 0.22, 0.62][edge] ?? 0.78)))
        : floors - (state === "damaged" ? ([1, Math.ceil(floors * 0.6), 2][edge] ?? 0) : 0);
    bayFloors.push(surviving);
    for (let floor = 0; floor < surviving; floor++) {
      const base = floor * pitch;
      const exposed =
        (state === "ruined" && floor >= Math.max(0, surviving - (edge < 4 ? 2 : 1))) ||
        (state === "damaged" && edge < 3 && floor >= Math.max(1, surviving - 2));
      const openFront = exposed && (edge === 1 || (state === "ruined" && edge === 3));
      const z = depth / 2 - 0.135;
      if (exposed)
        fracturedSlab(
          kit,
          x,
          base,
          bay,
          depth,
          damageSide,
          openFront,
          floor > 0 && floor === surviving - 1 && (edge === 0 || edge === 2) ? pitch : 0,
        );
      else kit.box("aggregate", [bay - 0.035, 0.21, depth - 0.03], [x, base + 0.105, -0.05]);
      if (exposed && !openFront) {
        const margin = x - damageSide * bay * 0.36;
        const remnant = pitch * (0.42 + kit.next() * 0.38);
        const edgeWidth = bay * (0.17 + kit.next() * 0.12);
        profile(
          kit,
          "concrete",
          [
            [margin - edgeWidth / 2, 0.23],
            [margin + edgeWidth / 2, 0.23],
            [margin + edgeWidth / 2, remnant * 0.57],
            [margin + edgeWidth * 0.15, remnant * 0.63],
            [margin + edgeWidth * 0.24, remnant],
            [margin - edgeWidth * 0.42, remnant - 0.15],
          ],
          0.27,
          base,
          z,
        );
      } else if (!exposed) {
        facade(kit, x, floor, z, bay, pitch, 1, style);
      }
      facade(kit, x, floor, -z, bay, pitch, -1, exposed && edge === 0 ? "end" : "panel");
      const wallX = x - bay / 2 + 0.11;
      if (!local || mode === "end" || mode === "corner") {
        if (exposed) fracturedPartition(kit, wallX, base, pitch, depth, damageSide, openFront);
        else
          kit.box(
            "concrete",
            [0.21, pitch - 0.23, depth - 0.42],
            [wallX, base + pitch / 2 + 0.1, 0],
            0,
            0.98,
          );
      }
      if (exposed && !openFront) {
        const partition = -depth * 0.17;
        const opening = Math.min(0.88, bay * 0.29);
        const crest = pitch * (0.72 + kit.next() * 0.2);
        // Surviving interior masonry wraps a doorway, with a torn crest above the lintel.
        profile(
          kit,
          "brick",
          [
            [x - bay / 2 + 0.22, 0.23],
            [x - opening / 2, 0.23],
            [x - opening / 2, pitch * 0.67],
            [x + opening / 2, pitch * 0.67],
            [x + opening / 2, 0.23],
            [x + bay / 2 - 0.2, 0.23],
            [x + bay / 2 - 0.2, crest * 0.77],
            [x + bay * 0.24, crest * 0.85],
            [x + bay * 0.1, crest - 0.07],
            [x - bay * 0.14, crest],
            [x - bay * 0.27, crest * 0.88],
            [x - bay / 2 + 0.22, crest * 0.93],
          ],
          0.18,
          base,
          partition,
        );
        kit.box("concrete", [opening + 0.3, 0.14, 0.2], [x, base + pitch * 0.67 + 0.07, partition]);
        kit.box(
          "wood",
          [bay - 0.5, 0.055, depth * 0.22],
          [x, base + 0.255, -depth * 0.32],
          0,
          0.47,
        );
      }
    }
    const top = surviving * pitch;
    if (state === "intact" || (state === "damaged" && edge > 2)) {
      kit.box("roof", [bay, 0.19, depth - 0.1], [x, top - 0.095, 0]);
      for (const z of [-depth / 2 + 0.12, depth / 2 - 0.12]) {
        kit.box("concrete", [bay, 0.24, 0.23], [x, top + 0.12, z]);
        kit.box("steel", [bay, 0.037, 0.29], [x, top + 0.254, z]);
      }
      if (i % 3 === 0) {
        kit.box("concrete", [0.68, 0.47, 0.6], [x, top + 0.235, -depth * 0.21]);
        kit.box("void", [0.39, 0.16, 0.022], [x, top + 0.28, -depth * 0.21 + 0.308]);
        for (const band of [-0.05, 0, 0.05])
          kit.box("steel", [0.41, 0.011, 0.031], [x, top + 0.28 + band, -depth * 0.21 + 0.316]);
        kit.box("steel", [0.78, 0.092, 0.7], [x, top + 0.51, -depth * 0.21]);
      }
    }
    if (state !== "intact" && edge < (state === "ruined" ? count * 0.85 : 3)) {
      collapseFan(
        kit,
        x,
        depth,
        bay,
        state === "ruined" ? 0.1 + 1.25 * (1 - edge / count) ** 2 : ([0.65, 1.35, 0.55][edge] ?? 0),
      );
    }
  }
  if (!local) {
    const endFloors = bayFloors[count - 1] ?? floors;
    for (let floor = 0; floor < endFloors; floor++) {
      const y = (floor + 0.5) * pitch;
      if (
        (state === "ruined" && (damageSide > 0 || floor === endFloors - 1)) ||
        (state === "damaged" && damageSide > 0 && floor >= Math.max(1, floors - 3))
      ) {
        fracturedPartition(kit, width / 2 - 0.105, floor * pitch, pitch, depth, -1);
        continue;
      }
      for (let panel = 0; panel < 3; panel++) {
        const z = ((panel - 1) * depth) / 3;
        const geometry = new BoxGeometry(0.21, pitch - 0.018, depth / 3 - 0.014, 1, 6, 11);
        kit.add("concrete", geometry.translate(width / 2 - 0.105, y, z), 2.7, (_x, py, pz) => {
          const age = 0.89 + 0.08 * Math.sin((panel + floor * 0.21) * 5.2);
          const stain = Math.exp(-(((pz - z + depth * 0.05) * 8) ** 2));
          return age - 0.28 * stain * (0.5 + (py - y) / pitch);
        });
      }
    }
    if (state === "intact")
      for (const x of [-width / 2, width / 2]) {
        for (let floor = 1; floor < floors; floor++) {
          kit.box("steel", [0.027, pitch * 0.86, 0.12], [x, (floor + 0.47) * pitch, depth * 0.3]);
        }
      }
  }
  kit.anchor("wall-left", [-width / 2, 0, 0], -Math.PI / 2);
  kit.anchor("wall-right", [width / 2, 0, 0], Math.PI / 2);
  kit.anchor("front", [0, 0, depth / 2]);
}

function fracturedPartition(
  kit: NarvaMesh,
  x: number,
  base: number,
  height: number,
  depth: number,
  side: number,
  openFront = false,
) {
  const rear = -depth / 2 + 0.21;
  const reach = openFront
    ? -depth * 0.22
    : depth * (side > 0 ? 0.28 : 0.06) + kit.next() * depth * 0.05;
  const shoulder = rear + depth * (openFront ? 0.11 : 0.28 + kit.next() * 0.17);
  const outline: XY[] = [
    [-rear, 0.23],
    [-reach, 0.23],
    [-reach + 0.13, height * (0.16 + kit.next() * 0.18)],
    [-reach + depth * 0.12, height * 0.32],
    [-reach + depth * 0.16, height * 0.26],
    [-shoulder - 0.25, height * 0.61],
    [-shoulder + 0.07, height * 0.58],
    [-shoulder + 0.21, height * 0.85],
    [-rear - depth * 0.14, height - 0.02],
    [-rear, height - 0.02],
  ];
  const shape = new Shape(outline.map(([u, v]) => new Vector2(u, v)));
  kit.add(
    "concrete",
    new ExtrudeGeometry(shape, { depth: 0.21, bevelEnabled: false })
      .translate(0, 0, -0.105)
      .rotateY(Math.PI / 2)
      .translate(x, base, 0),
    3.2,
    0.82,
  );
  for (const [u, v] of outline.slice(3, 8)) {
    kit.beam(
      "rust",
      [x, base + v - 0.12, -u - 0.1],
      [x + 0.055, base + v + 0.13, -u + 0.19],
      0.016,
    );
  }
}

function fracturedSlab(
  kit: NarvaMesh,
  x: number,
  floor: number,
  bay: number,
  depth: number,
  side: number,
  openFront = false,
  fallenStorey = 0,
) {
  const w = bay * 0.5 - 0.018;
  const rear = -depth * 0.5;
  const front = depth * 0.5;
  const outline: XY[] = openFront
    ? [
        [-w, rear],
        [w, rear],
        [w, -depth * 0.14],
        [w * 0.45, -depth * 0.19],
        [w * 0.14, -depth * 0.13],
        [-w * 0.52, -depth * 0.11],
        [-w, -depth * 0.17],
      ]
    : [
        [-w, rear],
        [w, rear],
        [w, (0.09 + kit.next() * 0.13) * depth],
        [w * 0.62, (0.17 + kit.next() * 0.12) * depth],
        [w * 0.31, (0.18 + kit.next() * 0.15) * depth],
        [w * 0.09, (0.24 + kit.next() * 0.13) * depth],
        [-w * 0.38, (0.31 + kit.next() * 0.12) * depth],
        [-w * 0.4, front],
        [-w, front],
      ];
  const shape = new Shape();
  outline.forEach(([u, v], i) => {
    if (i === 0) shape.moveTo(u * side, -v);
    else shape.lineTo(u * side, -v);
  });
  shape.closePath();
  kit.add(
    "aggregate",
    new ExtrudeGeometry(shape, { depth: 0.23, bevelEnabled: false })
      .rotateX(-Math.PI / 2)
      .translate(x, floor, 0),
    1.55,
    0.76,
  );
  if (fallenStorey > 0) {
    // Both ends land on retained rear slabs, one storey apart.
    const run = depth * 0.18;
    const length = Math.hypot(fallenStorey, run);
    const remnant = new Shape([
      new Vector2(-w * 0.64, 0),
      new Vector2(w * 0.62, 0),
      new Vector2(w * 0.49, -length),
      new Vector2(-w * 0.51, -length),
    ]);
    kit.add(
      "aggregate",
      new ExtrudeGeometry(remnant, { depth: 0.17, bevelEnabled: false })
        .rotateX(-Math.PI / 2 + Math.atan2(fallenStorey, run))
        .translate(x, floor + 0.2, -depth * 0.32),
      1.55,
      0.72,
    );
  }
  for (const [u, v] of outline.slice(2, -1)) {
    const reach = 0.23 + kit.next() * 0.4;
    kit.beam(
      "rust",
      [x + u * side, floor + 0.13, v - 0.18],
      [x + u * side, floor + 0.13, v + reach],
      0.018,
    );
    kit.beam(
      "rust",
      [x + u * side, floor + 0.13, v + reach],
      [x + u * side + 0.08, floor + 0.02, v + reach + 0.13],
      0.018,
    );
  }
}

function collapseFan(kit: NarvaMesh, x: number, depth: number, bay: number, mass: number) {
  for (let n = 0; n < Math.ceil(21 * mass); n++) {
    const fall = kit.next();
    const span = (0.28 + kit.next() ** 2 * 1.52) * mass;
    const z = depth * 0.43 + fall ** 1.75 * (2 + mass * 2.7);
    const spread = (kit.next() - 0.5) * bay * (0.52 + 0.5 * fall);
    const lift = (1 - fall) ** 2 * (0.19 + kit.next() * 1.06) * mass;
    const outline: XY[] = [
      [-span * 0.63, 0],
      [span * 0.48, 0.06],
      [span * 0.59, span * 0.29],
      [0, span * 0.42],
      [-span * 0.42, span * 0.21],
    ];
    const shape = new Shape(outline.map(([u, v]) => new Vector2(u, v)));
    const fragment = new ExtrudeGeometry(shape, { depth: span * 0.66, bevelEnabled: false });
    fragment
      .rotateY(kit.next() * Math.PI)
      .rotateZ((kit.next() - 0.5) * 1.15)
      .translate(x + spread, Math.max(span * 0.27, lift), z);
    fragment.computeBoundingBox();
    if (fragment.boundingBox && fragment.boundingBox.min.y < 0)
      fragment.translate(0, -fragment.boundingBox.min.y, 0);
    kit.add(n % 7 === 0 ? "brick" : "aggregate", fragment, 0.98, 0.8 + kit.next() * 0.19);
  }
  rubble(kit, x, depth * 0.54 + mass * 0.3, bay * 0.85, 2.1 + mass * 1.8, Math.ceil(85 * mass));
}

export function rubble(
  kit: NarvaMesh,
  x: number,
  z: number,
  width: number,
  depth: number,
  count: number,
) {
  for (let index = 0; index < count; index++) {
    const rx = kit.next() - 0.5;
    const rz = kit.next() - 0.5;
    const span = 0.12 + kit.next() ** 2 * 0.75;
    const height = 0.06 + kit.next() * span * 0.53;
    const shape = new Shape();
    shape.moveTo(-span / 2, -height / 2);
    shape.lineTo(span * 0.28, -height / 2);
    shape.lineTo(span / 2, height * 0.27);
    shape.lineTo(span * 0.04, height / 2);
    shape.lineTo(-span * 0.42, height * 0.21);
    shape.closePath();
    const thickness = span * (0.4 + kit.next() * 0.48);
    const g = new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
    g.translate(0, 0, -thickness / 2)
      .rotateY(kit.next() * Math.PI)
      .translate(x + rx * width, height / 2, z + rz * depth);
    kit.add(index % 6 === 0 ? "brick" : index % 4 === 0 ? "concrete" : "aggregate", g, 1.1);
  }
}

function roof(
  kit: NarvaMesh,
  width: number,
  depth: number,
  eave: number,
  rise: number,
  hip = false,
) {
  if (hip) {
    const w = width / 2;
    const d = depth / 2;
    const upper = Math.min(w, d) * 0.23;
    const points = [
      [-w, eave, -d],
      [-w, eave, d],
      [-upper, eave + rise, 0],
      [-w, eave, d],
      [w, eave, d],
      [upper, eave + rise, 0],
      [-w, eave, d],
      [upper, eave + rise, 0],
      [-upper, eave + rise, 0],
      [w, eave, d],
      [w, eave, -d],
      [upper, eave + rise, 0],
      [w, eave, -d],
      [-w, eave, -d],
      [-upper, eave + rise, 0],
      [w, eave, -d],
      [-upper, eave + rise, 0],
      [upper, eave + rise, 0],
    ];
    const geometry = faces(points.flat());
    const uv = geometry.getAttribute("uv");
    const metres = 3.4;
    // U follows each eave and V measures distance along its slope.
    const longSlope = Math.hypot(d, rise);
    const hipSlope = Math.hypot(w - upper, rise);
    for (const [i, point] of points.entries()) {
      const [x = 0, y = 0, z = 0] = point;
      const u = i < 3 ? z : i < 9 ? x : i < 12 ? -z : -x;
      const slope = i < 3 || (i >= 9 && i < 12) ? hipSlope : longSlope;
      uv.setXY(i, u / metres, ((y - eave) * slope) / (rise * metres));
    }
    kit.add("tile", geometry, metres, 1, true);
    return;
  }
  profile(
    kit,
    "tile",
    [
      [-width / 2, -0.09],
      [width / 2, -0.09],
      [0, rise],
    ],
    depth,
    eave,
  );
}

export function faces(points: number[], reverse = false): BufferGeometry {
  const g = new BufferGeometry();
  if (reverse)
    for (let i = 0; i < points.length; i += 9) {
      const first = points.slice(i, i + 3);
      points.splice(i, 6, ...points.slice(i + 3, i + 6), ...first);
    }
  g.setAttribute("position", new Float32BufferAttribute(points, 3));
  g.setAttribute("uv", new Float32BufferAttribute(new Float32Array((points.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}

function towerFace(
  kit: NarvaMesh,
  width: number,
  halfDepth: number,
  foot: number,
  crest: number,
  turn: number,
) {
  const skin = Math.min(0.46, width * 0.14);
  const face = halfDepth - 0.155;
  const body = crest - foot;
  const levels = 4;
  const bay = body / levels;
  const span = width - 0.31;
  const slit = Math.min(0.94, span * 0.104);
  const box = (
    slot: NarvaSlot,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    tone = 1,
  ) => {
    const weatheredWall = slot === "stone" && w > 1.5 && h > 0.7 && d === skin;
    const geometry = new BoxGeometry(
      w,
      h,
      d,
      weatheredWall ? Math.ceil(w * 2) : 1,
      weatheredWall ? Math.ceil(h * 2) : 1,
    )
      .translate(x, y, z)
      .rotateY(turn);
    kit.add(
      slot,
      geometry,
      2.7,
      weatheredWall
        ? (px, py, pz) => {
            const across = px * Math.cos(turn) - pz * Math.sin(turn);
            const damp = Math.max(0, 1 - (py - foot) / (body * 0.36));
            const variation = 0.5 + 0.5 * Math.sin(across * 1.4 + 0.8 * Math.sin(py * 0.6 + turn));
            const runoff = Math.max(0, Math.sin(across * 2.7 - turn) - 0.6);
            return tone - damp * (0.1 + 0.32 * variation) - 0.21 * runoff;
          }
        : tone,
    );
  };
  for (let level = 0; level < levels; level++) {
    const floor = foot + level * bay;
    const opening = Math.min(bay * 0.39, 1.55);
    const center = floor + bay * 0.52;
    const lower = center - opening / 2;
    const higher = center + opening / 2;
    box(
      "stone",
      span,
      lower - floor,
      skin,
      0,
      (floor + lower) / 2,
      face - skin / 2,
      0.94 + 0.06 * kit.next(),
    );
    box("stone", span, floor + bay - higher, skin, 0, (floor + bay + higher) / 2, face - skin / 2);
    const separation = span * 0.21;
    box("stone", separation * 2 - slit, opening, skin, 0, center, face - skin / 2);
    const pier = span / 2 - separation - slit / 2;
    for (const side of [-1, 1]) {
      const x = side * separation;
      box("stone", pier, opening, skin, x + (side * (slit + pier)) / 2, center, face - skin / 2);
      box("void", slit, opening, 0.03, x, center, face - skin * 0.91);
      box("aggregate", slit + 0.16, 0.09, skin + 0.19, x, lower, face - skin / 2 + 0.05);
      box("stone", slit + 0.22, 0.18, 0.14, x, higher + 0.01, face + 0.035, 0.87);
      for (const jamb of [-1, 1]) {
        for (let joint = 0; joint < 3; joint++) {
          const edge = opening / 3;
          box(
            "stone",
            0.1 + (joint % 2) * 0.08,
            edge - 0.008,
            0.12,
            x + jamb * (slit / 2 + 0.032),
            lower + (joint + 0.5) * edge,
            face + 0.028,
            0.86 + 0.13 * kit.next(),
          );
        }
      }
    }
  }
  const cornice = crest - 0.64;
  box("stone", width + 0.08, 0.21, 0.29, 0, cornice + 0.19, face + 0.03);
  box("aggregate", width + 0.33, 0.11, 0.34, 0, cornice + 0.35, face + 0.055);
  const corbels = Math.max(4, Math.floor(width / 1.14));
  for (let i = 0; i < corbels; i++) {
    const x = width * ((i + 0.5) / corbels - 0.5);
    box("stone", 0.27, 0.54, 0.41, x, cornice - 0.09, face + 0.04, 0.84 + kit.next() * 0.16);
    box("aggregate", 0.34, 0.13, 0.45, x, cornice + 0.18, face + 0.078);
  }
}
function towerDormers(kit: NarvaMesh, width: number, depth: number, eave: number, rise: number) {
  const half = Math.min(1.24, width * 0.15);
  const spring = half * 1.47;
  const peak = spring + half * 0.87;
  const projection = depth * 0.24;
  const face = depth * 0.43;
  const sill = eave + rise * (1 - face / (depth / 2 + 0.435)) - spring * 0.12;
  for (const sign of [-1, 1]) {
    profile(
      kit,
      "wood",
      [
        [-half, 0],
        [half, 0],
        [half, spring],
        [0, peak],
        [-half, spring],
      ],
      projection,
      sill,
      sign * (face - projection / 2),
    );
    const front = sign * face;
    kit.box("frame", [half * 1.08, spring * 0.92, 0.16], [0, sill + spring * 0.52, front]);
    kit.box(
      "void",
      [half * 0.81, spring * 0.69, 0.08],
      [0, sill + spring * 0.53, front + sign * 0.072],
    );
    kit.box(
      "wood",
      [half * 0.12, spring * 0.7, 0.12],
      [0, sill + spring * 0.54, front + sign * 0.093],
    );
    kit.box(
      "aggregate",
      [half * 1.23, 0.075, 0.23],
      [0, sill + spring * 0.13, front + sign * 0.076],
    );
    const run = half + 0.13;
    const riseAbove = peak - spring;
    const length = Math.hypot(run, riseAbove);
    for (const side of [-1, 1]) {
      const slope = new BoxGeometry(length + 0.06, 0.105, projection + 0.42)
        .rotateZ(-side * Math.atan2(riseAbove, run))
        .translate(
          (side * run) / 2,
          sill + (peak + spring) / 2 + 0.08,
          sign * (face - projection / 2),
        );
      kit.add("tile", slope, 2.1);
    }
  }
}

function towerPlinth(kit: NarvaMesh, width: number, depth: number, height: number) {
  for (const turn of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const side = Math.cos(turn) ** 2 > 0.5;
    const span = side ? width : depth;
    const face = (side ? depth : width) / 2;
    const count = Math.ceil(span / 0.78);
    for (let course = 0; course < 3; course++) {
      const pitch = span / count;
      for (let i = 0; i < count; i++) {
        const x = ((i + 0.5) / count - 0.5) * span + (kit.next() - 0.5) * pitch * 0.24;
        const y = height * (0.16 + 0.29 * course + kit.next() * 0.15);
        const z = face - 0.15 - course * 0.055;
        const block = new DodecahedronGeometry(1, 0)
          .rotateY(kit.next() * 0.7)
          .scale(pitch * (0.49 + kit.next() * 0.13), height * 0.24, 0.32)
          .translate(x, y, z)
          .rotateY(turn);
        kit.add("stone", block, 2.7, 0.38 + kit.next() * 0.34);
      }
    }
  }
}

export function landmark(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
  state: NarvaState,
) {
  const tower = mode === "keep" || mode === "turret";
  const foot = Math.min(0.42, height * 0.08);
  kit.box("stone", [width, foot, depth], [0, foot / 2, 0]);
  if (tower) {
    towerPlinth(kit, width, depth, Math.min(1.35, height * 0.068));
    const eave = height * 0.74;
    const crest = state === "ruined" ? eave * 0.64 : eave;
    const quoins = Math.ceil(crest / 0.63);
    for (let course = 1; course < quoins; course++) {
      const lift = crest / quoins;
      const span = course % 2 === 0 ? 0.74 : 0.43;
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          kit.box(
            "stone",
            [span, lift - 0.046, 1.16 - span],
            [
              x * (width / 2 + 0.025 - span / 2),
              (course + 0.5) * lift,
              z * (depth / 2 + 0.025 - (1.16 - span) / 2),
            ],
            0,
            0.8 + kit.next() * 0.18,
          );
        }
    }
    for (const angle of [0, Math.PI]) towerFace(kit, width, depth / 2, foot, crest, angle);
    for (const angle of [Math.PI / 2, -Math.PI / 2])
      towerFace(kit, depth, width / 2, foot, crest, angle);
    kit.box("stone", [width - 0.1, 0.26, depth - 0.1], [0, crest - 0.13, 0]);
    if (state !== "intact") rubble(kit, 0, depth * 0.58, width, depth * 0.65, 50);
    if (state !== "ruined") {
      roof(kit, width + 0.87, depth + 0.87, eave - 0.02, height - eave, true);
      for (const side of [-1, 1]) {
        kit.box("wood", [width + 0.87, 0.085, 0.16], [0, eave - 0.067, side * (depth / 2 + 0.366)]);
        kit.box("wood", [0.16, 0.085, depth + 0.76], [side * (width / 2 + 0.366), eave - 0.067, 0]);
      }
      towerDormers(kit, width, depth, eave, height - eave);
      kit.beam("steel", [-width * 0.09, height, 0], [width * 0.09, height, 0], 0.083);
      for (const x of [-width * 0.1, width * 0.1])
        kit.cylinder("steel", 0.052, height * 0.028, [x, height * 1.003, 0], 8, 0.012);
    }
    kit.anchor("top", [0, state === "ruined" ? crest : height, 0]);
    return;
  }
  const gate = mode === "gatehouse";
  const breached = !gate && state === "ruined";
  const crest = height * 0.84;
  const hole = gate ? Math.min(width * 0.36, crest * 0.88) : 0;
  if (gate) {
    const spring = Math.min(crest * 0.48, crest - hole / 2 - 0.25);
    const radius = hole / 2;
    const arch = Array.from({ length: 15 }, (_, i): XY => {
      const angle = (Math.PI * i) / 14;
      return [Math.cos(angle) * radius, spring + Math.sin(angle) * radius];
    });
    profile(
      kit,
      "stone",
      [
        [-width / 2, foot],
        [-width / 2, crest],
        [width / 2, crest],
        [width / 2, foot],
        [radius, foot],
        [radius, spring],
        ...arch.slice(1),
        [-radius, foot],
      ],
      depth,
    );
    for (const sign of [-1, 1]) {
      for (let j = 0; j < 17; j++) {
        const a = (j * Math.PI) / 17 + 0.008;
        const b = ((j + 1) * Math.PI) / 17 - 0.008;
        const outer = radius + Math.min(0.38, radius * 0.25);
        profile(
          kit,
          "stone",
          [
            [Math.cos(a) * radius, spring + Math.sin(a) * radius],
            [Math.cos(a) * outer, spring + Math.sin(a) * outer],
            [Math.cos(b) * outer, spring + Math.sin(b) * outer],
            [Math.cos(b) * radius, spring + Math.sin(b) * radius],
          ],
          0.26,
          0,
          (sign * depth) / 2,
        );
      }
      const courses = Math.ceil((spring - foot) / 0.43);
      for (const side of [-1, 1])
        for (let row = 0; row < courses; row++) {
          const lift = (spring - foot) / courses;
          const bond = row % 2 === 0 ? 0.42 : 0.29;
          kit.box(
            "stone",
            [bond, lift - 0.018, 0.3],
            [side * (radius + bond / 2), foot + (row + 0.5) * lift, (sign * depth) / 2],
            0,
            0.78 + kit.next() * 0.18,
          );
        }
    }
    kit.anchor("passage-front", [0, foot, depth / 2]);
    kit.anchor("passage-rear", [0, foot, -depth / 2], Math.PI);
  } else if (breached) {
    const edge: XY[] = Array.from({ length: 27 }, (_, i) => {
      const x = width * (i / 26 - 0.5);
      const shoulder = Math.min(1, Math.max(0, (Math.abs(x / width - 0.045) - 0.09) / 0.3));
      const y =
        i === 0 || i === 26
          ? crest
          : foot + 0.38 + shoulder * (crest - foot - 0.38) + (kit.next() - 0.5) * height * 0.11;
      return [x, Math.min(crest, Math.max(foot + 0.25, y))];
    });
    profile(
      kit,
      "stone",
      [[-width / 2, foot], [width / 2, foot], ...edge.slice().reverse()],
      depth - 0.1,
    );
    // Broken facing exposes the coarse rubble core across the full wall thickness.
    for (const [x, y] of edge.slice(1, -1)) {
      for (let layer = 0; layer < 4; layer++) {
        const chunk = new DodecahedronGeometry(1, 0)
          .rotateY(kit.next() * Math.PI)
          .scale(width / 52, 0.15 + kit.next() * 0.22, depth / 7)
          .translate(x, y - 0.05, depth * ((layer + 0.5) / 4 - 0.5));
        kit.add("stone", chunk, 2.7, 0.63 + kit.next() * 0.27);
      }
    }
    for (let i = 0; i < 65; i++) {
      const x = (kit.next() - 0.5) * width * 0.64;
      const z = (kit.next() - 0.5) * depth * 2.4;
      const size = 0.17 + kit.next() * 0.38;
      const pile =
        Math.max(0, 1 - Math.abs(x) / (width * 0.32)) * Math.max(0, 1 - Math.abs(z) / depth);
      const block = new DodecahedronGeometry(1, 0)
        .rotateY(kit.next() * Math.PI)
        .scale(size * 1.4, size * 0.65, size)
        .translate(x, size * 0.65 + pile * 0.48, z);
      kit.add("stone", block, 2.7, 0.64 + kit.next() * 0.3);
    }
  } else {
    const wall = new BoxGeometry(
      width,
      crest - foot,
      depth - 0.1,
      Math.ceil(width * 2),
      Math.ceil(height * 2),
    ).translate(0, (crest + foot) / 2, 0);
    kit.add(
      "stone",
      wall,
      2.7,
      (x, y) =>
        0.96 - Math.max(0, 1 - y / (height * 0.35)) * (0.16 + 0.12 * Math.sin(x * 0.8) ** 2),
    );
  }
  const count = Math.max(4, Math.round(width / 1.35));
  for (let i = 0; i < count; i++) {
    const x = width * ((i + 0.5) / count - 0.5);
    if (breached && Math.abs(x) < width * 0.4) continue;
    kit.box(
      "stone",
      [width / count - 0.018, 0.2, depth - 0.08],
      [x, crest - 0.1, 0],
      0,
      0.78 + kit.next() * 0.13,
    );
    if (state !== "intact" && kit.next() < 0.24) continue;
    const h = state === "ruined" ? height * (0.06 + kit.next() * 0.1) : height - crest;
    for (const z of [-depth / 2 + 0.22, depth / 2 - 0.22]) {
      kit.box("stone", [width / count - 0.016, h * 0.27, 0.41], [x, crest + h * 0.135, z]);
      kit.box("stone", [(width / count) * 0.55, h, 0.41], [x, crest + h / 2, z]);
      kit.box("stone", [(width / count) * 0.59, 0.1, 0.48], [x, crest + h - 0.04, z], 0, 0.78);
    }
  }
  if (state !== "intact") rubble(kit, 0, depth * 0.61, width, depth, 42);
  kit.anchor("wall-left", [-width / 2, 0, 0], -Math.PI / 2);
  kit.anchor("wall-right", [width / 2, 0, 0], Math.PI / 2);
}

function buildingBox(
  kit: NarvaMesh,
  slot: NarvaSlot,
  size: [number, number, number],
  center: [number, number, number],
  turn: number,
  shade = 1,
  sills: readonly XY[] = [],
) {
  const [x, y, z] = center;
  if (slot === "glass") {
    // Pane-local UVs keep deposited dirt at the frame on every elevation.
    const geometry = new BoxGeometry(...size).translate(x, y, z).rotateY(turn);
    kit.add(slot, geometry, 1, 0.9 + shade * 0.1, true);
    return;
  }
  if ((slot === "plaster" || slot === "concrete") && size[2] === 0.5) {
    const [width, height, depth] = size;
    const geometry = new BoxGeometry(
      width,
      height,
      depth,
      Math.max(1, Math.ceil(width * 5)),
      Math.max(1, Math.ceil(height * 5)),
      1,
    )
      .translate(x, y, z)
      .rotateY(turn);
    kit.add(slot, geometry, 2.7, (px, py, pz) => {
      const across = px * Math.cos(turn) - pz * Math.sin(turn);
      const base = Math.exp(-Math.max(0, py - 0.18) / 0.32) * 0.42;
      let runoff = 0;
      for (const [edge, sill] of sills) {
        if (py > sill) continue;
        const distance = (across - edge) / 0.12;
        runoff = Math.max(
          runoff,
          Math.exp(-distance * distance) * Math.exp(-(sill - py) / 0.65) * 0.32,
        );
      }
      return shade * (1 - base - runoff);
    });
    return;
  }
  kit.box(
    slot,
    size,
    [x * Math.cos(turn) + z * Math.sin(turn), y, z * Math.cos(turn) - x * Math.sin(turn)],
    turn,
    shade,
  );
}

function buildingWindow(
  kit: NarvaMesh,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  storefront = false,
  turn = 0,
) {
  const box = (
    slot: NarvaSlot,
    size: [number, number, number],
    center: [number, number, number],
    _rotation = 0,
    shade = 1,
  ) => buildingBox(kit, slot, size, center, turn, shade);
  box("void", [width, height, 0.035], [x, y, z - 0.12]);
  const panes = storefront ? 3 : 2;
  const span = width / panes;
  for (let pane = 0; pane < panes; pane++) {
    const center = x - width / 2 + (pane + 0.5) * span;
    box(
      "glass",
      [span - 0.065, height - 0.1, 0.025],
      [center, y, z - 0.07],
      0,
      0.43 + kit.next() * 0.23,
    );
  }
  for (let post = 0; post <= panes; post++)
    box("frame", [0.055, height, 0.075], [x - width / 2 + post * span, y, z - 0.025], 0, 0.65);
  for (const sign of [-1, 1])
    box("frame", [width, 0.055, 0.075], [x, y + sign * (height / 2 - 0.025), z - 0.025], 0, 0.65);
  if (height > 1.2) box("frame", [width, 0.055, 0.075], [x, y + height * 0.25, z - 0.025], 0, 0.65);
}

function secondaryElevation(
  kit: NarvaMesh,
  span: number,
  face: number,
  height: number,
  mode: string,
  turn: number,
  rear: boolean,
) {
  const house = mode === "house" || mode === "shed";
  const slot: NarvaSlot = house ? "plaster" : mode === "warehouse" ? "brick" : "concrete";
  const count = Math.max(2, Math.round(span / (house ? 3.7 : 4.6)));
  const pitch = span / count;
  let sills: XY[] = [];
  const box = (
    material: NarvaSlot,
    size: [number, number, number],
    center: [number, number, number],
    shade = 1,
  ) => buildingBox(kit, material, size, center, turn, shade, sills);
  for (let bay = 0; bay < count; bay++) {
    const x = (bay + 0.5) * pitch - span / 2;
    const service = !house && rear && bay === Math.floor(count / 2);
    const sill = service ? 0.18 : house ? 0.88 : height * 0.51;
    const top = service ? Math.min(2.6, height * 0.75) : house ? height * 0.75 : height * 0.79;
    const opening = Math.min(pitch * 0.56, service ? 1.65 : house ? 1.55 : 2.15);
    sills = service
      ? []
      : [
          [x - opening / 2, sill],
          [x + opening / 2, sill],
        ];
    if (sill > 0.18) box(slot, [pitch, sill - 0.18, 0.5], [x, (sill + 0.18) / 2, face - 0.25]);
    box(slot, [pitch, height - top, 0.5], [x, (height + top) / 2, face - 0.25]);
    for (const sign of [-1, 1])
      box(
        slot,
        [(pitch - opening) / 2, top - sill, 0.5],
        [x + (sign * (pitch + opening)) / 4, (sill + top) / 2, face - 0.25],
      );
    if (service) {
      box("steel", [opening, top - sill, 0.075], [x, (sill + top) / 2, face - 0.35], 0.64);
      box("steel", [0.045, 0.23, 0.1], [x + opening * 0.32, 1.15, face - 0.28]);
      box("aggregate", [opening + 0.3, 0.15, 0.8], [x, 0.1, face + 0.1]);
      box("steel", [opening + 0.6, 0.09, 0.95], [x, top + 0.18, face + 0.28]);
    } else buildingWindow(kit, x, (sill + top) / 2, face - 0.3, opening, top - sill, false, turn);
    box("aggregate", [opening + 0.18, 0.09, 0.59], [x, sill - 0.035, face - 0.19]);
    box("concrete", [opening + 0.24, 0.12, 0.55], [x, top + 0.04, face - 0.2]);
    if (!house) {
      box(
        "aggregate",
        [0.17, height - 0.18, 0.12],
        [x - pitch / 2 + 0.085, (height + 0.18) / 2, face + 0.025],
        0.8,
      );
      if (!service)
        box(
          "brick",
          [pitch - 0.2, Math.min(1.05, sill - 0.3), 0.045],
          [x, 0.3 + Math.min(1.05, sill - 0.3) / 2, face + 0.015],
          0.8,
        );
    }
  }
  box("aggregate", [span, 0.2, 0.55], [0, 0.2, face - 0.24], 0.74);
  box(house ? "wood" : "aggregate", [span, 0.13, 0.58], [0, height - 0.07, face - 0.22]);
}

export function building(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
  state: NarvaState,
) {
  let sills: XY[] = [];
  const box = (
    slot: NarvaSlot,
    size: [number, number, number],
    center: [number, number, number],
    turn = 0,
    shade = 1,
  ) => buildingBox(kit, slot, size, center, turn, shade, sills);
  const house = mode === "house" || mode === "shed";
  const warehouse = mode === "warehouse";
  const facadeHeight = house ? height * 0.66 : height - 0.33;
  const bayCount = house ? 3 : Math.max(3, Math.round(width / (warehouse ? 4.8 : 3.5)));
  const pitch = width / bayCount;
  const front = depth / 2 - (mode === "civic" ? 1.5 : 0.12);
  const glazing = front - 0.24;
  const broken = state !== "intact";
  const jamb = facadeHeight * 0.75;
  box("aggregate", [width, 0.18, depth], [0, 0.09, 0]);
  secondaryElevation(kit, width, depth / 2, facadeHeight, mode, Math.PI, true);
  for (const turn of [-Math.PI / 2, Math.PI / 2])
    secondaryElevation(kit, depth - 1, width / 2, facadeHeight, mode, turn, false);
  if (mode === "civic")
    for (const side of [-1, 1])
      box(
        "concrete",
        [0.5, facadeHeight - 0.18, 0.5],
        [side * (width / 2 - 0.25), (facadeHeight + 0.18) / 2, depth / 2 - 0.25],
      );
  for (let i = 0; i < bayCount; i++) {
    const x = (i + 0.5) * pitch - width / 2;
    const lost = broken && i >= bayCount - (state === "ruined" ? Math.ceil(bayCount * 0.59) : 1);
    if (lost) {
      box(
        "aggregate",
        [pitch * 0.19, facadeHeight * 0.62, 0.25],
        [x - pitch * 0.4, facadeHeight * 0.31, front],
      );
      rubble(kit, x, depth * 0.57, pitch, 2.5, 19);
      continue;
    }
    if (mode === "civic" && i === bayCount - 1) {
      box("concrete", [pitch, facadeHeight, 0.5], [x, facadeHeight / 2, depth / 2 - 0.25]);
      civicMural(kit, pitch, facadeHeight, x, depth / 2 + 0.006);
      box("roof", [pitch, 0.17, depth], [x, facadeHeight + 0.086, 0]);
      box("steel", [pitch, 0.23, 0.16], [x, facadeHeight + 0.21, depth / 2]);
      continue;
    }
    const door = warehouse || i === Math.floor(bayCount / 2);
    const sill = door ? 0.24 : house ? 0.88 : 0.39;
    const w = pitch * (warehouse ? 0.72 : mode === "market" ? 0.82 : 0.59);
    const slot = warehouse ? "brick" : house ? "plaster" : "concrete";
    sills = door
      ? []
      : [
          [x - w / 2, sill],
          [x + w / 2, sill],
        ];
    box(
      slot,
      [pitch - 0.012, facadeHeight - jamb, 0.5],
      [x, (facadeHeight + jamb) / 2, front - 0.13],
    );
    box(slot, [pitch - 0.012, sill, 0.5], [x, sill / 2, front - 0.13]);
    for (const side of [-1, 1]) {
      box(
        slot,
        [(pitch - w) / 2, jamb - sill, 0.5],
        [x + (side * (pitch + w)) / 4, (jamb + sill) / 2, front - 0.13],
      );
    }
    if (door && warehouse) {
      const rows = Math.ceil((jamb - sill) * 7);
      const lift = (jamb - sill) / rows;
      for (let j = 0; j < rows; j++) {
        box("steel", [w, lift - 0.012, 0.065], [x, sill + (j + 0.5) * lift, front - 0.036]);
      }
    } else if (door) {
      const doorTop = Math.min(jamb, 2.55);
      box("void", [w, jamb - sill, 0.04], [x, (jamb + sill) / 2, glazing - 0.17]);
      const leaves = house ? 1 : 2;
      for (let leaf = 0; leaf < leaves; leaf++) {
        const leafWidth = w / leaves;
        const center = x - w / 2 + (leaf + 0.5) * leafWidth;
        box(
          "wood",
          [leafWidth - 0.035, doorTop - sill, 0.075],
          [center, (doorTop + sill) / 2, glazing - 0.09],
          0,
          0.58,
        );
        for (const y of [sill + 0.35, doorTop - 0.48])
          box(
            house ? "wood" : "glass",
            [leafWidth - 0.18, 0.56, 0.018],
            [center, y, glazing - 0.045],
            0,
            0.48,
          );
        box("steel", [0.025, 0.23, 0.06], [center + leafWidth * 0.32, sill + 0.96, glazing]);
      }
      for (const side of [-1, 1])
        box("frame", [0.075, jamb - sill, 0.18], [x + (side * w) / 2, (jamb + sill) / 2, glazing]);
      box("frame", [w, 0.08, 0.18], [x, doorTop, glazing]);
      if (jamb > doorTop + 0.1)
        buildingWindow(
          kit,
          x,
          (jamb + doorTop) / 2,
          glazing,
          w - 0.08,
          jamb - doorTop - 0.08,
          mode === "market",
        );
      box("aggregate", [w + 0.34, 0.12, 0.58], [x, 0.12, front + 0.18]);
    } else {
      buildingWindow(kit, x, (jamb + sill) / 2, glazing, w, jamb - sill, mode === "market");
      box("concrete", [w + 0.24, 0.12, 0.55], [x, jamb + 0.055, front - 0.1]);
      box("aggregate", [w + 0.2, 0.085, 0.58], [x, sill - 0.035, front - 0.09]);
    }
    if (!house) {
      box(
        "aggregate",
        [0.17, facadeHeight - 0.14, 0.2],
        [x - pitch * 0.48, facadeHeight / 2, front + 0.11],
      );
      if (mode === "civic" || mode === "market") {
        box("paint", [pitch - 0.024, 0.29, 0.065], [x, facadeHeight - 0.28, front + 0.15]);
      }
      box("roof", [pitch, 0.17, depth], [x, facadeHeight + 0.086, 0]);
      for (const z of [-front, front])
        box("steel", [pitch, 0.23, 0.16], [x, facadeHeight + 0.21, z]);
    }
  }
  if (house && state !== "ruined") {
    const rise = height - facadeHeight;
    for (const side of [-1, 1]) {
      profile(
        kit,
        "plaster",
        [
          [-width / 2, 0],
          [width / 2, 0],
          [0, rise],
        ],
        0.23,
        facadeHeight,
        side * front,
      );
      const half = width / 2 + 0.23;
      const slope = Math.hypot(half, rise);
      kit.add(
        "wood",
        new BoxGeometry(slope, 0.12, depth + 0.4)
          .rotateZ(-side * Math.atan2(rise, half))
          .translate((side * half) / 2, facadeHeight + rise / 2 - 0.04, 0),
        2.7,
      );
      const edge = depth / 2 + 0.2;
      kit.add(
        "tile",
        faces(
          [
            0,
            height + 0.03,
            -edge,
            side * half,
            facadeHeight + 0.03,
            -edge,
            side * half,
            facadeHeight + 0.03,
            edge,
            0,
            height + 0.03,
            -edge,
            side * half,
            facadeHeight + 0.03,
            edge,
            0,
            height + 0.03,
            edge,
          ],
          side > 0,
        ),
        2.7,
      );
      for (const z of [-depth / 2 - 0.2, depth / 2 + 0.2])
        kit.beam("wood", [side * half, facadeHeight, z], [0, height, z], 0.095);
      box("wood", [0.13, 0.18, depth + 0.42], [side * half, facadeHeight - 0.04, 0]);
      box("steel", [0.15, 0.095, depth + 0.43], [side * (half + 0.035), facadeHeight - 0.02, 0]);
      kit.cylinder(
        "steel",
        0.045,
        facadeHeight - 0.2,
        [side * (width / 2 + 0.08), facadeHeight / 2, -depth / 2 + 0.16],
        10,
      );
      box("void", [0.52, 0.45, 0.03], [0, facadeHeight + rise * 0.34, side * (depth / 2 + 0.005)]);
      for (let slat = 0; slat < 5; slat++)
        box(
          "wood",
          [0.56, 0.045, 0.065],
          [0, facadeHeight + rise * 0.34 + (slat - 2) * 0.09, side * (depth / 2 + 0.025)],
        );
    }
    box("tile", [0.18, 0.12, depth + 0.44], [0, height + 0.075, 0]);
    box("brick", [0.48, 1.05, 0.52], [width * 0.19, height - 0.18, -depth * 0.19]);
    box("aggregate", [0.57, 0.09, 0.61], [width * 0.19, height + 0.36, -depth * 0.19]);
  }
  if (!house && state !== "ruined") {
    for (const side of [-1, 1]) {
      box("aggregate", [0.24, 0.32, depth], [side * (width / 2 - 0.1), facadeHeight + 0.16, 0]);
      box("steel", [0.31, 0.045, depth + 0.08], [side * (width / 2 - 0.1), facadeHeight + 0.34, 0]);
      kit.cylinder(
        "steel",
        0.06,
        facadeHeight - 0.2,
        [side * (width / 2 - 0.2), facadeHeight / 2, -depth / 2 - 0.08],
        10,
      );
    }
    for (const x of [-width * 0.27, width * 0.24]) {
      box("aggregate", [0.94, 0.18, 0.94], [x, facadeHeight + 0.25, -depth * 0.2]);
      box("steel", [0.7, 0.49, 0.7], [x, facadeHeight + 0.56, -depth * 0.2]);
      box("steel", [0.91, 0.065, 0.91], [x, facadeHeight + 0.83, -depth * 0.2]);
    }
  }
  if (mode === "market" && state !== "ruined") {
    box("steel", [width + 0.15, 0.12, 1.05], [0, jamb + 0.16, front + 0.43]);
    box("paint", [width + 0.15, 0.27, 0.075], [0, jamb + 0.05, front + 0.94]);
    for (const side of [-1, 1])
      kit.beam(
        "steel",
        [side * width * 0.4, jamb - 0.5, front],
        [side * width * 0.4, jamb + 0.1, front + 0.88],
        0.035,
      );
  }
  if (mode === "civic") {
    const arcadeDepth = depth / 2 + 1.15 - front;
    box("concrete", [width + 0.2, 0.35, arcadeDepth], [0, jamb + 0.18, front + arcadeDepth / 2]);
    box("aggregate", [width + 0.2, 0.18, arcadeDepth], [0, 0.09, front + arcadeDepth / 2]);
    for (let column = 0; column <= bayCount; column++) {
      const x = (column / bayCount - 0.5) * (width - 0.56);
      box("concrete", [0.48, jamb - 0.18, 0.52], [x, (jamb + 0.18) / 2, depth / 2 + 0.8]);
      box("aggregate", [0.62, 0.17, 0.66], [x, 0.265, depth / 2 + 0.8]);
      box("aggregate", [0.62, 0.16, 0.66], [x, jamb - 0.08, depth / 2 + 0.8]);
    }
  }
  kit.anchor("entry", [0, 0.18, depth / 2 + 0.14]);
}
