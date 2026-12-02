import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { TessellateModifier } from "three/addons/modifiers/TessellateModifier.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import Arbor from "../vendor/arbor.js";
import { faces, rubble } from "./narva-buildings.js";
import { type INarvaDimensions, type NarvaMesh, type NarvaSlot, narvaGrid } from "./narva-kit.js";
import { staticKitTexture } from "./static-kit-materials.js";
import { StaticKitMesh } from "./static-kit-mesh.js";

export function canopy(kit: NarvaMesh, { width, height, depth }: INarvaDimensions, mode: string) {
  const gas = mode === "fuel-canopy";
  const roofY = height - 0.25;
  kit.box("roof", [width, 0.24, depth], [0, roofY, 0]);
  for (const side of [-1, 1]) {
    kit.box("paint", [width, 0.27, 0.115], [0, roofY, side * (depth / 2 - 0.045)]);
    kit.box("marking", [width, 0.075, 0.12], [0, roofY + 0.14, side * (depth / 2 - 0.044)]);
    kit.box("steel", [0.09, 0.37, depth], [side * (width / 2 - 0.045), roofY, 0]);
  }
  for (const side of [-1, 1]) {
    for (const z of [-depth * 0.29, depth * 0.29]) {
      const x = side * width * 0.36;
      kit.box("concrete", [0.8, 0.2, 0.82], [x, 0.1, z]);
      kit.box("steel", [0.24, roofY - 0.2, 0.29], [x, (roofY + 0.2) / 2, z]);
      kit.box("marking", [0.74, 0.044, 0.23], [x, roofY - 0.14, z]);
    }
    const x = side * width * 0.21;
    if (gas) {
      kit.box("concrete", [1.1, 0.17, depth * 0.64], [x, 0.085, 0]);
      for (const z of [-depth * 0.19, depth * 0.19]) {
        kit.box("paint", [0.5, 1.29, 0.72], [x, 0.81, z]);
        kit.box("void", [0.036, 0.26, 0.54], [x - 0.256, 1.1, z]);
        kit.box("steel", [0.54, 0.09, 0.77], [x, 1.49, z]);
        kit.beam("rubber", [x, 1.12, z + 0.36], [x, 0.39, z + 0.49], 0.036);
      }
    } else {
      kit.box("concrete", [0.5, 0.18, depth * 0.94], [x, 0.09, 0]);
      kit.box("steel", [0.7, 0.18, 0.26], [x, roofY - 0.19, -depth * 0.22]);
      kit.box("void", [0.5, 0.11, 0.05], [x, roofY - 0.19, -depth * 0.36]);
    }
  }
  kit.anchor("canopy-center", [0, roofY - 0.12, 0]);
  kit.anchor("entry", [0, 0, depth / 2]);
}

export function track(kit: NarvaMesh, mode: string) {
  const length = narvaGrid;
  const count = 64;
  for (const center of mode === "track-double" ? [-2.1, 2.1] : [0]) {
    kit.box("ground", [3.12, 0.22, length], [center, -0.11, 0]);
    for (let i = 0; i < count; i++) {
      const z = ((i + 0.5) / count - 0.5) * length;
      kit.box("wood", [2.54, 0.14, 0.235], [center, 0.028, z], 0, 0.78 + kit.next() * 0.22);
      for (const side of [-1, 1]) {
        kit.box("rust", [0.26, 0.035, 0.24], [center + side * 0.765, 0.103, z]);
      }
    }
    for (const side of [-1, 1]) {
      const x = center + side * 0.765;
      kit.box("rust", [0.12, 0.12, length], [x, 0.167, 0]);
      kit.box("steel", [0.084, 0.055, length], [x, 0.239, 0]);
    }
    const label = center === 0 ? "" : center < 0 ? "-west" : "-east";
    kit.anchor(`track${label}-north`, [center, 0.2665, length / 2]);
    kit.anchor(`track${label}-south`, [center, 0.2665, -length / 2], Math.PI);
  }
}

function wheel(
  kit: NarvaMesh,
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  slot: NarvaSlot,
) {
  kit.add(
    slot,
    new CylinderGeometry(radius, radius, width, 16).rotateZ(Math.PI / 2).translate(x, y, z),
    1.72,
  );
  kit.add(
    "steel",
    new CylinderGeometry(radius * 0.45, radius * 0.45, width + 0.026, 10)
      .rotateZ(Math.PI / 2)
      .translate(x, y, z),
    1.5,
  );
}

