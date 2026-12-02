import {
  BoxGeometry,
  BufferGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Shape,
  Vector2,
} from "three";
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

function window(
  kit: NarvaMesh,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  side: number,
  broken = false,
) {
  kit.box("void", [width + 0.08, height + 0.08, 0.055], [x, y, z - side * 0.045]);
  if (!broken) {
    kit.box("glass", [width, height, 0.03], [x, y, z - side * 0.007], 0, 0.74 + kit.next() * 0.26);
  }
  for (const dx of [-width / 2, width / 2, -width * 0.11]) {
    kit.box("steel", [0.035, height, 0.046], [x + dx, y, z + side * 0.024]);
  }
  for (const dy of [-height / 2, height / 2]) {
    kit.box("steel", [width + 0.041, 0.035, 0.047], [x, y + dy, z + side * 0.025]);
  }
  kit.box("concrete", [width + 0.2, 0.068, 0.21], [x, y - height / 2 - 0.03, z + side * 0.052]);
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
      [x, y + sill * 0.31, z + side * 0.096],
      0,
      0.83 + kit.next() * 0.15,
    );
  }
  kit.box(frame, [width - 0.02, sill - 0.014, 0.19], [x, y + sill / 2, z]);
  kit.box(frame, [width - 0.02, header - 0.014, 0.19], [x, y + sill + h + header / 2, z]);
  const pier = (width - w) / 2;
  for (const sign of [-1, 1]) {
    kit.box(frame, [pier - 0.012, h, 0.19], [x + (sign * (w + pier)) / 2, y + sill + h / 2, z]);
  }
  if (mode === "panel-paired") {
    for (const sign of [-1, 1])
      window(kit, x + (sign * w) / 4, y + sill + h / 2, z + side * 0.074, w / 2 - 0.07, h, side);
  } else if (w) window(kit, x, y + sill + h / 2, z + side * 0.074, w, h, side);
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
  for (let i = 0; i < count; i++) {
    const x = (i + 0.5) * bay - width / 2;
    const edge = damageSide > 0 ? count - i - 1 : i;
    const style = local ? mode : i % 5 === 2 ? "stairwell" : i % 3 === 0 ? "balcony" : "panel";
    const surviving =
      state === "ruined" ? Math.max(1, floors - Math.ceil(floors * (0.78 - 0.065 * edge))) : floors;
    for (let floor = 0; floor < surviving; floor++) {
      const base = floor * pitch;
      const exposed =
        state === "ruined" ||
        (state === "damaged" &&
          edge <= 1 &&
          floor >= Math.max(1, floors - 2 - (edge === 0 ? 1 : 0)));
      const z = depth / 2 - 0.11;
      if (exposed) fracturedSlab(kit, x, base, bay, depth, damageSide);
      else kit.box("aggregate", [bay, 0.21, depth], [x, base + 0.105, -0.05]);
      if (exposed) {
        const margin = x + (damageSide > 0 ? -bay * 0.4 : bay * 0.4);
        profile(
          kit,
          "concrete",
          [
            [margin - bay * 0.09, 0.12],
            [margin + bay * 0.08, 0.12],
            [margin + bay * 0.04, pitch * 0.37],
            [margin + bay * 0.1, pitch * 0.62],
            [margin - bay * 0.05, pitch * 0.96],
            [margin - bay * 0.12, pitch * 0.56],
          ],
          0.22,
          base + 0.05,
          z,
        );
        const offset = (kit.next() - 0.5) * 0.34;
        profile(
          kit,
          "aggregate",
          [
            [x - bay / 2 + 0.06, 0.02],
            [x + bay / 2 - 0.08, 0.02],
            [x + bay * 0.33, 0.62],
            [x + offset, 0.32],
            [x - bay * 0.29, 0.88],
          ],
          0.21,
          base + 0.15,
          z,
        );
        for (let j = 0; j < 5; j++) {
          const fracture = x + (kit.next() - 0.5) * bay * 0.82;
          const reach = 0.15 + kit.next() * 0.35;
          kit.beam(
            "rust",
            [fracture, base + 0.2, z - 0.16],
            [fracture + 0.07, base + 0.12 + reach, z + reach],
            0.017,
          );
        }
      } else {
        facade(kit, x, floor, z, bay, pitch, 1, style);
      }
      facade(kit, x, floor, -z, bay, pitch, -1, exposed && edge === 0 ? "end" : "panel");
      const wallX = x - bay / 2 + 0.11;
      if (!local || mode === "end" || mode === "corner") {
        kit.box(
          "concrete",
          [0.21, pitch - 0.23, depth - 0.42],
          [wallX, base + pitch / 2 + 0.1, 0],
          0,
          exposed ? 0.75 : 0.98,
        );
      }
      if (exposed) {
        kit.box(
          "brick",
          [bay * 0.62, pitch * 0.58, 0.16],
          [x, base + pitch * 0.29 + 0.14, -depth * 0.17],
        );
        for (const z of [-depth * 0.26, depth * 0.36]) {
          kit.box(
            "aggregate",
            [0.26, pitch - 0.16, 0.27],
            [x + bay / 2 - 0.21, base + pitch / 2, z],
          );
        }
      }
    }
    const top = surviving * pitch;
    if (state === "intact" || (state === "damaged" && edge > 1)) {
      kit.box("roof", [bay, 0.19, depth], [x, top - 0.095, 0]);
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
    if (state !== "intact" && edge < (state === "ruined" ? count : 2)) {
      collapseFan(kit, x, depth, bay, state === "ruined" ? 0.7 : 1);
    }
  }
  if (!local) {
    kit.box(
      "concrete",
      [0.22, floors * pitch * (state === "ruined" ? 0.23 : 1), depth],
      [width / 2 - 0.11, floors * pitch * (state === "ruined" ? 0.115 : 0.5), 0],
    );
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

function fracturedSlab(
  kit: NarvaMesh,
  x: number,
  floor: number,
  bay: number,
  depth: number,
  side: number,
) {
  const w = bay * 0.5;
  const rear = -depth * 0.5;
  const front = depth * 0.5;
  const outline: XY[] = [
    [-w, rear],
    [w, rear],
    [w, 0.11 * depth],
    [w * 0.62, 0.23 * depth],
    [w * 0.31, 0.18 * depth + kit.next() * 0.15],
    [w * 0.09, 0.37 * depth],
    [-w * 0.38, 0.39 * depth],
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
  kit.add(
    "aggregate",
    new BoxGeometry(bay * 0.33, 0.19, depth * 0.35)
      .rotateX(0.28 + kit.next() * 0.27)
      .rotateZ(side * 0.29)
      .translate(x - side * w * 0.49, floor + 0.36, front * 0.52),
    1.3,
    0.75,
  );
}

function collapseFan(kit: NarvaMesh, x: number, depth: number, bay: number, mass: number) {
  for (let n = 0; n < 21; n++) {
    const fall = kit.next();
    const span = (0.28 + kit.next() ** 2 * 1.52) * mass;
    const z = depth * 0.42 + fall ** 1.75 * 5.7;
    const spread = (kit.next() - 0.5) * bay * (0.87 + 0.5 * fall);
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
    kit.add(n % 7 === 0 ? "brick" : "aggregate", fragment, 0.98, 0.8 + kit.next() * 0.19);
  }
  rubble(kit, x, depth * 0.65, bay * 1.23, 5.8, 85);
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
    kit.add("tile", faces(points.flat()), 3.4);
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
    kit.box("stone", [width - 0.36, crest - foot, depth - 0.36], [0, (crest + foot) / 2, 0]);
    for (const side of [-1, 1]) {
      for (let level = 0; level < 4; level++) {
        const y = foot + ((level + 0.6) * (crest - foot)) / 4.6;
        for (const x of [-width * 0.21, width * 0.21]) {
          kit.box(
            "void",
            [width * 0.075, Math.min(1.1, crest * 0.11), 0.07],
            [x, y, side * (depth / 2 - 0.16)],
          );
          kit.box(
            "aggregate",
            [width * 0.1, 0.095, 0.18],
            [x, y - Math.min(0.58, crest * 0.057), side * (depth / 2 - 0.13)],
          );
        }
      }
    }
    kit.box("stone", [width - 0.03, 0.34, depth - 0.02], [0, crest - 0.26, 0]);
    if (state !== "intact") rubble(kit, 0, depth * 0.58, width, depth * 0.65, 50);
    if (state !== "ruined") {
      roof(kit, width + 0.17, depth + 0.18, eave - 0.02, height - eave, true);
      kit.beam("steel", [-width * 0.09, height, 0], [width * 0.09, height, 0], 0.083);
      for (const x of [-width * 0.1, width * 0.1])
        kit.cylinder("steel", 0.052, height * 0.028, [x, height * 1.003, 0], 8, 0.012);
    }
    kit.anchor("top", [0, state === "ruined" ? crest : height, 0]);
    return;
  }
  const gate = mode === "gatehouse";
  const crest = height * (state === "ruined" ? 0.49 : 0.84);
  const hole = gate ? Math.min(width * 0.23, crest * 0.7) : 0;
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
      for (let j = 0; j < 13; j++) {
        const phi = ((j + 0.5) * Math.PI) / 13;
        const point: XY = [
          Math.cos(phi) * (radius + 0.14),
          spring + Math.sin(phi) * (radius + 0.14),
        ];
        kit.beam(
          "aggregate",
          [point[0], point[1], (sign * depth) / 2],
          [
            point[0] + Math.cos(phi) * 0.21,
            point[1] + Math.sin(phi) * 0.21,
            (sign * depth) / 2 + sign * 0.025,
          ],
          0.15,
        );
      }
    }
    kit.anchor("passage-front", [0, foot, depth / 2]);
    kit.anchor("passage-rear", [0, foot, -depth / 2], Math.PI);
  } else {
    kit.box("stone", [width, crest - foot, depth - 0.1], [0, (crest + foot) / 2, 0]);
  }
  kit.box("aggregate", [width, 0.24, depth], [0, crest - 0.12, 0]);
  const count = Math.max(4, Math.round(width / 1.35));
  for (let i = 0; i < count; i++) {
    if (state !== "intact" && kit.next() < (state === "ruined" ? 0.7 : 0.24)) continue;
    const x = width * ((i + 0.5) / count - 0.5);
    const h = state === "ruined" ? height * (0.06 + kit.next() * 0.23) : height - crest;
    for (const z of [-depth / 2 + 0.22, depth / 2 - 0.22]) {
      kit.box("stone", [(width / count) * 0.55, h, 0.41], [x, crest + h / 2, z]);
      kit.box("aggregate", [(width / count) * 0.59, 0.08, 0.45], [x, crest + h - 0.04, z]);
    }
  }
  if (state !== "intact") rubble(kit, 0, depth * 0.61, width, depth, 42);
  kit.anchor("wall-left", [-width / 2, 0, 0], -Math.PI / 2);
  kit.anchor("wall-right", [width / 2, 0, 0], Math.PI / 2);
}

