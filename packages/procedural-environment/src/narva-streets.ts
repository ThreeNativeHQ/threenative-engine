import { PlaneGeometry } from "three";
import { faces, rubble } from "./narva-buildings.js";
import {
  type INarvaDimensions,
  type NarvaMesh,
  type NarvaSlot,
  type NarvaState,
  narvaGrid,
} from "./narva-kit.js";
import type { XYZ } from "./static-kit-mesh.js";

export function streetlight(
  kit: NarvaMesh,
  x: number,
  z: number,
  y: number,
  side = 1,
  height = 7.1,
) {
  kit.box("concrete", [0.35, 0.15, 0.35], [x, y + 0.075, z]);
  kit.cylinder("steel", 0.087, height - 0.18, [x, y + height / 2 + 0.09, z], 10, 0.052);
  const curve: [XYZ, XYZ, XYZ, XYZ] = [
    [x, y + height, z],
    [x + side * 0.23, y + height + 0.26, z],
    [x + side * 0.58, y + height + 0.4, z],
    [x + side * 1.08, y + height + 0.42, z],
  ];
  kit.beam("steel", curve[0], curve[1], 0.098);
  kit.beam("steel", curve[1], curve[2], 0.098);
  kit.beam("steel", curve[2], curve[3], 0.098);
  kit.box("steel", [0.58, 0.106, 0.21], [x + side * 1.29, y + height + 0.4, z]);
  kit.box("marking", [0.41, 0.025, 0.15], [x + side * 1.31, y + height + 0.337, z]);
}

function rails(kit: NarvaMesh, x: number, length: number, y: number) {
  const count = Math.ceil(length / 1.65);
  for (let i = 0; i < count; i++) {
    const z = ((i + 0.5) / count - 0.5) * length;
    kit.box("steel", [0.09, 0.99, 0.09], [x, y + 0.495, z]);
    kit.box("steel", [0.16, 0.03, 0.15], [x, y + 0.015, z]);
  }
  for (const rail of [0.33, 0.67, 1]) kit.box("steel", [0.061, 0.06, length], [x, y + rail, 0]);
}

function flakes(
  kit: NarvaMesh,
  width: number,
  length: number,
  y: number,
  x = 0,
  z = 0,
  count = 48,
) {
  if (kit.season !== "winter" && kit.season !== "thaw" && kit.season !== "autumn") return;
  const slot = kit.season === "autumn" ? "ground" : "snow";
  const density = kit.season === "winter" ? count : Math.ceil(count * 0.37);
  for (let i = 0; i < density; i++) {
    const px = x + (kit.next() - 0.5) * width * 0.94;
    const pz = z + (kit.next() - 0.5) * length * 0.94;
    const span = Math.min(
      width * 0.05,
      (0.26 + kit.next() * 0.9) * (kit.season === "winter" ? 1 : 0.67),
    );
    const drift = (0.6 + kit.next()) * span;
    kit.add(
      slot,
      faces([
        px - span,
        y,
        pz,
        px - span * 0.59,
        y,
        pz + drift,
        px + span,
        y,
        pz + drift * 0.33,
        px - span,
        y,
        pz,
        px + span,
        y,
        pz + drift * 0.33,
        px + span * 0.34,
        y,
        pz - drift,
      ]),
      0.91,
    );
  }
}

function pavement(kit: NarvaMesh, width: number, length: number, y: number) {
  kit.box("asphalt", [width, 0.13, length], [0, y - 0.065, 0]);
  for (const side of [-1, 1]) {
    const x = side * (width / 2 - 0.32);
    kit.box("marking", [0.095, 0.009, length], [x, y + 0.008, 0]);
    for (let i = 0; i < Math.ceil(length / 7); i++) {
      const z = ((i + 0.5) / Math.ceil(length / 7) - 0.5) * length;
      kit.box(
        "asphalt",
        [0.32 + kit.next(), 0.006, 0.23 + kit.next() * 1.14],
        [x - side * width * 0.21, y + 0.004, z],
        kit.next() * Math.PI,
        0.65,
      );
    }
  }
  const count = Math.round(length / 5);
  for (let i = 0; i < count; i++) {
    const z = ((i + 0.5) / count - 0.5) * length;
    kit.box("marking", [0.1, 0.011, 2.2], [0, y + 0.009, z], 0, 0.72 + kit.next() * 0.28);
  }
}

