import { Vector3 } from "three";
import { type IScanAnchor, registerScan } from "./alignment.js";
import { type IConformDetailOptions, bindDetails } from "./detail.js";
import { normalStep } from "./normal.js";
import { type IConformMesh, checkMesh, foldGuard, nearestSurface } from "./surface.js";

export interface IConformJoint2D {
  readonly vertex: number;
  /** Project a model-space landmark to the same coordinates as target. */
  readonly project: (x: number, y: number, z: number) => readonly [number, number];
  readonly target: readonly [number, number];
  readonly weight: number;
}

export interface IConformScanOptions {
  readonly mode: "template" | "custom" | "head";
  readonly template: IConformMesh;
  readonly scan: IConformMesh;
  readonly initial: Float64Array;
  /** Evaluate posed model vertices in metres, in template topology order. */
  readonly evaluate: (controls: Float64Array) => Float32Array;
  /** Optional analytic XYZ derivatives, one packed column per control. */
  readonly jacobian?: (controls: Float64Array) => readonly Float64Array[];
  /** Optional facial block assignment, 0–21, one per control. */
  readonly regions?: readonly number[];
  /** Required for custom scans. Optional if a head scan is already registered. */
  readonly anchors?: readonly IScanAnchor[];
  readonly joint2D?: readonly IConformJoint2D[];
  readonly pins?: readonly number[];
  readonly forehead?: readonly number[];
  readonly iterations?: number;
  readonly detail?: IConformDetailOptions;
}

/**
 * Fit a parametric template to a registered scan with damped Gauss–Newton and guarded ICP.
 * @requires npm i @threenative/metahuman
 * @situation conform an imported indexed OBJ/GLB scan to a welded character model
 * @example const fitted = conformScan({ mode: "template", template, scan, initial, evaluate });
 */
