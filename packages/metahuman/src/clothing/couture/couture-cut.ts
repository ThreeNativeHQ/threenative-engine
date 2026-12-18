import { Vector3 } from "three";
import { normals, smooth } from "../../dna/mesh.js";
import { sections } from "../patterns/fit.js";
import type {
  CoutureSlot,
  ICoutureBody,
  ICoutureGroup,
  ICoutureMaterial,
  ICoutureMesh,
} from "./couture.js";
import { surfaceClearance } from "./surface-clearance.js";

export type GuidePoint = [number, number, number];
type Guide = (u: number, v: number) => GuidePoint;
type Finish = Readonly<Partial<Record<CoutureSlot, ICoutureMaterial>>>;

export function cutBuilder() {
  const positions: number[] = [];
  const uv: number[] = [];
  const faces = new Map<CoutureSlot, number[]>();
  function point(p: GuidePoint, u: number, v: number) {
    const i = positions.length / 3;
    positions.push(...p);
    uv.push(u, v);
    return i;
  }
  function triangle(slot: CoutureSlot, a: number, b: number, c: number) {
    let list = faces.get(slot);
    if (!list) {
      list = [];
      faces.set(slot, list);
    }
    list.push(a, b, c);
  }
  function panel(
    w: number,
    h: number,
    guide: Guide,
    material: CoutureSlot | ((u: number, v: number) => CoutureSlot),
    grain?: { u: Float64Array; v: Float64Array },
    reverse = false,
  ) {
    const start = positions.length / 3;
    for (let j = 0; j <= h; j++) {
      for (let i = 0; i <= w; i++) {
        const u = i / w;
        const v = j / h;
        const k = point(guide(u, v), grain?.u[i] ?? u, grain?.v[j] ?? v);
        if (i && j) {
          const slot =
            typeof material === "string" ? material : material((i - 0.5) / w, (j - 0.5) / h);
          const a = k - w - 2;
          const b = k - 1;
          const c = k - w - 1;
          if (reverse) {
            triangle(slot, a, k, b);
            triangle(slot, a, c, k);
          } else {
            triangle(slot, a, b, k);
            triangle(slot, a, k, c);
          }
        }
      }
    }
    return start;
  }
  function cord(guide: (t: number) => GuidePoint, radius: number, spans: number) {
    const path = Array.from({ length: spans + 1 }, (_, i) => new Vector3(...guide(i / spans)));
    const normal = new Vector3(0, 1, 0);
    panel(
      6,
      spans,
      (u, v) => {
        const i = Math.round(v * spans);
        const tangent = (path[Math.min(i + 1, spans)] as Vector3)
          .clone()
          .sub(path[Math.max(0, i - 1)] as Vector3)
          .normalize();
        if (u === 0) {
          if (Math.abs(normal.dot(tangent)) > 0.99) normal.set(0, 0, 1);
          normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
        }
        const binormal = tangent.cross(normal);
        const angle = u * 2 * Math.PI;
        return (path[i] as Vector3)
          .clone()
          .addScaledVector(normal, Math.cos(angle) * radius)
          .addScaledVector(binormal, Math.sin(angle) * radius)
          .toArray();
      },
      "gold",
      undefined,
      true,
    );
  }
  function medallion([x, y, z]: GuidePoint, radius: number) {
    const tau = 2 * Math.PI;
    const bezel = radius * 0.1;
    const tip = radius * 0.05;
    panel(
      24,
      10,
      (u, v) => {
        const r = radius * Math.sin(Math.PI * v);
        return [
          x + r * Math.cos(u * tau),
          y + radius * 0.9 * Math.cos(Math.PI * v),
          z + r * 0.57 * Math.sin(u * tau),
        ];
      },
      "sunstone",
      undefined,
      true,
    );
    cord(
      (t) => [x + radius * Math.cos(t * tau), y + radius * 0.9 * Math.sin(t * tau), z + bezel],
      radius * 0.067,
      40,
    );
    for (let i = 0; i < 24; i++) {
      const angle = (i * tau) / 24;
      const ray = (r: number, a: number, depth: number) =>
        point(
          [x + radius * r * Math.cos(a), y + radius * r * 0.9 * Math.sin(a), z + depth],
          r,
          a / tau,
        );
      triangle(
        "gold",
        ray(1, angle - 0.07, bezel),
        ray(i % 2 ? 1.47 : 1.86, angle, tip),
        ray(1, angle + 0.07, bezel),
      );
    }
  }
  function mesh(materials: Finish): ICoutureMesh {
    const indices: number[] = [];
    const groups: ICoutureGroup[] = [];
    for (const [slot, face] of faces) {
      groups.push({ slot, start: indices.length, count: face.length });
      for (const i of face) indices.push(i);
    }
    return {
      positions: Float32Array.from(positions),
      uv: Float32Array.from(uv),
      indices: Uint32Array.from(indices),
      normals: new Float32Array(positions.length),
      groups,
      materials,
    };
  }
  return { point, triangle, panel, cord, medallion, mesh, count: () => positions.length / 3 };
}

