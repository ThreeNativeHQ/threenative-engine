import {
  BoxGeometry,
  BufferGeometry,
  DodecahedronGeometry,
  Float32BufferAttribute,
  PlaneGeometry,
} from "three";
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

function surfacePatch(
  kit: NarvaMesh,
  slot: NarvaSlot,
  x: number,
  z: number,
  y: number,
  radiusX: number,
  radiusZ: number,
  relief: number,
  tone = 1,
) {
  const granular = slot === "snow" || slot === "water";
  const segments = granular ? 96 : 32;
  const phase = kit.next() * Math.PI * 2;
  const rings = granular
    ? Array.from({ length: 12 }, (_, i) => (i + 1) / 12)
    : [0.35, 0.68, 0.86, 1];
  const positions = [x, y + relief, z];
  const indices: number[] = [];
  for (const [r, ring] of rings.entries()) {
    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      const edge = 0.77 + 0.13 * Math.sin(angle * 3 + phase) + 0.08 * Math.cos(angle * 7 - phase);
      positions.push(
        x + Math.cos(angle) * radiusX * ring * edge,
        y +
          relief * (1 - ring) ** 1.6 -
          (granular ? ring ** 4 * (slot === "snow" ? 0.018 : 0.004) : 0) +
          (slot === "snow" ? Math.sin(i * 3.71 + r * 6.27 + phase) * 0.006 * (1 - ring) : 0),
        z + Math.sin(angle) * radiusZ * ring * edge,
      );
      const first = r * segments + i + 1;
      const next = r * segments + ((i + 1) % segments) + 1;
      if (r === 0) indices.push(0, next, first);
      else {
        // Fine grains become sparse through the melt margin instead of cutting a solid outer silhouette.
        const density = granular ? Math.min(1, Math.max(0, (1 - ring) / 0.43)) : 1;
        const noise = (offset: number) =>
          (Math.sin(i * 127.1 + r * 311.7 + phase + offset) * 43758.5453) % 1;
        if (Math.abs(noise(0)) < density) indices.push(first - segments, next - segments, next);
        if (Math.abs(noise(19.3)) < density) indices.push(first - segments, next, first);
      }
    }
  }
  const indexed = new BufferGeometry();
  indexed.setAttribute("position", new Float32BufferAttribute(positions, 3));
  indexed.setAttribute(
    "uv",
    new Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2),
  );
  indexed.setIndex(indices);
  indexed.computeVertexNormals();
  const geometry = indexed.toNonIndexed();
  indexed.dispose();
  kit.add(slot, geometry, slot === "ground" ? 1.3 : 2, (px, _py, pz) => {
    const edge = Math.min(1, Math.hypot((px - x) / radiusX, (pz - z) / radiusZ));
    return tone * (0.73 + 0.27 * (1 - edge ** 3));
  });
  if (slot === "water") {
    const color = geometry.getAttribute("color");
    for (let i = 0; i < color.count; i++) {
      const value = color.getX(i);
      color.setXYZ(i, value * 0.35, value * 0.17, value * 0.08);
    }
    return;
  }
  if (slot !== "snow") return;
  // Thinning snow carries wet soil into its edge, with missing outer wedges exposing the base.
  const color = geometry.getAttribute("color");
  const position = geometry.getAttribute("position");
  for (let i = 0; i < color.count; i++) {
    const height = Math.max(0, (position.getY(i) - y) / Math.max(relief, 0.001));
    const dirt = Math.min(1, Math.max(0, 1 - height * 4));
    const value = color.getX(i);
    color.setXYZ(
      i,
      value * (1 - dirt * 0.59),
      value * (1 - dirt * 0.66),
      value * (1 - dirt * 0.74),
    );
  }
}

type IcePoint = readonly [number, number];