export function industrial(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
) {
  if (mode === "storage-tank" || mode === "chimney") {
    const chimney = mode === "chimney";
    const rad = width / 2;
    kit.cylinder("concrete", rad + 0.22, 0.31, [0, 0.155, 0], 32);
    kit.cylinder(
      chimney ? "brick" : "steel",
      rad,
      height - 0.31,
      [0, (height + 0.31) / 2, 0],
      32,
      chimney ? rad * 0.68 : rad,
    );
    const rings = chimney ? 8 : 5;
    for (let i = 1; i <= rings; i++) {
      const y = (i / rings) * height;
      const r = chimney ? rad * (1 - (0.32 * y) / height) : rad;
      kit.cylinder(
        i % 2 === 0 ? "rust" : "steel",
        r + 0.03,
        chimney ? 0.22 : 0.045,
        [0, y - 0.09, 0],
        32,
      );
    }
    for (let y = 0.5; y < height; y += 0.28) {
      const x = chimney ? rad * (1 - (0.32 * y) / height) : rad;
      kit.box("rust", [0.055, 0.036, 0.44], [x + 0.055, y, 0]);
    }
    kit.anchor("top", [0, height, 0]);
    return;
  }
  if (mode === "gantry") {
    for (const x of [-width / 2 + 0.16, width / 2 - 0.16]) {
      for (const z of [-depth / 2 + 0.16, depth / 2 - 0.16]) {
        kit.box("concrete", [0.62, 0.31, 0.63], [x, 0.155, z]);
        kit.box("rust", [0.22, height - 0.31, 0.24], [x, (height + 0.31) / 2, z]);
      }
      kit.beam("rust", [x, height, -depth / 2], [x, height, depth / 2], 0.21);
      kit.beam("steel", [x, height - 0.7, -depth / 2], [x, height - 0.7, depth / 2], 0.12);
      for (let i = 0; i < 7; i++) {
        const z = (i / 7 - 0.5) * depth;
        kit.beam("rust", [x, height - 0.7, z], [x, height, z + depth / 7], 0.082);
      }
    }
    for (const z of [-depth / 2, depth / 2]) kit.box("steel", [width, 0.21, 0.22], [0, height, z]);
    kit.anchor("beam-top", [0, height + 0.105, 0]);
    return;
  }
  const tanker = mode === "tank-car";
  kit.box("steel", [width * 0.86, 0.36, depth], [0, 0.86, 0]);
  for (const x of [-0.765, 0.765]) {
    for (const z of [-0.35, -0.22, 0.22, 0.35])
      wheel(kit, x, 0.38, depth * z, 0.38, 0.107, "steel");
  }
  for (const z of [-depth / 2, depth / 2]) kit.box("steel", [0.34, 0.22, 0.37], [0, 0.82, z]);
  if (tanker) {
    const radius = width * 0.43;
    const bodyY = 1.19 + radius;
    kit.add(
      "concrete",
      new CylinderGeometry(radius, radius, depth - 1.25, 32)
        .rotateX(Math.PI / 2)
        .translate(0, bodyY, 0),
      2.25,
    );
    for (const side of [-1, 1]) {
      const z = side * (depth / 2 - 0.75);
      kit.add(
        "concrete",
        new SphereGeometry(radius, 24, 14).scale(1, 1, 0.32).translate(0, bodyY, z),
        2.25,
      );
      kit.add(
        "rust",
        new CylinderGeometry(radius + 0.018, radius + 0.018, 0.16, 32)
          .rotateX(Math.PI / 2)
          .translate(0, bodyY, depth * side * 0.27),
      );
    }
    kit.cylinder("steel", 0.36, 0.19, [0, bodyY + radius, -depth * 0.09], 20);
    for (let y = 1.21; y < bodyY + radius; y += 0.25)
      kit.box("steel", [0.039, 0.04, 0.42], [radius + 0.088, y, 0]);
  } else {
    const carHeight = height - 1.04;
    kit.box("paint", [width, carHeight, depth - 0.61], [0, 1.04 + carHeight / 2, 0]);
    kit.box("roof", [width + 0.06, 0.18, depth - 0.51], [0, height - 0.06, 0]);
    for (const side of [-1, 1]) {
      for (let i = -5; i <= 5; i++)
        kit.box(
          "rust",
          [0.076, carHeight, 0.091],
          [(side * width) / 2, 1.04 + carHeight / 2, (i * (depth - 0.95)) / 11],
        );
      kit.box(
        "rust",
        [0.058, carHeight - 0.26, depth * 0.23],
        [side * (width / 2 + 0.04), 1.04 + carHeight / 2, 0],
      );
    }
  }
  kit.anchor("coupler-north", [0, 0.82, depth / 2]);
  kit.anchor("coupler-south", [0, 0.82, -depth / 2], Math.PI);
}