function roadConnections(kit: NarvaMesh, depth: number, y: number, cross = false) {
  kit.anchor("road-north", [0, y, depth / 2]);
  kit.anchor("road-south", [0, y, -depth / 2], Math.PI);
  if (cross) {
    kit.anchor("road-east", [depth / 2, y, 0], Math.PI / 2);
    kit.anchor("road-west", [-depth / 2, y, 0], -Math.PI / 2);
  }
}

function gradeRoad(kit: NarvaMesh, width: number, rise: number, bend: boolean) {
  const half = narvaGrid / 2;
  const layers: [NarvaSlot, number, number, number][] = [
    ["asphalt", -width / 2, width / 2, 0],
    ["concrete", -width / 2 - 2.15, -width / 2, 0.072],
    ["concrete", width / 2, width / 2 + 2.15, 0.072],
    ["marking", -width / 2 + 0.28, -width / 2 + 0.38, 0.009],
    ["marking", width / 2 - 0.38, width / 2 - 0.28, 0.009],
    ["marking", -0.045, 0.045, 0.01],
  ];
  const point = (t: number, offset: number, height: number) => {
    if (!bend) return [offset, height + t * rise, (t - 0.5) * narvaGrid];
    const theta = (t * Math.PI) / 2;
    const radius = half + offset;
    return [half - Math.cos(theta) * radius, height, half - Math.sin(theta) * radius];
  };
  const segments = 40;
  for (const [slot, left, right, lift] of layers) {
    const points: number[] = [];
    for (let i = 0; i < segments; i++) {
      if (left === -0.045 && i % 6 >= 3) continue;
      const t = i / segments;
      const next = (i + 1) / segments;
      const a = point(t, left, lift);
      const b = point(next, left, lift);
      const c = point(next, right, lift);
      const d = point(t, right, lift);
      points.push(...a, ...b, ...c, ...a, ...c, ...d);
      if (slot === "concrete") {
        const isLeft = left < 0;
        const outer = isLeft ? left : right;
        const top = isLeft ? ([a, b] as const) : ([c, d] as const);
        const bottom: [number[], number[]] = isLeft
          ? [point(t, outer, -0.17), point(next, outer, -0.17)]
          : [point(next, outer, -0.17), point(t, outer, -0.17)];
        points.push(...top[0], ...bottom[0], ...bottom[1], ...top[0], ...bottom[1], ...top[1]);
      }
    }
    kit.add(slot, faces(points));
  }
  if (bend) {
    kit.anchor("road-north", [0, 0, half]);
    kit.anchor("road-east", [half, 0, 0], Math.PI / 2);
  } else {
    kit.anchor("road-north", [0, rise, half]);
    kit.anchor("road-south", [0, 0, -half], Math.PI);
  }
}

