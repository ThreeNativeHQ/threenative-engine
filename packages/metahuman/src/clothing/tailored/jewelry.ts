import { Matrix4, Vector3 } from "three";
import type { IGarmentMaterial } from "./catalog.js";
import silver from "./silver-jewelry.json" with { type: "json" };

export interface IJewelryPath {
  readonly points: readonly (readonly number[])[];
  readonly width: number;
  readonly closed?: boolean;
  readonly lift?: number;
}

export interface IJewelryDesign {
  readonly id: string;
  readonly name: string;
  readonly side: string;
  readonly digit?: string;
  readonly fitSpan: number;
  readonly fit: {
    readonly thickness: number;
    readonly roundness: number;
    readonly height: number;
    readonly scale: number;
    readonly turn?: number;
    readonly clearance: number;
  };
  readonly finish: Pick<IGarmentMaterial, "color" | "metalness" | "roughness">;
  readonly gauge?: number;
  readonly paths?: readonly IJewelryPath[];
  readonly bands?: readonly { readonly y: number; readonly width: number }[];
}

export interface IJewelryPackage {
  readonly format: string;
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly designs: readonly IJewelryDesign[];
}

export interface IJewelryBakeOptions {
  readonly radius?: number;
  readonly depth?: number;
  readonly material?: Partial<IGarmentMaterial>;
}

const radius = 84;
const halfTurn = Math.PI * radius;
const tau = 2 * Math.PI;
const profileRows = 32;
const range = (value: number, low: number, high: number) =>
  Number.isFinite(value) && value >= low && value <= high;

function paths(design: IJewelryDesign): (IJewelryPath & { ring: boolean })[] {
  return [
    ...(design.bands ?? []).map(({ y, width }) => ({
      points: [
        [-halfTurn, y],
        [halfTurn, y],
      ],
      width,
      ring: true,
    })),
    ...(design.paths ?? []).map((path) => ({ ...path, ring: false })),
  ];
}

function validateDesign(design: IJewelryDesign) {
  const fit = design.fit;
  if (
    !design.id ||
    !design.name ||
    !["left", "right", "both"].includes(design.side) ||
    !range(design.fitSpan, 0.01, 4) ||
    !fit ||
    !range(fit.thickness, 0.01, 20) ||
    !range(fit.roundness, 0, 100) ||
    !range(fit.height, 1, 200) ||
    !range(fit.scale, 1, 300) ||
    !range(fit.turn ?? 0, -360, 360) ||
    !range(fit.clearance, 0, 20) ||
    !range(design.gauge ?? 6, 0.01, 100) ||
    !design.finish ||
    !/^#[0-9a-f]{6}$/i.test(design.finish.color) ||
    !range(design.finish.roughness, 0, 1) ||
    !range(design.finish.metalness, 0, 1)
  ) {
    throw new Error("Invalid mandrel jewelry design");
  }
  const curves = paths(design);
  if (!curves.length || curves.length > 128) throw new Error("Invalid mandrel jewelry path count");
  for (const { points, width, closed, lift } of curves) {
    if (
      !Array.isArray(points) ||
      points.length < (closed ? 3 : 2) ||
      points.length > 256 ||
      !range(width, 0.01, 100) ||
      !range(lift ?? 0, 0, 60) ||
      points.some(
        (p, i) =>
          p.length !== 2 ||
          !range(p[0] ?? Number.NaN, -halfTurn - 1e-6, halfTurn + 1e-6) ||
          !range(p[1] ?? Number.NaN, -168, 168) ||
          (i > 0 && p[0] === points[i - 1]?.[0] && p[1] === points[i - 1]?.[1]),
      ) ||
      (closed && points[0]?.[0] === points.at(-1)?.[0] && points[0]?.[1] === points.at(-1)?.[1])
    ) {
      throw new Error("Invalid mandrel jewelry path");
    }
  }
}

export function validateJewelryPackage(pack: IJewelryPackage) {
  if (
    pack.format !== "humanoit-accessories-1" ||
    pack.version !== 1 ||
    !pack.id ||
    !pack.title ||
    !Array.isArray(pack.designs) ||
    !pack.designs.length ||
    pack.designs.length > 128
  ) {
    throw new Error("Invalid humanoit-accessories-1 package");
  }
  const seen = new Set<string>();
  for (const design of pack.designs) {
    validateDesign(design);
    if (seen.has(design.id)) throw new Error("Duplicate jewelry design ID");
    seen.add(design.id);
  }
  return pack;
}

export const silverJewelry = validateJewelryPackage(silver);