let sackDonor: BufferGeometry | undefined;

function sackGeometry() {
  if (!sackDonor) {
    // Poly Haven cement_bag CC0 geometry, with all donor materials and branding removed.
    const bytes = readFileSync(new URL("../scans/narva-sack.bin", import.meta.url));
    if (bytes.byteLength !== 22280) throw new Error("Invalid Narva sack geometry");
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    sackDonor = new BufferGeometry()
      .setAttribute("position", new BufferAttribute(new Float32Array(buffer, 0, 1614), 3))
      .setAttribute("normal", new BufferAttribute(new Float32Array(buffer, 6456, 1614), 3))
      .setAttribute("uv", new BufferAttribute(new Float32Array(buffer, 12912, 1076), 2))
      .setIndex(new BufferAttribute(new Uint16Array(buffer, 17216, 2532), 1))
      .rotateY(Math.PI / 2);
    sackDonor.computeBoundingBox();
    const bounds = sackDonor.boundingBox;
    if (!bounds) throw new Error("Missing Narva sack bounds");
    const size = bounds.getSize(new Vector3());
    const center = bounds.getCenter(new Vector3());
    sackDonor
      .translate(-center.x, -bounds.min.y, -center.z)
      .scale(1 / size.x, 1 / size.y, 1 / size.z);
  }
  return sackDonor.clone();
}