export function road(kit: NarvaMesh, { width, height }: INarvaDimensions, mode: string) {
  if (mode === "road-bend" || mode === "road-ramp") {
    gradeRoad(kit, width, mode === "road-ramp" ? height : 0, mode === "road-bend");
    return;
  }
  const tile = narvaGrid;
  const cross = mode === "road-cross" || mode === "road-tee";
  const tee = mode === "road-tee";
  const y = 0;
  pavement(kit, width, tile, y);
  if (cross) {
    const arm = (tile - width) / 2;
    for (const side of [-1, 1]) {
      if (tee && side < 0) continue;
      const center = (side * (width + arm)) / 2;
      kit.box("asphalt", [arm, 0.13, width], [center, -0.065, 0]);
      for (const lane of [-1, 1])
        kit.box(
          "marking",
          [arm - 0.11, 0.009, 0.1],
          [center, y + 0.008, lane * (width / 2 - 0.32)],
        );
      for (let i = 0; i < 3; i++)
        kit.box(
          "marking",
          [1.7, 0.009, 0.1],
          [side * (width / 2 + ((i + 1) * arm) / 4), y + 0.008, 0],
        );
    }
    // Cover the through lane markings at the intersection.
    kit.box("asphalt", [width - 0.02, 0.012, width + 0.01], [0, y + 0.012, 0]);
  }
  for (const side of [-1, 1]) {
    const x = side * (width / 2 + 1.08);
    const hasCorner = cross && (!tee || side > 0);
    const sidewalkLength = hasCorner ? (tile - width - 4.3) / 2 : tile;
    const offsets = hasCorner
      ? [-tile / 2 + sidewalkLength / 2, tile / 2 - sidewalkLength / 2]
      : [0];
    for (const offset of offsets) {
      const count = Math.max(2, Math.round(sidewalkLength / 1.85));
      for (let i = 0; i < count; i++) {
        const z = offset + ((i + 0.5) / count - 0.5) * sidewalkLength;
        kit.box(
          "concrete",
          [2.15, 0.18, sidewalkLength / count - 0.014],
          [x, -0.018, z],
          0,
          0.83 + kit.next() * 0.17,
        );
        if (cross && offset === offsets[0]) {
          const armLength = (tile - width - 4.3) / 2;
          const offset = width / 2 + 2.15;
          const px = offset + ((i + 0.5) * armLength) / count;
          kit.box("concrete", [armLength / count - 0.014, 0.18, 2.15], [px, -0.018, x]);
          if (!tee) kit.box("concrete", [armLength / count - 0.014, 0.18, 2.15], [-px, -0.018, x]);
        }
      }
      flakes(kit, 1.65, sidewalkLength, 0.077, x, offset, 42);
    }
    streetlight(kit, side * (width / 2 + 0.63), side * 13, 0.072, -side);
    if (cross || mode === "road-crossing") {
      const z = cross ? side * (width / 2 + 1.62) : side * 2;
      const count = Math.floor(width / 0.66);
      for (let i = 0; i < count; i++) {
        const x = ((i + 0.5) / count - 0.5) * width;
        kit.box("marking", [0.35, 0.014, 2.61], [x, y + 0.016, z], 0, 0.7 + kit.next() * 0.3);
        if (cross && (!tee || side > 0)) kit.box("marking", [2.61, 0.014, 0.35], [z, y + 0.016, x]);
      }
    }
  }
  roadConnections(kit, tile, 0, cross && !tee);
  if (tee) kit.anchor("road-east", [tile / 2, 0, 0], Math.PI / 2);
}

export function bridge(kit: NarvaMesh, { width, height }: INarvaDimensions, mode: string) {
  const length = narvaGrid;
  const roadWidth = width;
  width += 2.2;
  kit.box("concrete", [width, 0.8, length], [0, height - 0.49, 0]);
  pavement(kit, roadWidth, length, height);
  for (const side of [-1, 1]) {
    kit.box("aggregate", [1.09, 0.25, length], [side * (width / 2 - 0.545), height - 0.032, 0]);
    kit.box("concrete", [0.25, 0.27, length], [side * (width / 2 - 0.125), height - 0.44, 0]);
    rails(kit, side * (width / 2 - 0.19), length, height + 0.091);
    streetlight(kit, side * (width / 2 - 0.53), side * 13, height + 0.093, -side);
    flakes(kit, 0.62, length, height + 0.098, side * (width / 2 - 0.55), 0);
    for (const offset of [-0.21, 0.21]) {
      kit.box(
        "concrete",
        [0.36, 0.51, length - 0.08],
        [side * width * (0.24 + offset), height - 1.04, 0],
      );
    }
  }
  if (mode === "bridge-abutment") {
    kit.box(
      "stone",
      [width - 0.18, height - 0.72, 4.4],
      [0, (height - 0.72) / 2, -length / 2 + 2.2],
    );
    kit.box("aggregate", [width, 0.56, 4.7], [0, height - 0.99, -length / 2 + 2.35]);
  } else if (mode === "bridge-pier") {
    const lift = height - 1.33;
    for (const x of [-width * 0.22, width * 0.22]) {
      kit.box("stone", [2.8, 0.44, 3.8], [x, 0.22, 0]);
      kit.box("concrete", [1.62, lift - 0.37, 2.73], [x, (lift + 0.37) / 2, 0]);
      kit.box("aggregate", [2.05, 0.49, 3.15], [x, lift - 0.12, 0]);
    }
    kit.box("concrete", [width * 0.86, 0.45, 3.3], [0, lift - 0.12, 0]);
  }
  roadConnections(kit, length, height);
  kit.anchor("deck", [0, height, 0]);
}