export function bakeMandrelJewelry(design: IJewelryDesign, options: IJewelryBakeOptions = {}) {
  validateDesign(design);
  const bore =
    options.radius ??
    ((design.digit ? 0.008 : 0.039) * design.fit.scale) / 100 + design.fit.clearance * 0.001;
  const depth = options.depth ?? bore;
  if (!range(bore, 0.001, 0.2) || !range(depth, 0.001, 0.2))
    throw new Error("Invalid jewelry bore");
  const material = { ...design.finish, opacity: 1, ...options.material };
  if (
    !/^#[0-9a-f]{6}$/i.test(material.color) ||
    !range(material.roughness, 0, 1) ||
    !range(material.metalness, 0, 1) ||
    !range(material.opacity, 0, 1)
  )
    throw new Error("Invalid jewelry finish");

  const xyz: number[] = [];
  const indices: number[] = [];
  const exponent = 0.31 + (0.69 * design.fit.roundness) / 100;
  const bend = (v: number) => Math.sign(v) * Math.abs(v) ** exponent;
  const turn = ((design.fit.turn ?? 0) * Math.PI) / 180;
  const yScale = (design.fit.height / (2 * radius * Math.max(design.fitSpan, 0.1))) * 0.001;
  const thickness = design.fit.thickness * 0.001;
  const normal = (a: readonly number[], b: readonly number[]) => {
    const x = (a[1] ?? 0) - (b[1] ?? 0);
    const y = (b[0] ?? 0) - (a[0] ?? 0);
    const d = Math.hypot(x, y);
    return [x / d, y / d] as const;
  };
  for (const { points, width, closed, lift = 0, ring } of paths(design)) {
    const first = xyz.length / 3;
    const miter = points.map((p, i) => {
      const before = points[i - 1] ?? (closed ? points.at(-1) : undefined);
      const after = points[i + 1] ?? (closed ? points[0] : undefined);
      const n = before && normal(before, p);
      const m = after && normal(p, after);
      if (!n || !m) return n ?? m ?? [0, 0];
      const scale = 1 / Math.max(0.18, 1 + n[0] * m[0] + n[1] * m[1]);
      return [(n[0] + m[0]) * scale, (n[1] + m[1]) * scale];
    });
    const join = (a: number, b: number) => {
      for (let row = 0; row < profileRows; row++) {
        const j = (row + 1) % profileRows;
        indices.push(a + row, a + j, b + row, b + row, a + j, b + j);
      }
    };
    const segments = closed ? points.length : points.length - 1;
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % points.length;
      const a = points[i] ?? [0, 0];
      const b = points[j] ?? [0, 0];
      const steps = ring ? 128 : Math.max(2, Math.ceil(Math.abs((b[0] ?? 0) - (a[0] ?? 0)) / 6));
      const end = steps + (!closed && !ring && i === segments - 1 ? 1 : 0);
      for (let step = 0; step < end; step++) {
        const t = step / steps;
        const at = xyz.length / 3;
        for (let row = 0; row < profileRows; row++) {
          const phi = (tau * row) / profileRows;
          const offset = (width / 2) * bend(Math.cos(phi));
          const coord = (k: number) =>
            ((a[k] ?? 0) + offset * (miter[i]?.[k] ?? 0)) * (1 - t) +
            ((b[k] ?? 0) + offset * (miter[j]?.[k] ?? 0)) * t;
          const theta = coord(0) / radius + turn;
          const h = bend(Math.sin(phi));
          const shoulder = ring ? 0.32 : 0.45;
          const gauge = ring ? 1 : Math.min(1, width / (design.gauge ?? 6));
          const raised =
            thickness * ((shoulder + h * (h >= 0 ? 1 - shoulder : shoulder)) * gauge + lift / 6);
          xyz.push(
            (bore + raised) * Math.sin(theta),
            coord(1) * yScale,
            (depth + raised) * Math.cos(theta),
          );
        }
        if (at > first) join(at - profileRows, at);
      }
    }
    const last = xyz.length / 3 - profileRows;
    if (closed || ring) join(last, first);
    else
      for (let row = 1; row + 1 < profileRows; row++)
        indices.push(first, first + row + 1, first + row, last, last + row, last + row + 1);
  }
  return {
    positions: Float32Array.from(xyz),
    indices: Uint32Array.from(indices),
    design,
    material,
    slot: "metal",
    bore,
    depth,
    yScale,
  };
}

export interface IToeFrame {
  readonly base: Vector3;
  readonly tip: Vector3;
  readonly up: Vector3;
}