export function cutSuntunic(
  body: ICoutureBody,
  scale: number,
  bodiceHeight: number,
  shortsLength: number,
  peplumDrop: number,
  cascadeDrop: number,
  flare: number,
  pipingRadius: number,
  medallionRadius: number,
  materials: Finish,
) {
  const cut = cutBuilder();
  const tau = 2 * Math.PI;
  const waist = body.spine.y - 0.165 * scale;
  const top = waist + bodiceHeight;
  const bottom = waist - shortsLength;
  const normal = normals(body.positions, body.indices);
  const point = new Vector3();
  // Fit the bodice and shorts to the actual neutral skin, cutting at the hems and arm openings.
  const signed = new Float32Array(body.positions.length / 3);
  for (let i = 0; i < signed.length; i++) {
    point.fromArray(body.positions, i * 3);
    const x = Math.abs(point.x - body.spine.x);
    const arm =
      -0.63 * (x - 0.4 * scale) +
      0.79 * (point.y - waist + 0.1 * scale) -
      0.55 * (point.z - body.spine.z - 0.118 * scale);
    signed[i] = Math.min(
      point.y - bottom,
      top - point.y,
      x < 0.185 * scale ? Number.POSITIVE_INFINITY : arm,
    );
  }
  const cache = new Map<string, number>();
  function sample(a: number, b = a) {
    const i = Math.min(a, b);
    const j = Math.max(a, b);
    const key = `${i}/${j}`;
    const found = cache.get(key);
    if (found !== undefined) return found;
    const t = i === j ? 0 : (signed[i] as number) / ((signed[i] as number) - (signed[j] as number));
    point.fromArray(body.positions, i * 3).lerp(new Vector3().fromArray(body.positions, j * 3), t);
    const h = (point.y - waist) / scale;
    const x = (point.x - body.spine.x) / scale;
    const bias = x / (1 + 2.74 * Math.max(0, h - 0.1)) + 0.0022 * Math.sin(69 * x + 28 * h);
    const gather =
      0.72 * Math.sin(283 * bias + 0.53 * Math.cos(91 * bias)) +
      0.41 * Math.cos(148 * bias + 1.2) +
      0.16 * Math.sin(398 * bias);
    const weight =
      smooth(0.06, 0.13, h) *
      (1 - smooth(0.23, 0.31, h)) *
      smooth(-0.01, 0.055, point.z - body.spine.z);
    const n = new Vector3()
      .fromArray(normal, i * 3)
      .lerp(new Vector3().fromArray(normal, j * 3), t)
      .normalize();
    point.addScaledVector(n, scale * (0.0035 + weight * (0.00492 + 0.00435 * gather)));
    const k = cut.point(point.toArray(), point.x + 0.35 * point.z, point.y);
    cache.set(key, k);
    return k;
  }
  for (let i = 0; i < body.indices.length; i += 3) {
    const polygon: number[] = [];
    let y = 0;
    for (let k = 0; k < 3; k++) {
      const a = body.indices[i + k] as number;
      const b = body.indices[i + ((k + 1) % 3)] as number;
      y += (body.positions[a * 3 + 1] as number) / 3;
      if ((signed[a] as number) >= 0) polygon.push(sample(a));
      if ((signed[a] as number) >= 0 !== (signed[b] as number) >= 0) polygon.push(sample(a, b));
    }
    const slot = y < waist - 0.046 * scale ? "shorts" : "bodice";
    for (let k = 2; k < polygon.length; k++)
      cut.triangle(slot, polygon[0] as number, polygon[k - 1] as number, polygon[k] as number);
  }

  const profile = sections(
    { anchor: body.positions },
    { positions: body.positions },
    waist,
    0.004 * scale,
  );
  const course = (a: number, y: number, extra = 0): GuidePoint => {
    const s = profile.at(y, Math.asin(Math.sin(a)) / Math.PI + 0.5, Math.cos(a) < 0 ? 1 : 0);
    return [s.x + extra * Math.sin(a), y, s.z + extra * Math.cos(a)];
  };
  if (!body.indices.length) {
    cut.panel(
      64,
      24,
      (u, v) => {
        const a = u * tau;
        const y = top + (bottom - top) * v;
        return course(
          a,
          y,
          scale * (0.004 + 0.004 * Math.sin(48 * a) * Math.sin(Math.PI * v) ** 2),
        );
      },
      (_, v) => (top + (bottom - top) * v < waist - 0.046 * scale ? "shorts" : "bodice"),
    );
  }
  const startPleats = cut.count();
  const hem = (u: number, v: number, inset = 0): GuidePoint => {
    const n = u * 8;
    const fold = n % 1;
    const returned = Math.sin(Math.PI * Math.max(0, (fold - 0.8) / 0.2));
    const a = u * tau + 0.081 * v + 0.108 * Math.sin(2 * u * tau) * v ** 1.26;
    const x = Math.sin(a);
    const z = Math.cos(a);
    const rise = 0.002 + 0.0035 * Math.cos(2 * a) - 0.0055 * z;
    const drop = 1 + (0.01 * z - 0.07 * x * x + 0.009 * Math.cos(8 * a + 0.3)) / 0.257;
    const y = waist + scale * rise * (1 - v) ** 3 - peplumDrop * v * drop;
    const p = course(a, y, scale * 0.006);
    const open = smooth(0, 0.29, v);
    const pleat = 0.002 + v * (0.013 - 0.023 * returned);
    const r = scale * (inset + v * flare + pleat);
    p[0] += open * r * x;
    p[2] += open * (r + 0.016 * scale * v * Math.max(0, -z)) * z;
    return p;
  };
  const cascade: Guide = (u, v) => {
    const a = 0.5 + (u - 0.5) * (0.38 + 0.19 * smooth(0.14, 0.69, u));
    const root = hem(a, 0.94, -0.02);
    const bias = smooth(0.31, 0.85, u);
    const roll =
      Math.PI * ((4.27 - 0.65 * bias) * v + 0.12 + 0.17 * bias) + 0.9 * Math.cos(a * tau);
    const ripple = Math.sin(16 * a * tau - 2.5 * v) + 0.31 * Math.sin(25 * a * tau + 4 * v);
    const open = smooth(0, 0.54, v);
    root[0] += scale * open * (0.04 * Math.sin(a * tau) - 0.1 * bias * v);
    root[1] -= cascadeDrop * v * (1 - 0.2 * bias) - 0.012 * scale * open * Math.sin(roll);
    root[2] -= scale * open * (0.025 + 0.022 * Math.cos(roll) + 0.009 * ripple);
    return root;
  };
  cut.panel(72, 50, cascade, "cascade");
  cut.panel(160, 32, hem, (u) => ((u * 8) % 1 >= 0.8 ? "pleat" : "peplum"));
  cut.panel(
    64,
    8,
    (u, v) => course(u * tau, waist + 0.054 * scale * (1 - v), 0.009 * scale),
    "belt",
  );
  cut.cord((t) => hem(t, 1, 0.003), pipingRadius, 160);
  for (const edge of [0, 1]) cut.cord((v) => cascade(edge, v), pipingRadius, 50);
  cut.cord((u) => cascade(u, 1), pipingRadius, 72);
  const sun = hem(0, 0.695, 0.016);
  cut.medallion(sun, medallionRadius);
  const mesh = cut.mesh(materials);
  if (body.indices.length) {
    const project = surfaceClearance(body, 0.0035 * scale);
    for (let i = startPleats; i < mesh.positions.length / 3; i++) project(mesh.positions, i);
  }
  normals(mesh.positions, mesh.indices, mesh.normals);
  return mesh;
}