export function river(kit: NarvaMesh, { width }: INarvaDimensions) {
  const length = narvaGrid;
  const water = new PlaneGeometry(width, length, 56, 72).rotateX(-Math.PI / 2);
  const position = water.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const fade = Math.min(1, (width / 2 - Math.abs(x)) / 1.6, (length / 2 - Math.abs(z)) / 1.6);
    position.setY(
      i,
      fade * (Math.sin(x * 1.92 + z * 3.22) * 0.029 + Math.cos(x * 0.63 - z * 1.9) * 0.036),
    );
  }
  water.computeVertexNormals();
  kit.add("water", water, 4);
  for (let i = 0; i < 94; i++) {
    const x = (kit.next() - 0.5) * (width - 1.8);
    const z = (kit.next() - 0.5) * (length - 3.3);
    const span = 0.07 + kit.next() ** 2 * 0.36;
    const run = 0.21 + kit.next() ** 2 * 1.31;
    const y = 0.077;
    kit.add(
      "foam",
      faces([x - span, y, z, x, y, z + run, x + span * 0.38, y, z + run * 0.33]),
      1,
      0.59 + 0.38 * kit.next(),
    );
  }
  flakes(kit, width, length, 0.088, 0, 0, 95);
  kit.anchor("water-north", [0, 0, length / 2]);
  kit.anchor("water-south", [0, 0, -length / 2], Math.PI);
  kit.anchor("water-east", [width / 2, 0, 0], Math.PI / 2);
  kit.anchor("water-west", [-width / 2, 0, 0], -Math.PI / 2);
}

export function riverbank(kit: NarvaMesh, { width, height }: INarvaDimensions, mode: string) {
  const length = narvaGrid;
  const stairs = mode === "river-stairs";
  const run = height * 0.93;
  const waterEdge = width / 2;
  const gap = stairs ? Math.min(3.4, width * 0.28) : 0;
  const slabDepth = width - run;
  kit.box("ground", [slabDepth, height, length], [-run / 2, height / 2, 0]);
  kit.box("concrete", [1.56, 0.13, length], [waterEdge - run - 0.78, height + 0.055, 0]);
  const segments = gap
    ? ([
        [-length / 2, -gap / 2],
        [gap / 2, length / 2],
      ] as const)
    : ([[-length / 2, length / 2]] as const);
  for (const [low, high] of segments) {
    kit.box(
      "stone",
      [run, height, high - low],
      [waterEdge - run / 2, height / 2, (low + high) / 2],
    );
    const rows = Math.ceil(height / 0.44);
    for (let row = 0; row < rows; row++) {
      const pitch = (high - low) / Math.ceil((high - low) / 1.21);
      const count = Math.round((high - low) / pitch);
      for (let i = 0; i < count; i++) {
        kit.box(
          "stone",
          [0.11 + kit.next() * 0.043, height / rows - 0.022, pitch - 0.021],
          [waterEdge - 0.006, ((row + 0.5) * height) / rows, low + (i + 0.5) * pitch],
        );
      }
    }
    kit.box(
      "concrete",
      [0.5, 0.19, high - low],
      [waterEdge - 0.23, height + 0.095, (low + high) / 2],
    );
  }
  if (stairs) {
    const steps = Math.ceil(height / 0.18);
    for (let n = 1; n <= steps; n++) {
      const y = (n * height) / steps;
      const x = waterEdge - ((n - 0.5) * run) / steps;
      kit.box("concrete", [run / steps, y, gap], [x, y / 2, 0]);
      kit.box("aggregate", [run / steps, 0.04, gap - 0.035], [x, y - 0.018, 0]);
    }
    for (const z of [-gap / 2, gap / 2]) {
      kit.beam("steel", [waterEdge, 0.82, z], [waterEdge - run, height + 0.82, z], 0.057);
    }
    kit.anchor("stairs-water", [waterEdge, 0, 0], Math.PI / 2);
    kit.anchor("stairs-walk", [waterEdge - run, height, 0], -Math.PI / 2);
  }
  flakes(kit, slabDepth, length, height + 0.012, -run / 2, 0, 90);
  kit.anchor("bank-north", [0, height, length / 2]);
  kit.anchor("bank-south", [0, height, -length / 2], Math.PI);
  kit.anchor("water-edge", [waterEdge, 0, 0], Math.PI / 2);
}