export function building(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
  state: NarvaState,
) {
  const house = mode === "house" || mode === "shed";
  const warehouse = mode === "warehouse";
  const facadeHeight = house ? height * 0.66 : height - 0.33;
  const bayCount = house ? 3 : Math.max(3, Math.round(width / (warehouse ? 4.8 : 3.5)));
  const pitch = width / bayCount;
  const front = depth / 2 - 0.12;
  const broken = state !== "intact";
  const jamb = facadeHeight * 0.75;
  kit.box("aggregate", [width, 0.18, depth], [0, 0.09, 0]);
  kit.box(
    warehouse ? "brick" : "concrete",
    [width, facadeHeight - 0.18, 0.23],
    [0, (facadeHeight + 0.18) / 2, -front],
  );
  for (const side of [-1, 1]) {
    kit.box(
      warehouse ? "brick" : "concrete",
      [0.23, facadeHeight - 0.18, depth - 0.45],
      [side * (width / 2 - 0.115), (facadeHeight + 0.18) / 2, 0],
    );
  }
  for (let i = 0; i < bayCount; i++) {
    const x = (i + 0.5) * pitch - width / 2;
    const lost = broken && i >= bayCount - (state === "ruined" ? Math.ceil(bayCount * 0.59) : 1);
    if (lost) {
      kit.box(
        "aggregate",
        [pitch * 0.19, facadeHeight * 0.62, 0.25],
        [x - pitch * 0.4, facadeHeight * 0.31, front],
      );
      rubble(kit, x, depth * 0.57, pitch, 2.5, 19);
      continue;
    }
    const door = warehouse || i === Math.floor(bayCount / 2);
    const sill = door ? 0.24 : house ? 0.88 : 0.39;
    const w = pitch * (warehouse ? 0.72 : 0.59);
    const slot = warehouse ? "brick" : house ? "plaster" : "concrete";
    kit.box(
      slot,
      [pitch - 0.012, facadeHeight - jamb, 0.24],
      [x, (facadeHeight + jamb) / 2, front],
    );
    kit.box(slot, [pitch - 0.012, sill, 0.22], [x, sill / 2, front]);
    for (const side of [-1, 1]) {
      kit.box(
        slot,
        [(pitch - w) / 2, jamb - sill, 0.21],
        [x + (side * (pitch + w)) / 4, (jamb + sill) / 2, front],
      );
    }
    if (door && warehouse) {
      const rows = Math.ceil((jamb - sill) * 7);
      const lift = (jamb - sill) / rows;
      for (let j = 0; j < rows; j++) {
        kit.box("steel", [w, lift - 0.012, 0.065], [x, sill + (j + 0.5) * lift, front - 0.036]);
      }
    } else {
      window(kit, x, (jamb + sill) / 2, front + 0.04, w, jamb - sill, 1);
    }
    if (!house) {
      kit.box(
        "aggregate",
        [0.17, facadeHeight - 0.14, 0.2],
        [x - pitch * 0.48, facadeHeight / 2, front + 0.11],
      );
      if (mode === "civic" || mode === "market") {
        kit.box("paint", [pitch - 0.024, 0.29, 0.065], [x, facadeHeight - 0.28, front + 0.15]);
      }
      kit.box("roof", [pitch, 0.17, depth], [x, facadeHeight + 0.086, 0]);
      for (const z of [-front, front])
        kit.box("steel", [pitch, 0.23, 0.16], [x, facadeHeight + 0.21, z]);
    }
  }
  if (house && state !== "ruined") {
    roof(kit, width + 0.46, depth + 0.36, facadeHeight, height - facadeHeight);
    kit.box("brick", [0.48, 1.05, 0.52], [width * 0.19, height - 0.18, -depth * 0.19]);
    kit.box("aggregate", [0.57, 0.09, 0.61], [width * 0.19, height + 0.36, -depth * 0.19]);
  }
  if (mode === "civic") {
    kit.box("concrete", [width * 0.94, 0.23, 1.28], [0, jamb + 0.1, depth / 2 + 0.56]);
    for (const x of [-width * 0.44, -width * 0.15, width * 0.15, width * 0.44]) {
      kit.box("concrete", [0.21, jamb, 0.22], [x, jamb / 2, depth / 2 + 1]);
    }
  }
  kit.anchor("entry", [0, 0.18, depth / 2 + 0.14]);
}