export function toeTracker(neutral: IToeFrame, posed: IToeFrame) {
  function frame({ base, tip, up }: IToeFrame) {
    const z = tip.clone().sub(base);
    const x = new Vector3().crossVectors(up, z);
    if (
      ![base.x, base.y, base.z, z.lengthSq(), x.lengthSq()].every(Number.isFinite) ||
      z.lengthSq() < 1e-12 ||
      x.lengthSq() < 1e-12
    )
      throw new Error("Invalid toe landmark frame");
    z.normalize();
    x.normalize();
    return new Matrix4().makeBasis(x, new Vector3().crossVectors(z, x), z).setPosition(base);
  }
  return frame(posed).multiply(frame(neutral).invert());
}

type JewelryBake = ReturnType<typeof bakeMandrelJewelry>;

export function jewelryContactAtlas(
  worn: readonly { readonly design: JewelryBake; readonly matrix: Matrix4 }[],
) {
  if (worn.length > 8) throw new Error("Jewelry contact atlas supports eight worn items");
  const width = 1024;
  const rows = 256;
  const height = rows * Math.max(1, worn.length);
  const pixels = new Uint8Array(width * height);
  const jewelryToLocal = worn.map(({ design: baked, matrix }, item) => {
    if (!matrix.elements.every(Number.isFinite) || Math.abs(matrix.determinant()) < 1e-12)
      throw new Error("Invalid jewelry projection matrix");
    const turn = ((baked.design.fit.turn ?? 0) * Math.PI) / 180;
    for (const path of paths(baked.design)) {
      const count = path.points.length - (path.closed ? 0 : 1);
      for (let i = 0; i < count; i++) {
        const a = path.points[i] ?? [0, 0];
        const b = path.points[(i + 1) % path.points.length] ?? [0, 0];
        const ax = (a[0] ?? 0) + radius * turn;
        const bx = (b[0] ?? 0) + radius * turn;
        const ay = a[1] ?? 0;
        const by = b[1] ?? 0;
        const dx = bx - ax;
        const dy = by - ay;
        const d2 = dx * dx + dy * dy;
        const extent = path.width / 2 + 13;
        const left = Math.floor(((Math.min(ax, bx) - extent) * width) / (2 * halfTurn) + width / 2);
        const right = Math.ceil(((Math.max(ax, bx) + extent) * width) / (2 * halfTurn) + width / 2);
        const first = Math.max(
          0,
          Math.floor(((radius - Math.max(ay, by) - extent) * rows) / (2 * radius)),
        );
        const last = Math.min(
          rows - 1,
          Math.ceil(((radius - Math.min(ay, by) + extent) * rows) / (2 * radius)),
        );
        for (let y = first; y <= last; y++) {
          const py = radius - ((y + 0.5) / rows) * 2 * radius;
          for (let x = left; x <= right; x++) {
            const px = ((x + 0.5) / width - 0.5) * 2 * halfTurn;
            const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / d2));
            const d = Math.max(0, Math.hypot(px - ax - t * dx, py - ay - t * dy) - path.width / 2);
            if (d > 13) continue;
            const index = (item * rows + y) * width + (((x % width) + width) % width);
            pixels[index] = Math.max(
              pixels[index] ?? 0,
              Math.round(248 * Math.exp(-((d / 5) ** 2))),
            );
          }
        }
      }
    }
    return new Matrix4()
      .makeScale(1 / baked.bore, 1 / (radius * baked.yScale), 1 / baked.depth)
      .multiply(matrix.clone().invert());
  });
  const local = new Vector3();
  return {
    width,
    height,
    pixels,
    jewelryToLocal,
    samplers: worn.length ? 1 : 0,
    sample(point: Vector3) {
      if (![point.x, point.y, point.z].every(Number.isFinite))
        throw new Error("Invalid jewelry shadow sample");
      let shade = 0;
      for (const [row, matrix] of jewelryToLocal.entries()) {
        local.copy(point).applyMatrix4(matrix);
        const radial = Math.hypot(local.x, local.z);
        if (Math.abs(local.y) >= 1 || radial > 1.32) continue;
        const u = Math.atan2(local.x, local.z) / tau + 0.5;
        const x = Math.floor(u * width) % width;
        const y = row * rows + Math.floor((0.5 - 0.5 * local.y) * rows);
        const coverage = (pixels[y * width + x] ?? 0) / 255;
        const falloff = Math.min(1, Math.max(0, (1.32 - radial) / 0.19));
        shade = Math.max(shade, coverage * falloff * falloff * (3 - 2 * falloff));
      }
      return shade;
    },
  };
}