export function yard(
  kit: NarvaMesh,
  { width, depth }: INarvaDimensions,
  mode: string,
  state: NarvaState,
) {
  const parking = mode === "parking" || mode === "parking-winter";
  const yard = mode.startsWith("courtyard");
  const base = parking ? "asphalt" : "ground";
  const earth = mode === "ground-tile";
  const thickness = earth ? 4 : 0.22;
  kit.box(base, [width, thickness, depth], [0, -thickness / 2, 0]);
  if (earth) {
    flakes(kit, width, depth, 0.011, 0, 0, 200);
    kit.anchor("ground-north", [0, 0, depth / 2]);
    kit.anchor("ground-south", [0, 0, -depth / 2], Math.PI);
    kit.anchor("ground-east", [width / 2, 0, 0], Math.PI / 2);
    kit.anchor("ground-west", [-width / 2, 0, 0], -Math.PI / 2);
    return;
  }
  for (const side of [-1, 1]) {
    kit.box("concrete", [width, 0.13, 0.23], [0, 0.022, side * (depth / 2 - 0.116)]);
    if (parking) {
      const rows = Math.floor(width / 2.35);
      for (let i = 1; i < rows; i++) {
        const x = width * (i / rows - 0.5);
        kit.box(
          "marking",
          [0.09, 0.009, Math.min(4.65, depth * 0.29)],
          [x, 0.005, side * depth * 0.31],
        );
      }
    }
    if (yard) kit.box("concrete", [width * 0.92, 0.093, 1.21], [0, 0.021, side * depth * 0.31]);
  }
  if (yard) {
    kit.box("ground", [width * 0.37, 0.038, depth * 0.28], [0, 0.019, 0], 0, 0.71);
    for (const x of [-width * 0.15, width * 0.15]) {
      for (const z of [-0.84, 0.84]) kit.beam("steel", [x, 0, z], [x, 2.83, 0], 0.073);
    }
    kit.beam("paint", [-width * 0.15, 2.83, 0], [width * 0.15, 2.83, 0], 0.09);
    for (const x of [-width * 0.075, width * 0.075]) {
      for (const dx of [-0.26, 0.26])
        kit.beam("steel", [x + dx, 2.83, 0], [x + dx, 0.42, 0.12], 0.017);
      kit.box("rubber", [0.54, 0.068, 0.23], [x, 0.414, 0.12]);
    }
  }
  if (state !== "intact") rubble(kit, width * 0.25, depth * 0.21, width * 0.26, depth * 0.26, 55);
  if (mode === "courtyard-autumn" || mode === "courtyard-thaw" || mode === "courtyard-winter") {
    flakes(kit, width, depth, 0.012, 0, 0, 110);
  } else flakes(kit, width, depth, 0.012);
  kit.anchor("tile-north", [0, 0, depth / 2]);
  kit.anchor("tile-south", [0, 0, -depth / 2], Math.PI);
}