export function trainGuide(unit: number, flare: number): Guide {
  const { PI, sin, cos, abs } = Math;
  const tau = 2 * PI;
  const ramp = (x: number) => smooth(0, 1, x);
  return (u, v) => {
    const side = 2 * u - 1;
    const a = abs(side);
    const edge = ramp((a - 0.64) / 0.36);
    const release = 1 - Math.exp(-12 * v);
    const s = side * (1.24 - 0.24 * side * side);
    const fold =
      sin(11 * PI * u + sin(7 * u) * v * 2 + 0.4) +
      0.44 * sin(17 * PI * u - v * 1.9) +
      0.19 * sin(24 * PI * u + 0.8 * v);
    // Denser curls where the binding is gathered under the shoulder,
    // opening into longer waves toward the free point.
    const left = (1 - s) * 0.5;
    const phase =
      tau *
        ((5.03 + 0.22 * left - (1.27 + 0.12 * left) * v) * v -
          0.05 -
          0.031 * left -
          0.55 * (1 - left)) +
      (0.58 - 0.11 * left) * sin(12 * v + side);
    const scallop = phase + (0.81 + 0.57 * left) * (1 - edge);
    const curl = release * edge * (0.42 + 0.58 * ramp((v - 0.03) / 0.2));
    const swing = ramp((v - 0.047) / 0.39);
    const open = ramp((v - 0.06) / 0.21);
    const billow = Math.exp(-(((v - 0.39) / 0.18) ** 2));
    const width = 176 + 62 * release + open * 38 + swing * 64 - ramp((v - 0.47) / 0.53) * 69;
    const breadth = 176 + (width - 176) * flare;
    const sweep = swing * (74 + 19 * billow) + ramp((v - 0.63) / 0.3) * 69;
    const flounce = 21 + left * 12 + (24 + 18 * left + 9 * sin(9 * v)) * cos(scallop);
    const early = Math.exp(-(((v - 0.079) / 0.068) ** 2)) * left ** 2.5;
    const pinch = (1 - left) * Math.exp(-(((v - 0.15) / 0.107) ** 2));
    const x =
      breadth * s +
      curl * flounce * side -
      sweep +
      27 * left * Math.exp(-(((v - 0.204) / 0.069) ** 2)) -
      early * (27 + 112 * release) -
      pinch * 50 -
      edge * left * (41 * billow - 52 * ramp((v - 0.79) / 0.19)) +
      (0.7 + 4 * v) * s * fold * (1 - edge);
    const fall = (837 - 123 * s + 20 * edge + 22 * sin(u * 9 + 2)) * unit;
    const y =
      1343 +
      14 * edge +
      early * 33 +
      edge * (1 - v) * (11 + 10 * left) -
      fall * v +
      curl * 6 * sin(scallop) -
      v * 8 * fold;
    const z =
      -98 -
      33 * release -
      92 * swing +
      18 * a * a +
      (3 + 13 * release + 12 * open + 14 * v) * fold * (1 - 0.83 * edge) +
      curl * (42 + 21 * left + (36 + 7 * left) * sin(scallop)) +
      4 * edge * (1 - open) * (1 - left) -
      edge * pinch * 46 -
      early * 21 * edge;
    return [x, y, z];
  };
}
