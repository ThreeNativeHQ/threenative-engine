import { Matrix4, type Quaternion, type Vector3 } from "three";
import type { ICoutureLayer } from "./layer-light.js";

export interface IWrapGeometry {
  start: number;
  end: number;
  w: number;
  h: number;
  cols: number;
  rows: number;
  mobility(y: number, facing: number): number;
  trim?: readonly {
    start: number;
    spans: number;
    ring: number;
    edge(t: number): [number, number];
  }[];
}
export interface IWrapPhysics {
  bend: number;
  weight: number;
  damping: number;
  warp: number;
  weft: number;
  shear: number;
  thickness: number;
  friction: number;
  selfCollision: boolean;
}
interface ILink {
  i: number;
  j: number;
  kind: 0 | 1 | 2;
  length: number;
}

import { wrapInertia } from "./wrap-inertia.js";

// All turns resting against one another have a common sliding direction.
// Around the upper torso this is down and in. In cylindrical coordinates
// (angle, y - slope*r, r), an offset along this direction only changes r.
// A shared displacement field lets even very close folds move together.
// Work in the spine frame so a lean or a tilted shoulder moves the support.
const { min, max, hypot, atan2, PI, exp, sqrt, floor } = Math;
const sectors = 64;
const rows = 48;
const size = sectors * rows;
const step = 0.014;
const low = -0.41;
const clamp = (x: number) => max(0, min(1, x));
const smooth = (x: number) => {
  const u = clamp(x);
  return u * u * (3 - 2 * u);
};
const cell = (i: number, j: number) => j * sectors + (i & (sectors - 1));
const field = () => new Float32Array(size);
const angle = (x: number, z: number) => atan2(x, z) * (sectors / (2 * PI)) + sectors / 2;

// Tension-only links. Short projected distances represent gathered fabric.
// The maximum unstrained lengths come from the flat rectangle, independent
// of the initial fold, mannequin measurements and arm pose.
function shawlLinks(uv: Float32Array, s: IWrapGeometry) {
  const links: ILink[] = [];
  const { w, h, cols, rows, start } = s;
  const vertex = (x: number, y: number) => start + y * (w + 1) * (h / rows) + x * (w / cols);
  function connect(i: number, j: number, kind: ILink["kind"]) {
    links.push({
      i,
      j,
      kind,
      length: hypot(
        (uv[i * 2] as number) - (uv[j * 2] as number),
        (uv[i * 2 + 1] as number) - (uv[j * 2 + 1] as number),
      ),
    });
  }
  for (let y = 0; y <= rows; y++)
    for (let x = 0; x <= cols; x++) {
      const i = vertex(x, y);
      if (x) connect(i, vertex(x - 1, y), 0);
      if (y) connect(i, vertex(x, y - 1), 1);
      if (x && y) {
        connect(i, vertex(x - 1, y - 1), 2);
        connect(vertex(x - 1, y), vertex(x, y - 1), 2);
      }
    }
  return links;
}