function iceCell(polygon: IcePoint[], site: IcePoint, other: IcePoint): IcePoint[] {
  const nx = other[0] - site[0];
  const nz = other[1] - site[1];
  const limit = (other[0] ** 2 + other[1] ** 2 - site[0] ** 2 - site[1] ** 2) / 2;
  const clipped: IcePoint[] = [];
  for (const [i, a] of polygon.entries()) {
    const b = polygon[(i + 1) % polygon.length];
    if (!b) throw new Error("Missing ice fracture vertex");
    const da = a[0] * nx + a[1] * nz - limit;
    const db = b[0] * nx + b[1] * nz - limit;
    if (da <= 0) clipped.push(a);
    if (da <= 0 !== db <= 0) {
      const t = da / (da - db);
      clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return clipped;
}

function iceFragment(kit: NarvaMesh, polygon: IcePoint[], side: number, shore: number) {
  const cx = polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length;
  const cz = polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length;
  const shrink = kit.next() < 0.8 ? 0.975 : 0.78 + kit.next() * 0.14;
  const x = side * (shore - cx);
  const y = 0.042 + kit.next() * 0.006;
  const rim: XYZ[] = [];
  for (const [i, a] of polygon.entries()) {
    const b = polygon[(i + 1) % polygon.length];
    if (!b) throw new Error("Missing ice fracture rim");
    for (const t of [0, 0.37, 0.69]) {
      const bite = t === 0 ? shrink : shrink - kit.next() * 0.07;
      const px = cx + (a[0] + (b[0] - a[0]) * t - cx) * bite;
      const pz = cz + (a[1] + (b[1] - a[1]) * t - cz) * bite;
      rim.push([side * (shore - px), 0.027 + kit.next() * 0.009, pz]);
    }
  }
  if (side > 0) rim.reverse();
  const top = [x, y, cz, ...rim.flat()];
  const indices: number[] = [];
  const edge: number[] = [];
  for (const [i, a] of rim.entries()) {
    const b = rim[(i + 1) % rim.length];
    if (!b) throw new Error("Missing ice fracture edge");
    indices.push(0, ((i + 1) % rim.length) + 1, i + 1);
    const bottom = -0.025 - kit.next() * 0.04;
    edge.push(...a, ...b, b[0], bottom, b[2], ...a, b[0], bottom, b[2], a[0], bottom, a[2]);
  }
  const surface = new BufferGeometry();
  surface.setAttribute("position", new Float32BufferAttribute(top, 3));
  const uv: number[] = [];
  for (let i = 0; i < top.length; i += 3) uv.push((top[i] ?? 0) / 3.7, (top[i + 2] ?? 0) / 3.7);
  surface.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  surface.setIndex(indices);
  surface.computeVertexNormals();
  // One continuous top projection and shared normals keep the fan triangulation invisible.
  kit.add("ice", surface, 3.7, 0.87 + kit.next() * 0.12, true);
  kit.add("ice-edge", faces(edge), 1, 0.28);
}

function shoreIce(kit: NarvaMesh, width: number, length: number) {
  if (kit.season !== "winter" && kit.season !== "thaw") return;
  const band = Math.min(width * 0.23, 8.5);
  const loadedBank = kit.next() < 0.5 ? -1 : 1;
  for (const side of [-1, 1]) {
    const bankReach = band * (side === loadedBank ? 0.72 : 0.29);
    const gapCenter = side * length * 0.16 + (kit.next() - 0.5) * length * 0.1;
    const gapHalf = length * (0.105 + kit.next() * 0.035);
    const sites: IcePoint[] = Array.from({ length: 78 }, () => [
      kit.next() * band,
      (kit.next() - 0.5) * length,
    ]);
    for (const site of sites) {
      const reach = bankReach * (0.83 + Math.sin(site[1] * 0.22 + side) * 0.17);
      const detached = site[0] > band * 0.82 && kit.next() < 0.24;
      if (!detached && site[0] > reach * (kit.season === "thaw" ? 0.64 : 1)) continue;
      let polygon: IcePoint[] = [
        [0, -length / 2 + 0.02],
        [band, -length / 2 + 0.02],
        [band, length / 2 - 0.02],
        [0, length / 2 - 0.02],
      ];
      for (const other of sites) {
        if (site !== other) polygon = iceCell(polygon, site, other);
      }
      // A bank-scale clearing is independent of cell density: fragmentation cannot fill it back in.
      if (polygon.some((point) => Math.abs(point[1] - gapCenter) < gapHalf)) continue;
      if (polygon.length >= 3) iceFragment(kit, polygon, side, width / 2 - 0.02);
    }
  }
}

function accumulation(
  kit: NarvaMesh,
  width: number,
  length: number,
  y: number,
  x = 0,
  z = 0,
  shoreline = false,
) {
  if (kit.season === "summer") return;
  const winter = kit.season === "winter";
  const autumn = kit.season === "autumn";
  if (shoreline && autumn) return;
  const slot = autumn ? "ground" : "snow";
  const inset = Math.min(width * 0.12, winter ? 3.5 : 1.9);
  const pieces = Math.max(3, Math.ceil(length / 5.8));
  const loadedSide = kit.next() < 0.5 ? -1 : 1;
  for (const side of [-1, 1]) {
    const clearing = side * length * 0.18 + (kit.next() - 0.5) * length * 0.1;
    for (let i = 0; i < pieces; i++) {
      if (kit.next() > (side === loadedSide ? 0.94 : 0.48)) continue;
      const along = (kit.next() - 0.5) * length * 0.94;
      if (Math.abs(along - clearing) < length * 0.16) continue;
      const radius = inset * (0.3 + kit.next() * 0.68) * (side === loadedSide ? 1 : 0.64);
      const px = x + side * (width / 2 - radius - 0.025);
      const pz = z + along;
      const run = Math.min(
        length / 2 - Math.abs(along) - 0.025,
        (length / pieces) * (winter ? 0.35 + kit.next() * 0.9 : 0.18 + kit.next() * 0.63),
      );
      surfacePatch(
        kit,
        slot,
        px,
        pz,
        y,
        radius,
        run,
        autumn ? 0.009 : winter ? 0.16 : 0.055,
        autumn ? 0.66 : 0.73,
      );
      if (kit.season === "thaw" && !shoreline) {
        surfacePatch(
          kit,
          "ground",
          px - side * radius * 0.66,
          pz + run * 0.32,
          y - 0.002,
          radius * 1.04,
          run * 0.81,
          0.001,
          0.52,
        );
        surfacePatch(
          kit,
          "water",
          px - side * radius * 0.7,
          pz + run * 0.32,
          y + 0.001,
          radius * 0.58,
          run * 0.46,
          0,
          0.67,
        );
      }
    }
  }
  if (width < 4 || shoreline) return;
  const crossPieces = Math.max(2, Math.ceil((width - inset * 4) / 6));
  for (const side of [-1, 1]) {
    if (side === loadedSide) continue;
    for (let i = 0; i < crossPieces; i++) {
      if (kit.next() < 0.55) continue;
      const px = x + (width - inset * 4) * (kit.next() - 0.5);
      const radius = Math.min(length * 0.11, inset) * (0.75 + kit.next() * 0.23);
      surfacePatch(
        kit,
        slot,
        px,
        z + side * (length / 2 - radius - 0.025),
        y,
        ((width - inset * 3) / crossPieces) * 0.63,
        radius,
        winter ? 0.13 : 0.04,
        autumn ? 0.65 : 0.69,
      );
    }
  }
}

function soil(kit: NarvaMesh, width: number, depth: number, thickness: number, y = 0, x = 0) {
  const geometry = new BoxGeometry(
    width,
    thickness,
    depth,
    Math.ceil(width / 0.65),
    1,
    Math.ceil(depth / 0.65),
  );
  const positions = geometry.getAttribute("position");
  for (let i = 0; i < positions.count; i++) {
    const px = positions.getX(i);
    const pz = positions.getZ(i);
    if (positions.getY(i) > 0) {
      const edge = Math.min(1, width / 2 - Math.abs(px), depth / 2 - Math.abs(pz));
      const hollows =
        (Math.sin(px * 0.77 + Math.sin(pz * 0.61)) + Math.cos(pz * 0.89 - px * 0.37) + 2) / 4;
      positions.setY(i, thickness / 2 - 0.026 * edge * hollows);
    }
  }
  geometry.translate(x, y - thickness / 2, 0);
  geometry.computeVertexNormals();
  kit.add(
    "ground",
    geometry,
    2.7,
    (px, _py, pz) =>
      0.7 +
      0.17 * Math.sin(px * 0.38 + Math.sin(pz * 0.27)) +
      0.1 * Math.cos(pz * 0.73 + px * 0.56),
  );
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
      accumulation(kit, 1.65, sidewalkLength, 0.077, x, offset);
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
  const girderDepth = Math.min(1.25, height * 0.24);
  const underside = height - 0.51;
  const haunchDepth = Math.min(0.75, height * 0.1);
  const supportZ = mode === "bridge-abutment" ? -length / 2 + 2.2 : 0;
  const bearingTop =
    underside - girderDepth - haunchDepth * (1 - Math.abs(supportZ) / (length / 2)) ** 2;
  const capTop = bearingTop - 0.16;
  const capDepth = Math.min(0.55, height * 0.13);
  const girderXs = [-0.375, -0.125, 0.125, 0.375].map((fraction) => fraction * roadWidth);
  kit.box("concrete", [width, 0.42, length], [0, height - 0.3, 0]);
  pavement(kit, roadWidth, length, height);
  for (const x of girderXs) {
    // Shallow parabolic haunches deepen over each pier and rise to the span midpoint.
    // The endpoint profile is identical on every 40 m repeat.
    for (let segment = 0; segment < 32; segment++) {
      const z = -length / 2 + ((segment + 0.5) * length) / 32;
      for (const flange of [false, true]) {
        const beam = new BoxGeometry(flange ? 0.95 : 0.3, 1, length / 32);
        const p = beam.getAttribute("position");
        for (let i = 0; i < p.count; i++) {
          const along = p.getZ(i) + z;
          const bottom =
            underside - girderDepth - haunchDepth * (1 - Math.abs(along) / (length / 2)) ** 2;
          p.setY(i, p.getY(i) > 0 ? (flange ? bottom + 0.17 : underside) : bottom);
        }
        beam.computeVertexNormals();
        kit.add(flange ? "aggregate" : "concrete", beam.translate(x, 0, z), 2.4);
      }
    }
    kit.box("concrete", [0.8, 0.16, length], [x, underside - 0.08, 0]);
  }
  for (const z of [-19.7, -10, 0, 10, 19.7]) {
    kit.box(
      "concrete",
      [roadWidth * 0.81, girderDepth * 0.64, 0.35],
      [0, underside - girderDepth * 0.32, z],
    );
  }
  for (const side of [-1, 1]) {
    kit.box("aggregate", [1.09, 0.25, length], [side * (width / 2 - 0.545), height - 0.032, 0]);
    kit.box("concrete", [0.3, 0.42, length], [side * (width / 2 - 0.15), height - 0.3, 0]);
    rails(kit, side * (width / 2 - 0.19), length, height + 0.091);
    streetlight(kit, side * (width / 2 - 0.53), side * 13, height + 0.093, -side);
    accumulation(kit, 0.62, length, height + 0.098, side * (width / 2 - 0.55));
  }
  if (mode !== "bridge-span") {
    for (const x of girderXs) {
      kit.box("steel", [0.72, 0.16, 0.9], [x, bearingTop - 0.08, supportZ]);
    }
    kit.box("concrete", [width * 0.91, capDepth, 3.5], [0, capTop - capDepth / 2, supportZ]);
  }
  if (mode === "bridge-abutment") {
    kit.box(
      "stone",
      [width * 0.86, capTop - capDepth, 4.4],
      [0, (capTop - capDepth) / 2, supportZ],
    );
    for (const side of [-1, 1]) {
      // Wing walls retain the approach fill and splay outward toward the bank.
      const wing = new BoxGeometry(0.75, capTop, 7);
      const p = wing.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const outward = (p.getZ(i) + 3.5) / 7;
        p.setX(i, p.getX(i) + side * outward * 1.1);
        p.setY(i, p.getY(i) * (1 - outward * 0.32));
      }
      wing.computeVertexNormals();
      kit.add("stone", wing.translate(side * width * 0.43, capTop / 2, -length / 2 + 3.5), 1.8);
    }
  } else if (mode === "bridge-pier") {
    const footing = Math.min(0.42, height * 0.12);
    const columnTop = capTop - capDepth;
    for (const x of [-width * 0.22, width * 0.22]) {
      kit.box("stone", [3.2, footing, 4.4], [x, footing / 2, 0]);
      const column = new BoxGeometry(2.15, columnTop - footing, 3.15);
      const p = column.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const taper = 1 - (p.getY(i) / (columnTop - footing) + 0.5) * 0.22;
        p.setX(i, p.getX(i) * taper);
        p.setZ(i, p.getZ(i) * taper);
      }
      column.computeVertexNormals();
      kit.add("concrete", column.translate(x, (footing + columnTop) / 2, 0), 2);
    }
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
  kit.add(
    "water",
    water,
    4,
    (x, _y, z) =>
      0.63 + 0.18 * Math.cos(x * 0.22 + Math.sin(z * 0.18)) + 0.1 * Math.sin(z * 0.43 + x * 0.17),
  );
  for (const side of [-1, 1]) {
    for (let run = 0; run < 3; run++) {
      const points: number[] = [];
      const centerX = side * width * (0.29 + run * 0.055);
      const start = -length * 0.43 + run * 6.1;
      const reach = length * 0.41;
      for (let i = 0; i < 24; i++) {
        const t = i / 24;
        const next = (i + 1) / 24;
        const px = centerX + Math.sin(t * 6.5 + run) * 0.34;
        const nx = centerX + Math.sin(next * 6.5 + run) * 0.34;
        const half = Math.sin(t * Math.PI) ** 2 * 0.034;
        const nextHalf = Math.sin(next * Math.PI) ** 2 * 0.034;
        points.push(
          px - half,
          0.073,
          start + t * reach,
          nx - nextHalf,
          0.073,
          start + next * reach,
          nx + nextHalf,
          0.073,
          start + next * reach,
          px - half,
          0.073,
          start + t * reach,
          nx + nextHalf,
          0.073,
          start + next * reach,
          px + half,
          0.073,
          start + t * reach,
        );
      }
      kit.add("foam", faces(points), 1, 0.58);
    }
  }
  shoreIce(kit, width, length);
  kit.anchor("water-north", [0, 0, length / 2]);
  kit.anchor("water-south", [0, 0, -length / 2], Math.PI);
  kit.anchor("water-east", [width / 2, 0, 0], Math.PI / 2);
  kit.anchor("water-west", [-width / 2, 0, 0], -Math.PI / 2);
}

export function riverbank(kit: NarvaMesh, { width, height }: INarvaDimensions, mode: string) {
  const length = narvaGrid;
  const stairs = mode === "river-stairs";
  const run = height * 0.93;
  const batter = height * 0.36;
  const waterEdge = width / 2;
  const gap = stairs ? Math.min(3.4, width * 0.28) : 0;
  const slabDepth = width - run;
  soil(kit, slabDepth, length, height, height, -run / 2);
  // The promenade and stair landing share the exact anchor elevation.
  kit.box("concrete", [1.56, 0.13, length], [waterEdge - run - 0.78, height - 0.065, 0]);
  const segments = gap
    ? ([
        [-length / 2, -gap / 2],
        [gap / 2, length / 2],
      ] as const)
    : ([[-length / 2, length / 2]] as const);
  for (const [low, high] of segments) {
    const wall = new BoxGeometry(run, height, high - low);
    const p = wall.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      if (p.getX(i) > 0) p.setX(i, p.getX(i) - batter * (p.getY(i) / height + 0.5));
    }
    wall.computeVertexNormals();
    kit.add(
      "stone",
      wall.translate(waterEdge - run / 2, height / 2, (low + high) / 2),
      1.8,
      (_x, y) => 0.65 + 0.3 * Math.min(1, y / (height * 0.45)),
    );
    const rows = Math.ceil(height / 0.5);
    const pitch = 1.5;
    const lean = Math.atan(batter / height);
    for (let row = 0; row < rows; row++) {
      const y = ((row + 0.5) * height) / rows;
      for (let z = low - ((row % 2) * pitch) / 2; z < high; z += pitch) {
        const start = Math.max(low, z);
        const end = Math.min(high, z + pitch);
        if (end - start < 0.06) continue;
        const block = new BoxGeometry(
          0.08 + kit.next() * 0.04,
          height / rows / Math.cos(lean) - 0.025,
          end - start - 0.025,
        )
          .rotateZ(lean)
          .translate(waterEdge - (batter * y) / height - 0.018, y, (start + end) / 2);
        kit.add("stone", block, 1.8, 0.72 + 0.25 * Math.min(1, y / (height * 0.5)));
      }
    }
    // Broad cap slabs and a waterfront toe distinguish retaining work from a tiled box.
    const topWidth = run - batter;
    for (let z = low; z < high; z += 2.5) {
      const span = Math.min(2.5, high - z);
      kit.box(
        "aggregate",
        [topWidth, 0.12, span - 0.018],
        [waterEdge - run + topWidth / 2, height - 0.06, z + span / 2],
      );
      kit.box(
        "concrete",
        [0.53, 0.2, span - 0.018],
        [waterEdge - batter - 0.18, height + 0.1, z + span / 2],
      );
    }
    kit.box("stone", [0.42, 0.16, high - low], [waterEdge - 0.21, 0.08, (low + high) / 2], 0, 0.6);
    for (let z = low + 3.2; z < high - 0.8; z += 6.4) {
      const pier = new BoxGeometry(0.3, height, 0.65);
      const p = pier.getAttribute("position");
      for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) - batter * (p.getY(i) / height + 0.5));
      pier.computeVertexNormals();
      kit.add("stone", pier.translate(waterEdge - 0.06, height / 2, z), 1.8);
      kit.box("concrete", [0.66, 0.25, 0.88], [waterEdge - batter - 0.17, height + 0.125, z]);
      // Dark recessed weep opening sits between the major masonry joints.
      const drainY = Math.min(0.7, height * 0.3);
      const faceX = waterEdge - (batter * drainY) / height;
      kit.box("void", [0.018, 0.22, 0.34], [faceX + 0.07, drainY, z + 1.4]);
      kit.box("stone", [0.16, 0.08, 0.52], [faceX, drainY + 0.16, z + 1.4]);
    }
    for (let z = low + 0.5; z < high - 0.3; z += 0.9 + kit.next() * 1.5) {
      const span = 0.17 + kit.next() * 0.2;
      kit.add(
        "aggregate",
        new DodecahedronGeometry(span)
          .scale(1, 0.48, 1.5)
          .rotateY(kit.next() * 6.28)
          .translate(waterEdge - span, span * 0.2, z),
        1.5,
        0.6,
      );
    }
  }
  if (stairs) {
    const landing = Math.min(0.6, run * 0.25);
    const stairRun = run - landing;
    const steps = Math.ceil(height / 0.18);
    kit.box("concrete", [landing, 0.16, gap], [waterEdge - landing / 2, -0.08, 0]);
    for (let n = 1; n <= steps; n++) {
      const y = (n * height) / steps;
      const x = waterEdge - landing - ((n - 0.5) * stairRun) / steps;
      kit.box("concrete", [stairRun / steps, y, gap], [x, y / 2, 0]);
      kit.box("aggregate", [stairRun / steps, 0.04, gap - 0.035], [x, y - 0.02, 0]);
    }
    for (const z of [-gap / 2 + 0.1, gap / 2 - 0.1]) {
      kit.beam("steel", [waterEdge - landing, 0.9, z], [waterEdge - run, height + 0.9, z], 0.065);
      for (let n = 0; n <= 4; n++) {
        const x = waterEdge - landing - (n * stairRun) / 4;
        const y = (n * height) / 4;
        kit.box("steel", [0.07, 0.9, 0.07], [x, y + 0.45, z]);
      }
      kit.beam(
        "steel",
        [waterEdge - run, height + 0.9, z],
        [waterEdge - run - 0.65, height + 0.9, z],
        0.065,
      );
    }
    kit.anchor("stairs-water", [waterEdge, 0, 0], Math.PI / 2);
    kit.anchor("stairs-walk", [waterEdge - run, height, 0], -Math.PI / 2);
  }
  accumulation(kit, slabDepth - 1.6, length, height + 0.012, -run / 2 - 0.8);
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
  if (parking) kit.box(base, [width, thickness, depth], [0, -thickness / 2, 0]);
  else soil(kit, width, depth, thickness);
  if (earth) {
    accumulation(kit, width, depth, 0.011);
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
    if (yard) {
      const slabs = Math.ceil((width * 0.92) / 1.35);
      for (let slab = 0; slab < slabs; slab++) {
        const span = (width * 0.92) / slabs;
        kit.box(
          "concrete",
          [span - 0.025, 0.093, 1.21],
          [(slab + 0.5 - slabs / 2) * span, 0.021, side * depth * 0.31],
          0,
          0.62 + kit.next() * 0.28,
        );
      }
    }
  }
  if (yard) {
    surfacePatch(kit, "ground", 0, 0, 0.001, width * 0.24, depth * 0.19, 0.008, 0.65);
    for (const side of [-1, 1]) {
      const count = Math.ceil(width * 1.7);
      for (let i = 0; i < count; i++) {
        const x = (kit.next() - 0.5) * width * 0.91;
        const z = side * (depth * 0.31 + 0.73 + kit.next() * 0.44);
        const size = 0.035 + kit.next() * 0.075;
        const stone = new DodecahedronGeometry(size)
          .scale(1.4, 0.43, 0.8)
          .rotateY(kit.next() * Math.PI)
          .translate(x, size * 0.17, z);
        kit.add("aggregate", stone, 0.8, 0.58 + kit.next() * 0.3);
      }
    }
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
  accumulation(kit, width, depth, 0.012);
  kit.anchor("tile-north", [0, 0, depth / 2]);
  kit.anchor("tile-south", [0, 0, -depth / 2], Math.PI);
}
