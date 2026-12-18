import { type Bounds, balanceStep, clamp, dot } from "../balance/solver.js";
import { headIndex } from "../indexed.js";
import { folded } from "../tissue/folds.js";
import {
  type LipCurve,
  type LipLines,
  type LipPoint,
  cornerFrame,
  curveAt,
  lipCurves,
  ordered,
  validateLines,
} from "./curves.js";
import { type ILipCrop, validateCrop } from "./detect.js";

export type LipFitPose = "rest" | "blink" | "smile" | "jaw";
const poses: readonly LipFitPose[] = ["rest", "blink", "smile", "jaw"];
const stations = 24;
const fractions = Array.from({ length: stations + 1 }, (_, i) => i / stations);
const interior = fractions.slice(1, -1);

export interface ILipFitOptions {
  readonly trace: LipLines;
  /** Canonical vertex paths, from image left to right, sharing both corner vertices. */
  readonly curves: Readonly<Record<LipCurve, readonly number[]>>;
  readonly triangles: Uint32Array;
  readonly pins?: readonly number[];
  /** In [-100, 100] slider units. Name matching anatomy sliders to enable surface priors. */
  readonly controls: readonly { key?: string; min: number; max: number; value: number }[];
  /** Evaluate the same topology in metres, +Y up, +Z forward. Jaw guard uses 0.65 opening. */
  readonly evaluate: (controls: Float64Array, pose: LipFitPose) => Float32Array;
  /** Evaluate the photo pose when it differs from the fixed motion-guard poses. */
  readonly evaluatePhotoPose?: (controls: Float64Array) => Float32Array;
  readonly image?: ILipCrop;
}

function reliefHints(image: ILipCrop | undefined, trace: LipLines, width: number) {
  if (image) validateCrop(image);
  const yAt = (x: number, y: number) => {
    if (!image) return Number.NaN;
    const col = Math.round(x);
    const row = Math.round(y);
    if (col < 0 || row < 0 || col >= image.width || row >= image.height) return Number.NaN;
    const i = 4 * (row * image.width + col);
    if (headIndex(image.data, i + 3) < 248) return Number.NaN;
    return (
      0.26 * headIndex(image.data, i) +
      0.66 * headIndex(image.data, i + 1) +
      0.08 * headIndex(image.data, i + 2)
    );
  };
  const left = headIndex(trace.upper, 0)[0];
  const span = headIndex(trace.upper, trace.upper.length - 1)[0] - left;
  let thickness = 0;
  let shelf = 0;
  let seen = 0;
  for (let i = 7; i <= 17; i++) {
    const x = left + (span * i) / stations;
    const y = curveAt(trace.lower, x);
    const h = y - curveAt(trace.innerLower, x);
    thickness += h / width;
    if (h < 6) continue;
    const shadow = yAt(x, y + 0.17 * h);
    const contrast = Math.min(yAt(x, y - 0.32 * h), yAt(x, y + 0.62 * h)) - shadow;
    if (!Number.isFinite(contrast)) continue;
    shelf += clamp((contrast - 8) / 42, 0, 1);
    seen++;
  }
  const full = clamp((thickness / 11 - 0.16) / 0.13, 0, 1);
  shelf = seen >= 3 ? shelf / seen : 0;
  return {
    lowerShelf: 78 * shelf,
    lowerUndercut: 62 * shelf,
    lowerConvexity: 22 * shelf + 50 * full,
    lowerPairPad: 48 * full,
    upperConvexity: 32 * full,
  };
}

/**
 * Fit lip sliders with 23 orthographic samples on each lip curve and four guarded motion poses.
 * @situation shape a character's lips to an observed portrait while preserving pins and mesh orientation
 * @requires npm i @threenative/metahuman
 * @example const fit = fitLips({ trace, curves, triangles, controls, evaluate });
 */