export function shawlSolve(rest: Float32Array, uv: Float32Array, s: IWrapGeometry) {
  const { mobility } = s;
  const slope = 0.88;
  const level = (y: number, r: number) => (y - slope * r - low) / step;
  const links = shawlLinks(uv, s);
  const contact = field();
  const skin = field();
  const inner = field();
  const limit = field();
  const mass = field();
  const load = field();
  const slide = field();
  const previous = field();
  const tmp = field();
  const tension = field();
  const samples = field();
  // The unblurred support (skin and the layers below), for the final clearance pass.
  const outer = field();
  const toLocal = new Matrix4();
  const toWorld = new Matrix4();
  const n = s.end;
  const gridEnd = s.start + (s.w + 1) * (s.h + 1);
  // Limit support to the reach of this sheet. Extended forearms and
  // the flared ends of underskirts can otherwise catch the wrong fold.
  const reach = new Float32Array(sectors);
  for (let i = s.start * 3; i < gridEnd * 3; i += 3) {
    const x = rest[i] as number;
    const z = rest[i + 2] as number;
    const a = Math.round(angle(x, z));
    const radius = 0.001 * hypot(x, z) + step;
    for (let u = a - 2; u <= a + 2; u++)
      reach[cell(u, 0)] = max(reach[cell(u, 0)] as number, radius);
  }
  const nodes = new Set<number>();
  for (const { i, j } of links) {
    nodes.add(i);
    nodes.add(j);
  }
  const before = new Float32Array((gridEnd - s.start) * 3);
  const invMass = new Float32Array(n);
  for (let i = s.start; i < n; i++) {
    const k = i * 3;
    invMass[i] = mobility(rest[k + 1] as number, 0);
  }

  function tauten(out: Float32Array) {
    const first = s.start * 3;
    before.set(out.subarray(first, gridEnd * 3));
    // A shared slide resists extension in its own direction. Also limit pull
    // across the yarn when the head and shoulder supports rotate apart.
    for (let pass = 0; pass < 56; pass++) {
      let changed = false;
      for (const { i, j, length } of links) {
        const a = 3 * i;
        const b = 3 * j;
        const dx = (out[b] as number) - (out[a] as number);
        const dy = (out[b + 1] as number) - (out[a + 1] as number);
        const dz = (out[b + 2] as number) - (out[a + 2] as number);
        const allowed = length * 1.035;
        const distance2 = dx * dx + dy * dy + dz * dz;
        if (distance2 <= allowed * allowed) continue;
        const mi = invMass[i] as number;
        const mj = invMass[j] as number;
        if (mi + mj < 0.001) continue;
        const gain = (1 - allowed / sqrt(distance2)) / (mi + mj);
        out[a] = (out[a] as number) + dx * gain * mi;
        out[a + 1] = (out[a + 1] as number) + dy * gain * mi;
        out[a + 2] = (out[a + 2] as number) + dz * gain * mi;
        out[b] = (out[b] as number) - dx * gain * mj;
        out[b + 1] = (out[b + 1] as number) - dy * gain * mj;
        out[b + 2] = (out[b + 2] as number) - dz * gain * mj;
        changed = true;
      }
      if (!changed) break;
    }

    const columns = s.w + 1;
    const sx = s.w / s.cols;
    const sy = s.h / s.rows;
    const vertex = (x: number, y: number) => first + 3 * (y * columns + x);
    const correction = (i: number) => (out[i] as number) - (before[i - first] as number);
    function follow(i: number, x: number, y: number) {
      const u = min(s.w - sx, floor(x / sx) * sx);
      const v = min(s.h - sy, floor(y / sy) * sy);
      const fx = (x - u) / sx;
      const fy = (y - v) / sy;
      for (let c = 0; c < 3; c++) {
        const a = correction(vertex(u, v) + c) * (1 - fx) + correction(vertex(u + sx, v) + c) * fx;
        const b =
          correction(vertex(u, v + sy) + c) * (1 - fx) +
          correction(vertex(u + sx, v + sy) + c) * fx;
        out[i + c] = (out[i + c] as number) + a * (1 - fy) + b * fy;
      }
    }
    for (let y = 0; y <= s.h; y++) {
      for (let x = 0; x <= s.w; x++) {
        if (x % sx || y % sy) follow(vertex(x, y), x, y);
      }
    }
    for (const binding of s.trim ?? []) {
      for (let row = 0; row <= binding.spans; row++) {
        const [x, y] = binding.edge(row / binding.spans);
        for (let side = 0; side < binding.ring; side++) {
          follow(3 * (binding.start + row * binding.ring + side), x, y);
        }
      }
    }
  }
  const local = new Float32Array(n * 3);
  const axis = new Float32Array(n * 3);
  const index = new Int32Array(n);
  const du = new Float32Array(n);
  const dv = new Float32Array(n);
  const delta = new Float32Array(n);
  const clearance = new Float32Array(n);
  const gravity = new Float32Array(sectors);
  let ready = false;

  function sample(grid: Float32Array, i: number) {
    const k = index[i] as number;
    const next = k % sectors === sectors - 1 ? k - sectors + 1 : k + 1;
    return (
      ((grid[k] as number) * (1 - (du[i] as number)) + (grid[next] as number) * (du[i] as number)) *
        (1 - (dv[i] as number)) +
      ((grid[k + sectors] as number) * (1 - (du[i] as number)) +
        (grid[next + sectors] as number) * (du[i] as number)) *
        (dv[i] as number)
    );
  }
  function blur(grid: Float32Array, times: number, rate = 0.15) {
    for (let pass = 0; pass < times; pass++) {
      for (let j = 0; j < rows; j++)
        for (let i = 0; i < sectors; i++) {
          const k = cell(i, j);
          tmp[k] =
            (1 - 4 * rate) * (grid[k] as number) +
            rate *
              ((grid[cell(i - 1, j)] as number) +
                (grid[cell(i + 1, j)] as number) +
                (grid[max(0, j - 1) * sectors + i] as number) +
                (grid[min(rows - 1, j + 1) * sectors + i] as number));
        }
      grid.set(tmp);
    }
  }
  const inertiaField = wrapInertia(rest, s);
  // Support is a maximum, so the contribution of a stationary surface
  // can be reused even when the other surfaces move. A posed rig and
  // each clothing layer can mutate their position buffers in place.
  const footprints: { depth: Float32Array; points?: Float32Array; extra?: number }[] = [];
  const previousPose = new Matrix4();
  let previousScale: number | undefined;
  function solve(
    out: Float32Array,
    physical: IWrapPhysics,
    dt: number,
    body: Float32Array,
    scale: number,
    spine: Vector3,
    rotation: Quaternion,
    layers: readonly ICoutureLayer[],
  ) {
    const reset = !ready || !(dt > 0 && dt <= 0.15);
    toWorld.makeRotationFromQuaternion(rotation).setPosition(spine);
    const e = toLocal.copy(toWorld).invert().elements;
    const rot = toWorld.elements;
    // Sample the outside of the actual posed skin on oblique rays. A
    // small tangent footprint spans gaps between neighbouring skin samples.
    const changed = scale !== previousScale || !previousPose.equals(toWorld);
    previousScale = scale;
    previousPose.copy(toWorld);
    let slot = 0;
    function support(
      p: Float32Array,
      start: number,
      end: number,
      extra = 0,
      ceiling = low + step * rows,
    ) {
      let map: Float32Array = skin;
      if (start === 0 && end === p.length) {
        const saved = footprints[slot] ?? { depth: field() };
        footprints[slot] = saved;
        slot++;
        let matched = !changed && saved.extra === extra && saved.points?.length === end;
        if (matched) {
          const points = saved.points as Float32Array<ArrayBufferLike>;
          for (let i = 0; i < end; i++)
            if ((points[i] as number) !== (p[i] as number)) {
              matched = false;
              break;
            }
        }
        map = saved.depth;
        if (matched) {
          for (let i = 0; i < size; i++) skin[i] = max(skin[i] as number, map[i] as number);
          return;
        }
        if (saved.points?.length === end) saved.points.set(p);
        else saved.points = p.slice();
        saved.extra = extra;
        map.fill(0);
      }
      for (let k = start; k < end; k += 3) {
        const X = p[k] as number;
        const Y = p[k + 1] as number;
        const Z = p[k + 2] as number;
        const y =
          ((e[1] as number) * X + (e[5] as number) * Y + (e[9] as number) * Z + (e[13] as number)) /
          scale;
        if (y < low || y > ceiling) continue;
        const x =
          ((e[0] as number) * X + (e[4] as number) * Y + (e[8] as number) * Z + (e[12] as number)) /
          scale;
        const z =
          ((e[2] as number) * X +
            (e[6] as number) * Y +
            (e[10] as number) * Z +
            (e[14] as number)) /
          scale;
        const r = sqrt(x * x + z * z);
        if (r < 0.01) continue;
        const a = angle(x, z);
        const v = level(y, r);
        if (r > (reach[cell(Math.round(a), 0)] as number)) continue;
        for (let j = max(0, Math.round(v) - 3); j <= min(rows - 1, Math.round(v) + 3); j++) {
          const dr = r + extra - 0.0035 * (v - j) ** 2;
          for (let i = Math.round(a) - 3; i <= Math.round(a) + 3; i++) {
            const q = cell(i, j);
            map[q] = max(map[q] as number, dr - 0.004 * (a - i) ** 2);
          }
        }
      }
      if (map !== skin)
        for (let i = 0; i < size; i++) skin[i] = max(skin[i] as number, map[i] as number);
    }
    skin.fill(0);
    // A tucked end rests on the outside of the garments worn below it.
    // Include the same support layers as the free-hanging panels before
    // smoothing the body surface, so a narrow fold can still make contact.
    for (const layer of layers) {
      support(layer.positions, 0, layer.positions.length, (0.009 + (layer.thickness ?? 0)) / scale);
    }
    contact.set(skin);
    // The clearance floor stops below the jaw: a cone ray from the neck re-enters the head there,
    // so a head point is no skin under the sheet it would lift.
    support(body, 0, body.length, 0, jaw);
    // Dilate 3 x 3, so the bilinear floor of any point is at least each corner of its cell, then
    // blur twice, so the floor has no ridge a lifted row can kink over.
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < sectors; i++) {
        let top = 0;
        for (let b = max(0, j - 1); b <= min(rows - 1, j + 1); b++)
          for (let a = i - 1; a <= i + 1; a++) top = max(top, skin[cell(a, b)] as number);
        outer[cell(i, j)] = top;
      }
    skin.set(outer);
    blur(skin, 2);
    outer.set(skin);
    skin.set(contact);
    support(body, 0, body.length);
    footprints.length = slot;
    blur(skin, 9);
    inner.fill(Number.POSITIVE_INFINITY);
    mass.fill(0);
    load.fill(0);
    for (let i = s.start, k = i * 3; i < n; i++, k += 3) {
      const X = out[k] as number;
      const Y = out[k + 1] as number;
      const Z = out[k + 2] as number;
      const x =
        (e[0] as number) * X + (e[4] as number) * Y + (e[8] as number) * Z + (e[12] as number);
      const y =
        (e[1] as number) * X + (e[5] as number) * Y + (e[9] as number) * Z + (e[13] as number);
      const z =
        (e[2] as number) * X + (e[6] as number) * Y + (e[10] as number) * Z + (e[14] as number);
      const radius = max(0.0001, sqrt(x * x + z * z));
      const r = radius / scale;
      const a = angle(x, z);
      const v = min(rows - 1.001, max(0, level(y / scale, r)));
      const u = floor(a);
      const j = floor(v);
      const q = cell(Math.round(a), Math.round(v));
      index[i] = cell(u, j);
      du[i] = a - u;
      dv[i] = v - j;
      const free = mobility(rest[k + 1] as number, z / radius);
      local[k] = x;
      local[k + 1] = y;
      local[k + 2] = z;
      axis[k] = (free * x) / radius;
      axis[k + 1] = free * slope;
      axis[k + 2] = (free * z) / radius;
      clearance[i] = radius - scale * sample(skin, i);
      if (i >= gridEnd || free < 0.002) continue;
      inner[q] = min(inner[q] as number, r);
      load[q] = (load[q] as number) + free;
      (mass[q] as number)++;
    }
    const { bend, weight, damping, warp, weft, shear, thickness, friction, selfCollision } =
      physical;
    const gap = 0.012 + thickness * 0.001 * (selfCollision ? 2 : 1);
    // Resolve world gravity along each slide direction in the posed frame.
    for (let i = 0; i < sectors; i++) {
      const a = 2 * PI * (i / sectors - 0.5);
      gravity[i] =
        (9.81 *
          ((rot[1] as number) * Math.sin(a) +
            (rot[5] as number) * slope +
            (rot[9] as number) * Math.cos(a))) /
        (1 + slope * slope);
    }
    // Stop the inside turn at the body. Shared motion preserves the
    // wrap order. Self contact reserves additional space between layers.
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < sectors; i++) {
        const k = cell(i, j);
        let r = inner[k] as number;
        let f = (mass[k] as number) ? (load[k] as number) / (mass[k] as number) : 0;
        if (!(mass[k] as number)) {
          for (let b = max(0, j - 3); b <= min(rows - 1, j + 3); b++)
            for (let a = i - 3; a <= i + 3; a++) {
              const l = cell(a, b);
              const d = (inner[l] as number) + 0.004 * ((i - a) ** 2 + (j - b) ** 2);
              if (d < r) {
                r = d;
                f = (load[l] as number) / (mass[l] as number);
              }
            }
        }
        limit[k] = f
          ? max(-0.06, min(0.13, (r - (skin[k] as number) - gap) / max(0.56, f))) * scale
          : 0;
      }
    blur(limit, 8);
    // Smoothing can miss a narrow contact at a layered hem.
    // Propagate the unilateral contact limit into neighbouring cells before
    // displacing the sheet, so both turns stay outside the obstruction.
    for (let k = 0; k < size; k++)
      if ((mass[k] as number) && (contact[k] as number)) {
        const f = (load[k] as number) / (mass[k] as number);
        const hard = (((inner[k] as number) - (contact[k] as number) - gap) / max(0.56, f)) * scale;
        limit[k] = min(limit[k] as number, max(-0.08 * scale, hard));
      }
    blur(limit, 2);
    // Take up slack between turns without collapsing the distance between
    // adjacent folds. Feed this contraction back into the tension pass.
    const gather = 0.7 - 0.003 * bend;
    // Gathering is bounded by the tension in the warp. Where there
    // is air underneath a taut length of cloth it bridges the hollow
    // rather than collapsing all the way onto the nearest body point.
    const slackLimit = scale * (0.04 + 0.085 * (1 - warp * 0.01));
    function displacement(i: number) {
      const dr = sample(slide, i);
      const free = (axis[3 * i + 1] as number) / slope;
      const slack = (clearance[i] as number) - gap * scale - free * dr;
      const travel = dr + (selfCollision ? gather : 1) * max(0, slack);
      return travel > 0 ? slackLimit * Math.tanh(travel / slackLimit) : travel;
    }
    if (reset) {
      slide.fill(0);
      previous.fill(0);
    }
    const steps = reset ? 24 : Math.ceil(dt * 60);
    const h = reset ? 1 / 60 : dt / steps;
    const drag = exp(-h * (4 + 0.28 * damping));
    const stiff = [warp, weft, shear].map((a) => 0.14 + 0.006 * a);
    const inertia = 92 / weight;
    for (let step = 0; step < steps; step++) {
      for (const i of nodes) delta[i] = displacement(i);
      tension.fill(0);
      samples.fill(0);
      for (const { i, j, length, kind } of links) {
        const a = 3 * i;
        const b = 3 * j;
        const dx =
          (local[a] as number) -
          (local[b] as number) -
          (delta[i] as number) * (axis[a] as number) +
          (delta[j] as number) * (axis[b] as number);
        const dy =
          (local[a + 1] as number) -
          (local[b + 1] as number) -
          (delta[i] as number) * (axis[a + 1] as number) +
          (delta[j] as number) * (axis[b + 1] as number);
        const dz =
          (local[a + 2] as number) -
          (local[b + 2] as number) -
          (delta[i] as number) * (axis[a + 2] as number) +
          (delta[j] as number) * (axis[b + 2] as number);
        const d = sqrt(dx * dx + dy * dy + dz * dz);
        if (d <= length) continue;
        const force = ((stiff[kind] as number) * (1 - length / d)) / (1 + slope * slope);
        tension[index[i] as number] =
          (tension[index[i] as number] as number) +
          force *
            (dx * (axis[a] as number as number) +
              dy * (axis[a + 1] as number as number) +
              dz * (axis[a + 2] as number as number));
        tension[index[j] as number] =
          (tension[index[j] as number] as number) -
          force *
            (dx * (axis[b] as number as number) +
              dy * (axis[b + 1] as number as number) +
              dz * (axis[b + 2] as number as number));
        (samples[index[i] as number] as number)++;
        (samples[index[j] as number] as number)++;
      }
      for (let k = 0; k < size; k++) {
        const near = smooth(1 - ((limit[k] as number) - (slide[k] as number)) / 0.012);
        const speed =
          ((slide[k] as number) - (previous[k] as number)) * drag * exp(-near * friction * h);
        const pull = (tension[k] as number) / max(1, samples[k] as number);
        previous[k] = slide[k] as number;
        const acceleration =
          (gravity[k % sectors] as number) + min(12, max(-4, pull * 520 * inertia));
        slide[k] = max(
          -(reach[k % sectors] as number) * scale,
          min(limit[k] as number, (slide[k] as number) + speed + h * h * acceleration),
        );
      }
      // Curvature resistance across the footprint of the woven sheet.
      blur(slide, 1, 0.07 + 0.0013 * bend);
    }
    if (reset) previous.set(slide);
    ready = true;
    for (let i = s.start, k = 3 * i; i < n; i++, k += 3) {
      const slip = displacement(i);
      const x = (axis[k] as number) * slip;
      const y = (axis[k + 1] as number) * slip;
      const z = (axis[k + 2] as number) * slip;
      out[k] =
        (out[k] as number) -
        ((rot[0] as number as number) * x +
          (rot[4] as number as number) * y +
          (rot[8] as number as number) * z);
      out[k + 1] =
        (out[k + 1] as number) -
        ((rot[1] as number as number) * x +
          (rot[5] as number as number) * y +
          (rot[9] as number as number) * z);
      out[k + 2] =
        (out[k + 2] as number) -
        ((rot[2] as number as number) * x +
          (rot[6] as number as number) * y +
          (rot[10] as number as number) * z);
    }
    inertiaField.step(out, physical, dt, scale);
    keepClear(out, scale, toLocal.elements, rot);
    tauten(out);
  }

  // The slide limit reads a blurred support, which rounds off a narrow shoulder or neck, and the
  // inertia pass moves points after it. This pass lifts each free sheet point and piping cord point
  // that ends inside the unblurred support of its cell along its own slide axis (which changes only
  // r, so the cell holds), before the tension pass. The lift is a smooth, strictly increasing remap
  // of r, so stacked turns keep their order instead of collapsing onto one shell. The floor stops
  // below the jaw, where a cone ray
  // from the neck re-enters the head and the support is not the skin under the sheet.
  const lift = 0.003;
  // Spine-frame height of the jaw line on the neutral rig, 1.44 m against the spine's 1.281 m.
  const jaw = 0.155;
  // A wide knee: a short one bends the lifted rows sharply against their unlifted neighbours,
  // and a free end then folds over itself.
  const soft = 0.03;
  const rise = new Float32Array(n);
  const radial = new Float32Array(2 * n);
  function keepClear(out: Float32Array, scale: number, e: ArrayLike<number>, w: ArrayLike<number>) {
    rise.fill(0);
    for (let i = s.start, k = 3 * i; i < n; i++, k += 3) {
      const weight = clamp((invMass[i] as number) / 0.25);
      const X = out[k] as number;
      const Y = out[k + 1] as number;
      const Z = out[k + 2] as number;
      const x =
        (e[0] as number) * X + (e[4] as number) * Y + (e[8] as number) * Z + (e[12] as number);
      const y =
        (e[1] as number) * X + (e[5] as number) * Y + (e[9] as number) * Z + (e[13] as number);
      const z =
        (e[2] as number) * X + (e[6] as number) * Y + (e[10] as number) * Z + (e[14] as number);
      const radius = sqrt(x * x + z * z);
      if (radius < 0.0001) continue;
      radial[2 * i] = x / radius;
      radial[2 * i + 1] = z / radius;
      if (weight <= 0) continue;
      const v = level(y / scale, radius / scale);
      if (v < 0 || v > rows - 1) continue;
      const a = angle(x, z);
      const u = floor(a);
      const j = min(rows - 2, floor(v));
      const fu = a - u;
      const fv = v - j;
      // Bilinear over the dilated field: continuous, so neighbouring points lift alike.
      const support =
        ((outer[cell(u, j)] as number) * (1 - fu) + (outer[cell(u + 1, j)] as number) * fu) *
          (1 - fv) +
        ((outer[cell(u, j + 1)] as number) * (1 - fu) +
          (outer[cell(u + 1, j + 1)] as number) * fu) *
          fv;
      if (!(support > 0)) continue;
      const bottom = (support + lift) * scale;
      const knee = bottom + soft * scale;
      if (radius >= knee) continue;
      rise[i] = (bottom + soft * scale * exp((radius - knee) / (soft * scale)) - radius) * weight;
    }
    for (let i = s.start, k = 3 * i; i < n; i++, k += 3) {
      const d = rise[i] as number;
      if (!(d > 0)) continue;
      const lx = d * (radial[2 * i] as number);
      const ly = d * slope;
      const lz = d * (radial[2 * i + 1] as number);
      out[k] =
        (out[k] as number) + (w[0] as number) * lx + (w[4] as number) * ly + (w[8] as number) * lz;
      out[k + 1] =
        (out[k + 1] as number) +
        (w[1] as number) * lx +
        (w[5] as number) * ly +
        (w[9] as number) * lz;
      out[k + 2] =
        (out[k + 2] as number) +
        (w[2] as number) * lx +
        (w[6] as number) * ly +
        (w[10] as number) * lz;
    }
  }
  return { solve, links };
}