function sandbag(
  kit: NarvaMesh,
  length: number,
  height: number,
  depth: number,
  center: [number, number, number],
  turn: number,
) {
  const donor = sackGeometry().scale(length, height, depth);
  const body = new TessellateModifier(0.075, 4).modify(donor);
  donor.dispose();
  const phase = kit.next() * Math.PI * 2;
  const tint = 0.72 + kit.next() * 0.25;
  const add = (mesh: BufferGeometry, tone = tint) => {
    kit.add("canvas", mesh.rotateY(turn).translate(...center), 0.269, (x, y, z) => {
      const damp = Math.max(0, 1 - (y - center[1]) / (height * 0.46));
      const stain = 0.5 + 0.5 * Math.sin(x * 10 + z * 8 + phase);
      return tone - 0.19 * damp - 0.12 * stain;
    });
  };
  const shape = (x: number, y: number, z: number) => {
    const across = x / (length * 0.5);
    const around = z / (depth * 0.5);
    const vertical = y / height - 0.46;
    const closure = Math.max(0, (across - 0.47) / 0.53);
    const closedEnd = Math.max(0, (-across - 0.7) / 0.3);
    const pinch = 1 - 0.83 * closure ** 1.8 - 0.19 * closedEnd;
    const shoulder = 1 - 0.2 * Math.abs(across) ** 2;
    const belly = 1 - 0.24 * Math.abs(around) ** 2;
    const wrinkle = Math.sin(around * 15 + closure * 4 + phase) * closure * 0.055;
    const settling = 0.025 * Math.sin(across * 4 + around * 2 + phase);
    return new Vector3(
      x + length * 0.012 * Math.sin(around * 5 + phase) * (1 - across ** 2),
      Math.max(0, height * (0.46 + vertical * shoulder * belly * pinch + wrinkle + settling)),
      z * shoulder * pinch * (1 + 0.05 * Math.sin(across * 5 + phase)) + depth * closure * 0.035,
    );
  };
  const positions = body.getAttribute("position");
  for (let i = 0; i < positions.count; i++) {
    const point = shape(positions.getX(i), positions.getY(i), positions.getZ(i));
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  body.computeBoundingBox();
  const floor = body.boundingBox?.min.y ?? 0;
  body.translate(0, -floor, 0);
  body.deleteAttribute("normal");
  body.deleteAttribute("uv");
  const smooth = mergeVertices(body, 0.00001);
  body.dispose();
  smooth.computeVertexNormals();
  smooth.setAttribute(
    "uv",
    new BufferAttribute(new Float32Array(smooth.getAttribute("position").count * 2), 2),
  );
  add(smooth);
  for (const side of [-1, 1]) {
    const points = [-0.48, -0.35, -0.2, 0, 0.2, 0.35, 0.48].map((fraction) => {
      const point = shape(fraction * length, height * 0.38, side * depth * 0.46);
      point.y -= floor;
      return point;
    });
    add(new TubeGeometry(new CatmullRomCurve3(points), 28, 0.0032, 4, false), tint * 0.87);
  }
  const mouth = shape(length * 0.5, height * 0.46, 0);
  mouth.y -= floor;
  const neck = new CylinderGeometry(depth * 0.065, depth * 0.024, length * 0.065, 12, 4, true)
    .rotateZ(-Math.PI / 2)
    .translate(mouth.x + length * 0.021, mouth.y, mouth.z);
  const neckPositions = neck.getAttribute("position");
  for (let i = 0; i < neckPositions.count; i++) {
    neckPositions.setY(i, neckPositions.getY(i) + Math.sin(i * 2.37) * height * 0.025);
  }
  neck.computeVertexNormals();
  add(neck, tint * 0.88);
  const tie = new CatmullRomCurve3(
    Array.from({ length: 13 }, (_, i) => {
      const angle = (i / 12) * Math.PI * 2;
      return new Vector3(
        mouth.x + length * 0.005,
        mouth.y + Math.cos(angle) * depth * 0.028,
        mouth.z + Math.sin(angle) * depth * 0.032,
      );
    }),
  );
  add(new TubeGeometry(tie, 24, 0.0025, 4, false), tint * 0.62);
}

export function prop(kit: NarvaMesh, { width, height, depth }: INarvaDimensions, mode: string) {
  switch (mode) {
    case "barrier": {
      const vertices = [
        -depth / 2,
        0,
        -depth * 0.32,
        height * 0.29,
        -depth * 0.19,
        height,
        depth * 0.19,
        height,
        depth * 0.32,
        height * 0.29,
        depth / 2,
        0,
      ];
      const w = width / 2;
      const pts: number[] = [];
      for (let i = 0; i < 6; i++) {
        const j = ((i + 1) % 6) * 2;
        const [z, y] = vertices.slice(i * 2, i * 2 + 2) as [number, number];
        const [q, t] = vertices.slice(j, j + 2) as [number, number];
        pts.push(-w, y, z, w, y, z, w, t, q, -w, y, z, w, t, q, -w, t, q);
        if (i > 0 && i < 5)
          pts.push(-w, 0, -depth / 2, -w, y, z, -w, t, q, w, 0, -depth / 2, w, t, q, w, y, z);
      }
      kit.add("concrete", faces(pts, true));
      kit.anchor("left", [-w, 0, 0], -Math.PI / 2);
      kit.anchor("right", [w, 0, 0], Math.PI / 2);
      break;
    }
    case "sandbags": {
      const rows = Math.max(1, Math.round(height / 0.19));
      const sackHeight = height / (1 + (rows - 1) * 0.86);
      const lift = sackHeight * 0.86;
      for (let row = 0; row < rows; row++) {
        const count = Math.max(2, Math.round(width / 0.6) - (row % 2));
        const span = width / count;
        for (let i = 0; i < count; i++) {
          const x = ((i + 0.5) / count - 0.5) * width;
          const angle = (kit.next() - 0.5) * 0.28;
          const bagDepth = depth * (0.83 + kit.next() * 0.12);
          sandbag(
            kit,
            span * 1.035,
            sackHeight,
            bagDepth,
            [x, row * lift, (kit.next() - 0.5) * depth * 0.11],
            angle,
          );
        }
      }
      kit.anchor("left", [-width / 2, 0, 0], -Math.PI / 2);
      kit.anchor("right", [width / 2, 0, 0], Math.PI / 2);
      break;
    }
    case "pipe": {
      const outer = height / 2;
      const inner = outer - Math.min(0.115, outer * 0.16);
      const vertices: number[] = [];
      const sections = 32;
      for (let i = 0; i < sections; i++) {
        const a = (i * Math.PI * 2) / sections;
        const b = ((i + 1) * Math.PI * 2) / sections;
        const at = (r: number, phi: number, z: number) => [
          Math.cos(phi) * r,
          outer + Math.sin(phi) * r,
          z,
        ];
        const front = depth / 2;
        const rear = -front;
        const quad = (p: number[], q: number[], r: number[], s: number[]) =>
          vertices.push(...p, ...q, ...r, ...p, ...r, ...s);
        quad(at(outer, a, front), at(outer, a, rear), at(outer, b, rear), at(outer, b, front));
        quad(at(inner, b, front), at(inner, b, rear), at(inner, a, rear), at(inner, a, front));
        quad(at(outer, a, front), at(outer, b, front), at(inner, b, front), at(inner, a, front));
        quad(at(outer, b, rear), at(outer, a, rear), at(inner, a, rear), at(inner, b, rear));
      }
      kit.add("concrete", faces(vertices), 1.4);
      kit.anchor("pipe-front", [0, outer, depth / 2]);
      kit.anchor("pipe-rear", [0, outer, -depth / 2], Math.PI);
      break;
    }
    case "bollard":
      kit.cylinder("concrete", 0.19, 0.11, [0, 0.055, 0], 12);
      kit.cylinder("steel", 0.075, height, [0, height / 2, 0], 12);
      for (const y of [height * 0.52, height * 0.78])
        kit.cylinder("paint", 0.077, 0.095, [0, y, 0], 12);
      break;
    case "pallet":
    case "crate": {
      const pallet = mode === "pallet";
      const board = Math.min(0.092, height * 0.2);
      if (!pallet) {
        kit.box("wood", [width - 0.054, height - 0.054, depth - 0.054], [0, height / 2, 0]);
        for (const z of [-depth / 2, depth / 2]) {
          for (const x of [-width * 0.43, width * 0.43])
            kit.box("wood", [0.11, height, 0.046], [x, height / 2, z], 0, 0.7);
          kit.beam(
            "wood",
            [-width * 0.4, height * 0.16, z],
            [width * 0.4, height * 0.84, z],
            0.091,
          );
        }
      } else {
        for (let i = 0; i < 7; i++)
          kit.box(
            "wood",
            [width / 7 - 0.018, board, depth],
            [((i + 0.5) / 7 - 0.5) * width, height - board / 2, 0],
          );
        for (const x of [-width * 0.37, 0, width * 0.37])
          kit.box("wood", [0.11, height - board, depth], [x, (height - board) / 2, 0], 0, 0.78);
      }
      kit.anchor("top", [0, height, 0]);
      break;
    }
    case "drum":
      kit.cylinder("paint", width / 2, height, [0, height / 2, 0], 24);
      for (const y of [0.05, height * 0.35, height * 0.65, height - 0.05])
        kit.cylinder("rust", width / 2 + 0.019, 0.046, [0, y, 0], 24);
      kit.cylinder("steel", 0.035, 0.021, [width * 0.27, height + 0.005, 0], 10);
      kit.anchor("top", [0, height + 0.015, 0]);
      break;
    case "manhole":
    case "drain": {
      if (mode === "manhole") {
        kit.cylinder("rust", width / 2, 0.096, [0, -0.043, 0], 32);
        kit.cylinder("steel", width * 0.45, 0.014, [0, 0.012, 0], 32);
        for (let i = -4; i <= 4; i++)
          kit.box("rust", [0.02, 0.011, width * 0.61], [i * width * 0.06, 0.021, 0]);
      } else {
        kit.box("void", [width, 0.08, depth], [0, -0.04, 0]);
        for (let i = 0; i < 13; i++)
          kit.box(
            "steel",
            [width * 0.9, 0.035, depth / 24],
            [0, -0.011, ((i + 0.5) / 13 - 0.5) * depth],
          );
        for (const x of [-width * 0.47, width * 0.47])
          kit.box("rust", [0.04, 0.045, depth], [x, -0.009, 0]);
      }
      break;
    }
    case "rubble":
      rubble(kit, 0, 0, width, depth, 94);
      for (let i = 0; i < 13; i++) {
        const stone = new DodecahedronGeometry(0.29 + kit.next() * 0.4);
        kit.add(
          "aggregate",
          stone
            .scale(1.2, 0.65, 0.72)
            .rotateY(kit.next() * 6.3)
            .translate((kit.next() - 0.5) * width * 0.43, 0.28, (kit.next() - 0.5) * depth * 0.45),
          1.3,
        );
      }
      break;
    default:
      throw new Error(`Unknown Narva prop ${mode}`);
  }
}

export function streetscape(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
) {
  if (mode === "container" || mode === "kiosk") {
    const container = mode === "container";
    const slot = container ? "paint" : "concrete";
    kit.box(slot, [width, height, depth - 0.05], [0, height / 2, 0]);
    kit.box("roof", [width + 0.07, 0.13, depth + 0.08], [0, height - 0.045, 0]);
    for (const side of [-1, 1]) {
      if (container) {
        const count = Math.ceil(depth / 0.29);
        for (let i = 0; i < count; i++)
          kit.box(
            "rust",
            [0.055, height * 0.85, 0.046],
            [(side * width) / 2, height / 2, depth * ((i + 0.5) / count - 0.5)],
          );
        for (const x of [0.18, 0.35])
          kit.box(
            "steel",
            [0.034, height * 0.83, 0.058],
            [side * width * x, height / 2, depth / 2],
          );
      } else {
        kit.box(
          "void",
          [width * 0.31, height * 0.59, 0.055],
          [side * width * 0.23, height * 0.46, depth / 2],
        );
        kit.box(
          "glass",
          [width * 0.286, height * 0.38, 0.03],
          [side * width * 0.23, height * 0.58, depth / 2 + 0.036],
        );
        kit.box(
          "paint",
          [width * 0.34, 0.095, 0.15],
          [side * width * 0.23, height * 0.38, depth / 2 + 0.07],
        );
      }
    }
    kit.anchor("front", [0, 0, depth / 2]);
    kit.anchor("top", [0, height + 0.02, 0]);
    return;
  }
  if (mode === "fence" || mode === "guardrail") {
    const guard = mode === "guardrail";
    const posts = Math.ceil(width / 2.15);
    for (let i = 0; i <= posts; i++) {
      const x = (i / posts - 0.5) * width;
      kit.box("steel", [0.078, height, 0.088], [x, height / 2, 0]);
      kit.box("concrete", [0.23, 0.092, 0.26], [x, 0.046, 0]);
    }
    if (guard) {
      for (const y of [height * 0.76, height * 0.9])
        kit.box("steel", [width, height * 0.12, 0.087], [0, y, depth / 2]);
    } else {
      for (const y of [height * 0.14, height * 0.9])
        kit.box("steel", [width, 0.042, 0.051], [0, y, 0]);
      const bars = Math.ceil(width / 0.16);
      for (let i = 0; i < bars; i++)
        kit.box(
          "steel",
          [0.022, height * 0.8, 0.027],
          [width * ((i + 0.5) / bars - 0.5), height * 0.5, 0],
        );
    }
    kit.anchor("left", [-width / 2, 0, 0], -Math.PI / 2);
    kit.anchor("right", [width / 2, 0, 0], Math.PI / 2);
    return;
  }
  if (mode === "crater") {
    for (let i = 0; i < 36; i++) {
      const turn = (i / 36) * Math.PI * 2;
      const ring = width * (0.34 + kit.next() * 0.047);
      const span = 0.31 + kit.next() * 0.52;
      const g = new DodecahedronGeometry(span).scale(1.5, 0.65, 0.8).rotateY(turn);
      kit.add(
        "ground",
        g.translate(Math.cos(turn) * ring, span * 0.17, (Math.sin(turn) * ring * depth) / width),
      );
    }
    rubble(kit, 0, 0, width, depth, 38);
    kit.anchor("center", [0, 0, 0]);
    return;
  }
  if (mode === "arch-obstacle") {
    for (const angle of [0, Math.PI / 3, (Math.PI * 2) / 3]) {
      const x = (Math.cos(angle) * width) / 2;
      const z = (Math.sin(angle) * width) / 2;
      kit.beam("rust", [-x, 0.095, -z], [x, height, z], 0.13, 0.09);
    }
    return;
  }
  const signal = mode === "traffic-signal";
  const fuel = mode === "fuel-sign";
  kit.cylinder("steel", fuel ? 0.12 : 0.049, height, [0, height / 2, 0], 12);
  kit.box("concrete", [0.23, 0.09, 0.22], [0, 0.045, 0]);
  if (signal) {
    kit.box("steel", [width, 0.77, 0.22], [0, height - 0.37, 0.14]);
    for (let i = 0; i < 3; i++) {
      const y = height - 0.16 - i * 0.224;
      kit.add(
        i === 0 ? "paint" : "glass",
        new CylinderGeometry(0.071, 0.071, 0.045, 16).rotateX(Math.PI / 2).translate(0, y, 0.266),
      );
    }
  } else {
    kit.box("paint", [width, fuel ? 1.45 : width, 0.082], [0, height - 0.31, 0.06]);
    kit.box(
      "marking",
      [width * 0.84, fuel ? 1.17 : width * 0.84, 0.023],
      [0, height - 0.31, 0.111],
    );
    kit.box("void", [width * 0.65, fuel ? 0.42 : width * 0.45, 0.007], [0, height - 0.37, 0.126]);
  }
}

/** Owned CC-BY donor geometry with authored UV atlases, normalized into the same bake contract. */
export async function donorWreck(
  dimensions: INarvaDimensions,
  id: "car-wreck" | "truck-wreck",
  scanned: boolean,
  tint: string,
): Promise<Group> {
  const name = id === "car-wreck" ? "car" : "van";
  const bytes = await readFile(new URL(`../scans/narva-${name}-wreck.glb`, import.meta.url));
  const loader = new GLTFLoader();
  // Replace the browser-only WebP image path with the package's existing Node decoder.
  loader.register((parser) => ({
    name: "EXT_texture_webp",
    async loadTexture(index: number) {
      const texture = parser.json.textures[index];
      const image =
        parser.json.images[texture.extensions?.EXT_texture_webp?.source ?? texture.source];
      if (image.bufferView === undefined)
        throw new Error(`Narva ${name}: donor image must be embedded`);
      const encoded = await parser.getDependency("bufferView", image.bufferView);
      const map = await staticKitTexture(
        Buffer.from(encoded),
        true,
        image.name ?? `${name}-${index}`,
      );
      map.flipY = false;
      return map;
    },
  }));
  const donor = (
    await loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      "",
    )
  ).scene;
  donor.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(donor);
  const size = bounds.getSize(new Vector3());
  const center = bounds.getCenter(new Vector3());
  if (Math.min(size.x, size.y, size.z) <= 0) throw new Error(`Narva ${name}: empty donor bounds`);
  const group = new Group();
  group.name = `narva-${id}`;
  donor.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    if (!(node.material instanceof MeshStandardMaterial))
      throw new Error(`Narva ${name}: expected one PBR material per primitive`);
    const geometry = node.geometry
      .clone()
      .applyMatrix4(node.matrixWorld)
      .translate(-center.x, -bounds.min.y, -center.z)
      .scale(dimensions.width / size.x, dimensions.height / size.y, dimensions.depth / size.z);
    const material = node.material.clone();
    material.name = "paint";
    material.color.multiply(new Color(tint));
    if (!scanned) material.map = null;
    const part = new StaticKitMesh<"paint">();
    part.add("paint", geometry);
    group.add(part.finish(node.name, { paint: material }));
  });
  group.userData = {
    units: "m",
    up: "+Y",
    front: "+Z",
    source: {
      author: "Oleg Verenko / CG Vision",
      license: "CC-BY-4.0",
      url: "https://www.fab.com/listings/ed740921-9f30-4444-8c8e-c55db80c7304",
      modifications:
        "Imported static geometry; embedded color atlases compressed to WebP; centered, grounded and dimensioned. Original normal and roughness maps were not recovered by import.",
    },
  };
  return group;
}