export function conformScan(options: IConformScanOptions) {
  const {
    template,
    scan,
    mode,
    initial,
    regions,
    anchors,
    joint2D = [],
    iterations = 24,
  } = options;
  const { length } = template.positions;
  const vertices = length / 3;
  const pins = new Set(options.pins);
  const forehead = new Set(options.forehead);
  const validIndex = (i: number) => Number.isInteger(i) && i >= 0 && i < vertices;
  checkMesh(template);
  checkMesh(scan);
  if (
    !["template", "custom", "head"].includes(mode) ||
    !initial.length ||
    initial.length > 581 ||
    !initial.every(Number.isFinite) ||
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 100 ||
    (regions &&
      (regions.length !== initial.length ||
        regions.some((i) => !Number.isInteger(i) || i < 0 || i >= 22))) ||
    [...pins, ...forehead].some((i) => !validIndex(i)) ||
    joint2D.some(
      (j) =>
        !validIndex(j.vertex) ||
        !j.target.every(Number.isFinite) ||
        !Number.isFinite(j.weight) ||
        j.weight <= 0,
    )
  ) {
    throw new Error("Invalid conform controls or constraints");
  }
  if (
    mode === "template" &&
    (scan.positions.length !== length ||
      scan.triangles.length !== template.triangles.length ||
      scan.triangles.some((i, j) => i !== template.triangles[j]))
  ) {
    throw new Error("Template fit requires identical topology in the same order");
  }
  if (mode === "custom" && !anchors) throw new Error("Custom scan requires registration anchors");
  const registered = anchors ? registerScan(scan, template, anchors) : undefined;
  const target = registered?.mesh ?? scan;
  const nearest = mode === "template" ? undefined : nearestSurface(target);
  const evaluate = (controls: Float64Array) => {
    const positions = options.evaluate(controls).slice();
    if (positions.length !== length || !positions.every(Number.isFinite))
      throw new Error("Invalid evaluated conform positions");
    return positions;
  };
  let controls = initial.slice();
  let positions = evaluate(controls);
  const pinReference = positions.slice();
  const unfolded = foldGuard({ positions, triangles: template.triangles });
  const held = new Uint8Array(vertices);
  const holdout = mode === "head" ? Math.floor(vertices / 5) : 0;
  if (mode === "head") {
    const candidates = Array.from({ length: vertices }, (_, i) => i).filter((i) => !pins.has(i));
    if (!holdout || candidates.length <= holdout)
      throw new Error("Head fit needs enough unpinned vertices to train and validate");
    for (let i = 0; i < holdout; i++) {
      held[candidates[Math.floor(((i + 0.5) * candidates.length) / holdout)] as number] = 1;
    }
  }

  const point = new Vector3();
  const hit = new Vector3();
  const references = new Float64Array(length);
  const weights = new Float64Array(length + joint2D.length * 2);
  function sample(next: Float32Array, refresh: boolean) {
    const errors = new Float64Array(weights.length);
    let cost = 0;
    let squared = 0;
    let heldSquared = 0;
    for (let k = 0; k < length; k += 3) {
      const id = k / 3;
      if (refresh) {
        if (pins.has(id)) references.set(pinReference.subarray(k, k + 3), k);
        else if (nearest) {
          nearest(point.fromArray(next, k), hit);
          hit.toArray(references, k);
        } else references.set(target.positions.subarray(k, k + 3), k);
      }
      let error = 0;
      for (let axis = k; axis < k + 3; axis++) {
        const delta = (next[axis] as number) - (references[axis] as number);
        errors[axis] = delta;
        error += delta * delta;
      }
      if (refresh && pins.has(id)) {
        point.fromArray(next, k);
        squared += nearest
          ? nearest(point, hit)
          : point.distanceToSquared(hit.fromArray(target.positions, k));
      } else squared += error;
      if (held[id]) heldSquared += error;
      if (pins.has(id)) {
        cost += error * 100;
        if (refresh) weights.fill(100, k, k + 3);
      } else if (mode === "template") {
        cost += error;
        if (refresh) weights.fill(1, k, k + 3);
      } else {
        const width = mode === "head" ? (forehead.has(id) ? 0.0015 : 0.003) : 0.03;
        const c2 = width * width;
        if (!held[id]) cost += c2 * Math.log1p(error / c2);
        if (refresh) weights.fill(held[id] ? 0 : 1 / (1 + error / c2), k, k + 3);
      }
    }
    for (const [i, joint] of joint2D.entries()) {
      const k = 3 * joint.vertex;
      const [x, y] = joint.project(next[k] as number, next[k + 1] as number, next[k + 2] as number);
      const row = length + 2 * i;
      errors[row] = x - joint.target[0];
      errors[row + 1] = y - joint.target[1];
      if (!Number.isFinite((errors[row] as number) + (errors[row + 1] as number)))
        throw new Error("Invalid joint2D projection");
      cost += joint.weight * ((errors[row] as number) ** 2 + (errors[row + 1] as number) ** 2);
      if (refresh) weights.fill(joint.weight, row, row + 2);
    }
    return { errors, cost, squared, heldSquared };
  }
  let current = sample(positions, true);
  const initialHoldoutRmsMetres = holdout ? Math.sqrt(current.heldSquared / holdout) : 0;
  for (let pass = 0; pass < iterations; pass++) {
    const derivatives = options.jacobian?.(controls);
    if (
      derivatives &&
      (derivatives.length !== controls.length ||
        derivatives.some((col) => col.length !== length || !col.every(Number.isFinite)))
    )
      throw new Error("Invalid conform Jacobian");
    const columns = Array.from(controls, (value, i) => {
      const derivative = derivatives?.[i];
      if (derivative && !joint2D.length) return derivative;
      const h = Math.max(0.0001, Math.abs(value) * 0.0001);
      let moved: Float32Array;
      if (derivative) moved = positions.map((x, k) => x + (derivative[k] as number) * h);
      else {
        const perturbed = controls.slice();
        perturbed[i] = value + h;
        moved = evaluate(perturbed);
      }
      const next = sample(moved, false);
      return next.errors.map((x, k) =>
        k < length && derivative
          ? (derivative[k] as number)
          : (x - (current.errors[k] as number)) / h,
      );
    });
    const step = normalStep(columns, current.errors, weights, regions);
    if (step.every((x) => Math.abs(x) < 1e-8)) break;
    let accepted = false;
    for (let fraction = 1; fraction >= 1 / 256; fraction /= 2) {
      const trial = controls.map((x, i) => x + fraction * (step[i] as number));
      const moved = evaluate(trial);
      if (
        !unfolded(moved) ||
        [...pins].some(
          (i) =>
            point.fromArray(moved, 3 * i).distanceTo(hit.fromArray(pinReference, 3 * i)) >= 0.0005,
        )
      )
        continue;
      if (sample(moved, false).cost >= current.cost) continue;
      controls = trial;
      positions = moved;
      current = sample(positions, true);
      accepted = true;
      break;
    }
    if (!accepted) break;
  }
  return {
    controls,
    positions,
    rmsMetres: Math.sqrt(current.squared / vertices),
    anchorRmsMetres: registered?.rms ?? 0,
    scanTransform: registered?.matrix,
    holdoutSamples: holdout,
    initialHoldoutRmsMetres,
    holdoutRmsMetres: holdout ? Math.sqrt(current.heldSquared / holdout) : 0,
    bindResiduals: options.detail
      ? bindDetails(positions, references, template.triangles, controls, options.detail)
      : undefined,
    inversions: 0,
  };
}