export function fitLips(options: ILipFitOptions) {
  const { trace, curves, triangles, pins = [], controls, evaluate } = options;
  validateLines(trace);
  const targetFrame = cornerFrame(trace.upper);
  if (targetFrame.width < 12) throw new Error("Lip fitting needs a wider mouth trace.");
  const target = lipCurves.map((key) => trace[key].map(targetFrame.local));
  if (!target.every(ordered)) throw new Error("Lip curves fold in the portrait frame.");
  const goals = target.map((path) => interior.map((u) => curveAt(path, u) * 100));
  const hints = reliefHints(options.image, trace, targetFrame.width);
  if (
    !controls.length ||
    controls.some(
      ({ min, max, value }) =>
        !Number.isFinite(value) || !(min >= -100 && max <= 100 && min <= value && value <= max),
    )
  )
    throw new Error("Invalid lip fit slider bounds.");

  const start = Float64Array.from(controls, (c) => c.value);
  const shape = (values: Float64Array) => values.slice(0, controls.length);
  const observe = (values: Float64Array) =>
    (options.evaluatePhotoPose?.(shape(values)) ?? evaluate(shape(values), "rest")).slice();
  const initialMesh = observe(start);
  const validMesh = (mesh: Float32Array) =>
    mesh instanceof Float32Array &&
    mesh.length === initialMesh.length &&
    mesh.every(Number.isFinite);
  const validIndex = (id: number) =>
    Number.isSafeInteger(id) && id >= 0 && 3 * id + 2 < initialMesh.length;
  const first = headIndex(curves.upper, 0);
  const last = headIndex(curves.upper, curves.upper.length - 1);
  if (
    !validMesh(initialMesh) ||
    initialMesh.length % 3 ||
    !triangles.length ||
    triangles.length % 3 ||
    !triangles.every(validIndex) ||
    !pins.every(validIndex) ||
    lipCurves.some((key) => {
      const path = curves[key];
      return (
        path.length < 3 || !path.every(validIndex) || path[0] !== first || path.at(-1) !== last
      );
    })
  )
    throw new Error("Invalid lip fit topology.");
  const references = poses.map((pose) => evaluate(start.slice(), pose).slice());
  if (!references.every(validMesh)) throw new Error("Invalid lip fit motion reference.");

  const bounds: Bounds[] = [
    ...controls.map(({ min, max }): Bounds => [min, max]),
    [-95, 95],
    [-90, 90],
  ];
  let parameters = Float64Array.of(...start, 0, 0);
  const point = (mesh: Float32Array, id: number, yaw: number, pitch: number): LipPoint => {
    const x = headIndex(mesh, 3 * id);
    const y = headIndex(mesh, 3 * id + 1);
    const z = headIndex(mesh, 3 * id + 2);
    return [
      Math.cos(yaw) * x - Math.sin(yaw) * z,
      -Math.cos(pitch) * y - Math.sin(pitch) * (Math.sin(yaw) * x + Math.cos(yaw) * z),
    ];
  };

  function project(mesh: Float32Array, yaw: number, pitch: number) {
    const corners = [point(mesh, first, yaw, pitch), point(mesh, last, yaw, pitch)];
    if (Math.abs(headIndex(corners, 1)[0] - headIndex(corners, 0)[0]) < 1e-6) return;
    const frame = cornerFrame(corners);
    const paths = lipCurves.map((key) =>
      curves[key].map((id) => frame.local(point(mesh, id, yaw, pitch))),
    );
    if (!paths.every(ordered)) return;
    return paths;
  }

  function measure(values: Float64Array) {
    const mesh = observe(values);
    if (!validMesh(mesh)) return;
    const yaw = 0.005 * headIndex(values, controls.length);
    const pitch = 0.003 * headIndex(values, controls.length + 1);
    const paths = project(mesh, yaw, pitch);
    if (!paths || !paths.every((path) => ordered(path.map(targetFrame.pixel)))) return;
    const rows = paths.map((path) => interior.map((u) => 100 * curveAt(path, u)));
    const [top, a, b, bottom] = [0, 1, 2, 3].map((i) => headIndex(rows, i)) as [
      number[],
      number[],
      number[],
      number[],
    ];
    const residual: number[] = [];
    const differences = rows.map((row, k) =>
      row.map((v, i) => headIndex(headIndex(goals, k), i) - v),
    );
    const seam = headIndex(differences, 1).map(
      (v, i) => (v + headIndex(headIndex(differences, 2), i)) / 2,
    );
    let error = 0;
    for (const [i, upper] of top.entries()) {
      const hi = headIndex(a, i);
      const lo = headIndex(b, i);
      const lower = headIndex(bottom, i);
      if (upper > hi + 1e-6 || hi > lo + 1e-6 || lo > lower + 1e-6) return;
      const gap = headIndex(headIndex(goals, 2), i) - headIndex(headIndex(goals, 1), i);
      const edges = differences.map((row) => headIndex(row, i));
      error += edges.reduce((sum, value) => sum + Math.abs(value), 0);
      residual.push(headIndex(edges, 0), headIndex(edges, 3));
      if (gap > 0.9) residual.push(headIndex(edges, 1), headIndex(edges, 2));
      else residual.push(headIndex(seam, i), Math.min(0, 1.2 - (lo - hi)));
    }
    // Compare neighboring slopes and curvature so the central Cupid's bow survives smoothing.
    for (const row of [headIndex(differences, 0), seam, headIndex(differences, 3)]) {
      for (let i = 2; i < row.length - 2; i++) {
        const left = headIndex(row, i - 2);
        const right = headIndex(row, i + 2);
        residual.push(0.46 * (right - left), 0.55 * (right + left - 2 * headIndex(row, i)));
      }
    }
    for (const pin of pins) {
      for (let axis = 3 * pin; axis < 3 * pin + 3; axis++)
        residual.push(40000 * (headIndex(initialMesh, axis) - headIndex(mesh, axis)));
    }
    for (const [i, control] of controls.entries()) {
      const hint = control.key && hints[control.key as keyof typeof hints];
      const goal = hint ? Math.max(hint, control.value) : control.value;
      residual.push((hint ? 0.073 : 0.025) * (goal - headIndex(values, i)));
    }
    residual.push(-3 * yaw, -6 * pitch);
    return {
      yaw,
      pitch,
      paths,
      mesh,
      residual: Float64Array.from(residual),
      error: (error * targetFrame.width) / (400 * interior.length),
    };
  }

  function safeMesh(before: Float32Array, after: Float32Array) {
    return (
      validMesh(after) &&
      !folded(triangles, before, after) &&
      pins.every((id) => {
        const i = 3 * id;
        return (
          Math.hypot(
            headIndex(after, i) - headIndex(before, i),
            headIndex(after, i + 1) - headIndex(before, i + 1),
            headIndex(after, i + 2) - headIndex(before, i + 2),
          ) <= 0.0001
        );
      })
    );
  }

  const initial = measure(parameters);
  if (!initial) throw new Error("Initial lip curves fold in the fitting frame.");
  let current = initial;
  let cost = dot(current.residual, current.residual);
  for (const [iterations, probe] of [
    [5, 3],
    [8, 0.5],
  ] as const) {
    for (let iteration = 0; iteration < iterations; iteration++) {
      const columns = bounds.map(([min, max], i) => {
        const value = headIndex(parameters, i);
        for (const sign of [1, -1]) {
          const delta = clamp(value + sign * probe, min, max) - value;
          if (!delta) continue;
          const sample = parameters.slice();
          sample[i] = value + delta;
          const measured = measure(sample);
          if (measured)
            return measured.residual.map((v, j) => (headIndex(current.residual, j) - v) / delta);
        }
        return new Float64Array(current.residual.length);
      });
      const direction = balanceStep(columns, current.residual, parameters, bounds);
      let accepted = false;
      for (let scale = 1; scale >= 1 / 64; scale *= 0.5) {
        const trial = parameters.map((value, i) => {
          const [min, max] = headIndex(bounds, i);
          return clamp(value + scale * headIndex(direction, i), min, max);
        });
        const next = measure(trial);
        if (!next || next.error > current.error + 1e-6) continue;
        const nextCost = dot(next.residual, next.residual);
        if (nextCost >= cost - 1e-8 || !safeMesh(initialMesh, next.mesh)) continue;
        if (
          !poses.every((pose, i) => {
            const posed = evaluate(shape(trial), pose);
            return (
              safeMesh(headIndex(references, i), posed) &&
              (pose !== "rest" || project(posed, 0, 0) !== undefined)
            );
          })
        )
          continue;
        current = next;
        parameters = trial;
        cost = nextCost;
        accepted = true;
        break;
      }
      if (!accepted) break;
    }
  }

  const lines = {} as Record<LipCurve, LipPoint[]>;
  const registration = {} as Record<LipCurve, LipPoint[]>;
  const rest = project(evaluate(shape(parameters), "rest"), 0, 0);
  if (!rest) throw new Error("Invalid neutral lip chart frame.");
  const left = headIndex(trace.upper, 0)[0];
  const span = headIndex(trace.upper, trace.upper.length - 1)[0] - left;
  for (const [i, key] of lipCurves.entries()) {
    const path = headIndex(current.paths, i);
    const pixels = path.map(targetFrame.pixel);
    lines[key] = fractions.map((u) => targetFrame.pixel([u, curveAt(path, u)]));
    registration[key] = headIndex(rest, i).map(([u], j) => [
      u,
      (headIndex(pixels, j)[0] - left) / span,
    ]);
  }
  return {
    controls: shape(parameters),
    yaw: current.yaw,
    pitch: current.pitch,
    lines,
    registration,
    initialError: initial.error,
    error: current.error,
  };
}