// A side profile extruded across the vehicle; bevels catch light on thin metal edges.
function vehicleProfile(
  kit: NarvaMesh,
  slot: NarvaSlot,
  points: [number, number][],
  width: number,
  x = 0,
) {
  const profile = new Shape();
  points.forEach(([z, y], i) => (i ? profile.lineTo(z, y) : profile.moveTo(z, y)));
  profile.closePath();
  const geometry = new ExtrudeGeometry(profile, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 1,
    steps: 1,
  })
    .rotateY(-Math.PI / 2)
    .translate(x + width / 2, 0, 0);
  kit.add(slot, geometry);
}

function trackedWreck(kit: NarvaMesh, { width: w, height: h, depth: d }: INarvaDimensions) {
  const r = h * 0.198;
  const end = d * 0.35;
  for (const side of [-1, 1]) {
    const x = side * w * 0.41;
    for (let i = 0; i < 7; i++) {
      const z = -end + (2 * end * i) / 6;
      wheel(kit, x, r, z, r * 0.88, w * 0.105, "rubber");
      kit.beam("steel", [x * 0.75, r * 1.6, z - r * 0.35], [x, r, z], r * 0.14);
    }
    // Closed capsule path: upper/lower runs and circular wrap on both sprockets.
    for (const top of [-1, 1])
      for (let i = 0; i < 24; i++) {
        const z = -end + (i + 0.5) * ((end * 2) / 24);
        // One missing upper shoe and a loose sagging shoe expose the damaged running gear.
        if (side === -1 && top === 1 && i === 18) continue;
        kit.box("rust", [w * 0.16, r * 0.12, ((end * 2) / 24) * 0.95], [x, r + top * r * 0.98, z]);
      }
    for (const direction of [-1, 1])
      for (let i = 0; i <= 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 10;
        kit.add(
          "rust",
          new BoxGeometry(w * 0.16, r * 0.12, r * 0.3)
            .rotateX(-direction * angle + Math.PI / 2)
            .translate(x, r + Math.sin(angle) * r, direction * (end + Math.cos(angle) * r)),
          2,
        );
      }
    kit.box("steel", [w * 0.19, 0.045, d * 0.56], [x, r * 2.12, -d * 0.1], side * 0.025);
  }
  vehicleProfile(
    kit,
    "paint",
    [
      [-d * 0.43, h * 0.34],
      [-d * 0.36, h * 0.63],
      [d * 0.23, h * 0.63],
      [d * 0.45, h * 0.39],
      [d * 0.37, h * 0.28],
    ],
    w * 0.69,
  );
  vehicleProfile(
    kit,
    "paint",
    [
      [-d * 0.22, h * 0.66],
      [-d * 0.14, h * 0.86],
      [d * 0.1, h * 0.83],
      [d * 0.19, h * 0.67],
    ],
    w * 0.56,
  );
  // Open hatch ring and displaced lid reveal a dark interior, not a solid turret cap.
  kit.add(
    "steel",
    new TorusGeometry(w * 0.12, w * 0.022, 6, 24)
      .rotateX(Math.PI / 2)
      .translate(-w * 0.08, h * 0.87, -d * 0.06),
    0.7,
  );
  kit.cylinder("void", w * 0.1, 0.018, [-w * 0.08, h * 0.855, -d * 0.06]);
  kit.add(
    "paint",
    new CylinderGeometry(w * 0.13, w * 0.13, 0.04, 20)
      .rotateX(0.95)
      .translate(-w * 0.08, h * 0.95, -d * 0.17),
    1,
  );
  kit.add(
    "steel",
    new CylinderGeometry(w * 0.045, w * 0.06, d * 0.25, 12)
      .rotateX(Math.PI / 2)
      .translate(0, h * 0.73, d * 0.27),
    0.7,
  );
  kit.add(
    "void",
    new CylinderGeometry(w * 0.035, w * 0.035, 0.012, 12)
      .rotateX(Math.PI / 2)
      .translate(0, h * 0.73, d * 0.396),
    0.7,
  );
  for (let i = 0; i < 9; i++)
    kit.box("void", [w * 0.43, 0.018, 0.045], [0, h * 0.638, -d * 0.34 + i * d * 0.012]);
  kit.box("rust", [w * 0.16, 0.06, d * 0.16], [-w * 0.43, 0.07, d * 0.33], -0.21);
}

export function wreck(kit: NarvaMesh, dimensions: INarvaDimensions, mode: string) {
  if (mode !== "tracked-wreck") throw new Error(`Narva procedural wreck: unsupported ${mode}`);
  trackedWreck(kit, dimensions);
}

export function winterBirch(kit: NarvaMesh, height: number) {
  const preset = Arbor.PRESETS.birch;
  if (!preset) throw new Error("Arbor silver birch preset missing");
  const tree = Arbor.generate(
    { ...preset, height: [height, height] },
    { seed: Math.floor(kit.next() * 0xffffffff), lod: 2 },
  );
  const bark = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(tree.bark.position, 3))
    .setAttribute("normal", new BufferAttribute(tree.bark.normal, 3))
    .setAttribute("uv", new BufferAttribute(tree.bark.uv, 2))
    .setIndex(new BufferAttribute(tree.bark.index, 1));
  kit.add("birch", bark, 1, 0.97, true);
}
