import { normalStep } from "../normal.js";
import { type IPhotoOutlineContact, prepareOutline } from "./outline.js";
import { type IPhotoCamera, checkCamera, project } from "./projection.js";
import {
  MAX_IOU_LOSS,
  SILHOUETTE_HEIGHT,
  maskWidth,
  rasterizeSilhouette,
  silhouetteIoU,
} from "./silhouette.js";

export interface IPhotoLandmark {
  readonly vertex?: number;
  readonly feature?: number;
  readonly x: number;
  readonly y: number;
  readonly confidence?: number;
  readonly arm?: boolean;
  readonly normal?: readonly [number, number];
}

export interface IPhotoView {
  readonly aspect: number;
  readonly camera: IPhotoCamera;
  readonly landmarks: readonly IPhotoLandmark[];
  readonly outline?: readonly IPhotoOutlineContact[];
  /** 512 rows, ceil(512 * aspect) columns, top-first, in the projection's photo frame. */
  readonly silhouette?: Uint8Array;
}

type PhotoBlock = "pose" | "body" | "profile" | "neck" | "glutes" | "face" | "iris" | "brows";

export interface IPhotoControl {
  readonly block: PhotoBlock;
  readonly min: number;
  readonly max: number;
}

export interface IPhotoModelFrame {
  readonly positions: Float32Array;
  /** Packed XYZ for landmarks that lie off the body silhouette mesh, including iris and brows. */
  readonly features?: Float32Array;
}

export interface IPhotoAlignOptions {
  readonly views: readonly IPhotoView[];
  readonly triangles: Uint32Array;
  readonly controls: readonly IPhotoControl[];
  readonly initial: Float64Array;
  readonly evaluate: (controls: Float64Array) => IPhotoModelFrame;
  readonly iterations?: number;
  readonly onSilhouetteRejection?: (view: number, before: number, attempted: number) => void;
}

const order: readonly PhotoBlock[] = [
  "pose",
  "body",
  "profile",
  "neck",
  "glutes",
  "face",
  "iris",
  "brows",
];
const scale = 0.01;

function observationWeight(landmark: IPhotoLandmark) {
  return (landmark.confidence ?? 1) * (landmark.arm ? 0.08 : 1);
}

function checkLandmark(landmark: IPhotoLandmark) {
  const id = landmark.vertex ?? landmark.feature;
  if (
    (landmark.vertex === undefined) === (landmark.feature === undefined) ||
    id === undefined ||
    !Number.isInteger(id) ||
    id < 0 ||
    !Number.isFinite(landmark.x) ||
    !Number.isFinite(landmark.y) ||
    !(observationWeight(landmark) >= 0) ||
    !((landmark.confidence ?? 1) <= 1) ||
    (landmark.normal &&
      !(Math.hypot(...landmark.normal) > 0 && Number.isFinite(Math.hypot(...landmark.normal))))
  ) {
    throw new Error("Invalid photo landmark");
  }
}

function viewErrors(view: IPhotoView, xy: Float64Array, features: Float64Array, errors: number[]) {
  for (const landmark of view.landmarks) {
    const projected = landmark.vertex === undefined ? features : xy;
    const k = 2 * (landmark.vertex ?? landmark.feature ?? -1);
    if (k >= projected.length) throw new Error("Photo landmark references a missing model point");
    const x = (projected[k] as number) - landmark.x;
    const y = (projected[k + 1] as number) - landmark.y;
    if (landmark.normal) {
      const [nx, ny] = landmark.normal;
      const norm = Math.hypot(nx, ny);
      errors.push((Math.sqrt(0.75) * (nx * x + ny * y)) / norm, (0.5 * (nx * y - ny * x)) / norm);
    } else errors.push(x, y);
  }
}

function measure(
  options: IPhotoAlignOptions,
  parameters: Float64Array,
  outlines: readonly (ReturnType<typeof prepareOutline> | undefined)[],
) {
  const controls = parameters.slice(0, options.controls.length);
  const frame = options.evaluate(controls);
  if (
    !frame.positions.length ||
    frame.positions.length % 3 ||
    !frame.positions.every(Number.isFinite) ||
    (frame.features && (frame.features.length % 3 || !frame.features.every(Number.isFinite)))
  ) {
    throw new Error("Invalid photo model frame");
  }
  const errors: number[] = [];
  const xy: Float64Array[] = [];
  const cameras = options.views.map(({ camera }, i) => {
    if (camera.locked) return camera;
    const offset = controls.length + 3 * i;
    const pitch = parameters[offset] as number;
    const yaw = parameters[offset + 1] as number;
    const inverse = parameters[offset + 2] as number;
    return { ...camera, pitch, yaw, distance: 1 / inverse };
  });
  for (const [i, view] of options.views.entries()) {
    const camera = cameras[i] as IPhotoCamera;
    const vertices = project(frame.positions, camera, view.aspect);
    const features = frame.features
      ? project(frame.features, camera, view.aspect)
      : new Float64Array();
    if (!vertices.every(Number.isFinite) || !features.every(Number.isFinite)) return undefined;
    xy.push(vertices);
    viewErrors(view, vertices, features, errors);
    const outline = outlines[i];
    for (const contact of view.outline ?? []) {
      const k = 2 * contact.vertex;
      if (!outline || k >= vertices.length)
        throw new Error("Photo contour references a missing point or mask");
      errors.push((vertices[k] as number) - outline(vertices[k + 1] as number, contact.side), 0);
    }
  }
  return { errors: Float64Array.from(errors), xy, cameras };
}

function loss(residuals: Float64Array, confidence: Float64Array) {
  let cost = 0;
  const weights = new Float64Array(residuals.length);
  for (let j = 0; j < residuals.length; j += 2) {
    const radius = Math.hypot(scale, residuals[j] as number, residuals[j + 1] as number);
    const weight = confidence[j / 2] as number;
    cost += weight * (radius - scale);
    weights[j] = weights[j + 1] = weight / radius;
  }
  return { cost, weights };
}

/**
 * Fit camera, body and portrait controls to photo observations with a per-view silhouette guard.
 * @requires npm i @threenative/metahuman
 * @situation fit the same character identity across front and profile images
 * @example const result = autoAlignPhotos({ views, triangles, controls, initial, evaluate });
 */
export function autoAlignPhotos(options: IPhotoAlignOptions) {
  const { initial, controls, views, triangles, iterations = 32 } = options;
  if (
    !views.length ||
    initial.length !== controls.length ||
    !initial.every(Number.isFinite) ||
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 100 ||
    controls.length > 581 ||
    controls.some(
      (c, i) =>
        !order.includes(c.block) ||
        !Number.isFinite(c.min) ||
        !Number.isFinite(c.max) ||
        !((initial[i] as number) >= c.min && (initial[i] as number) <= c.max),
    )
  )
    throw new Error("Invalid photo fit controls or views");
  for (const view of views) {
    checkCamera(view.camera, view.aspect);
    view.landmarks.forEach(checkLandmark);
    if (
      view.outline?.some(
        ({ vertex, side, confidence = 1 }) =>
          !view.silhouette ||
          !Number.isInteger(vertex) ||
          vertex < 0 ||
          !["left", "right"].includes(side) ||
          !(confidence >= 0 && confidence <= 1),
      )
    )
      throw new Error("Invalid photo outline contact");
    if (
      view.silhouette &&
      (view.silhouette.length !== maskWidth(view.aspect) * SILHOUETTE_HEIGHT ||
        !view.silhouette.some(Boolean) ||
        view.silhouette.some((x) => x > 1) ||
        !triangles.length)
    ) {
      throw new Error("Invalid photo silhouette mask or topology");
    }
  }
  const confidence = Float64Array.from(
    views.flatMap((view) => [
      ...view.landmarks.map(observationWeight),
      ...(view.outline ?? []).map((contact) => contact.confidence ?? 1),
    ]),
  );
  const outlines = views.map((view) =>
    view.outline?.length && view.silhouette
      ? prepareOutline(view.aspect, view.silhouette)
      : undefined,
  );
  if (!confidence.some((x) => x > 0))
    throw new Error("Photo fit needs at least one visible landmark or silhouette contact");

  const bounds: { min: number; max: number }[] = [...controls];
  const cameraIds: number[] = [];
  let parameters: Float64Array = new Float64Array(initial.length + 3 * views.length);
  parameters.set(initial);
  for (const [i, { camera }] of views.entries()) {
    const offset = initial.length + 3 * i;
    parameters.set([camera.pitch, camera.yaw, 1 / camera.distance], offset);
    bounds.push(
      { min: -Math.PI / 2, max: Math.PI / 2 },
      { min: -Math.PI, max: Math.PI },
      { min: 0.001, max: 20 },
    );
    if (!camera.locked) cameraIds.push(offset, offset + 1, offset + 2);
  }
  const start = measure(options, parameters, outlines);
  if (!start) throw new Error("Initial model points lie behind the photo camera");
  let current = start;
  let stats = loss(current.errors, confidence);
  const overlap = (state: typeof start) =>
    views.map((view, i) => {
      if (!view.silhouette) return undefined;
      const pixels = rasterizeSilhouette(state.xy[i] as Float64Array, triangles, view.aspect);
      return silhouetteIoU(view.silhouette, pixels);
    });
  const baseline = overlap(current);
  let iou = baseline;
  function accept(trial: Float64Array) {
    const candidate = measure(options, trial, outlines);
    if (!candidate) return false;
    const improved = loss(candidate.errors, confidence);
    if (improved.cost >= stats.cost - 1e-13) return false;
    const nextIou = overlap(candidate);
    for (const [i, value] of nextIou.entries()) {
      const last = iou[i];
      const origin = baseline[i];
      if (
        value !== undefined &&
        last !== undefined &&
        origin !== undefined &&
        value < Math.max(last, origin) - MAX_IOU_LOSS
      ) {
        options.onSilhouetteRejection?.(i, Math.max(last, origin), value);
        return false;
      }
    }
    current = candidate;
    stats = improved;
    parameters = trial;
    iou = nextIou;
    return true;
  }

  function refine(ids: readonly number[]) {
    if (!ids.length) return false;
    const columns = ids.map((id) => {
      const value = parameters[id] as number;
      const limit = bounds[id] as { min: number; max: number };
      const h = value + 0.0001 <= limit.max ? 0.0001 : -0.0001;
      const shifted = parameters.slice();
      shifted[id] = value + h;
      const sample = measure(options, shifted, outlines);
      return current.errors.map((base, i) =>
        sample ? ((sample.errors[i] as number) - base) / h : 0,
      );
    });
    const delta = normalStep(columns, current.errors, stats.weights);
    for (let fraction = 1; fraction >= 1 / 128; fraction /= 2) {
      const trial = parameters.slice();
      for (const [i, id] of ids.entries()) {
        const { min, max } = bounds[id] as { min: number; max: number };
        trial[id] = Math.max(
          min,
          Math.min(max, (trial[id] as number) + fraction * (delta[i] as number)),
        );
      }
      if (accept(trial)) return true;
    }
    return false;
  }

  // Probe inverse distance first with shape held fixed. Keep the best
  // exact silhouette-backed candidate before the local block solve.
  for (let i = 0; i < views.length; i++) {
    const view = views[i] as IPhotoView;
    if (view.camera.locked) continue;
    const offset = initial.length + 3 * i;
    const pitch = parameters[offset] as number;
    const yaw = parameters[offset + 1] as number;
    for (const distance of [8, 5, 3.5, 2.5]) {
      for (const tilt of [0, -Math.PI / 22.5, Math.PI / 22.5]) {
        const trial = parameters.slice();
        trial.set([pitch + tilt, yaw, 1 / distance], offset);
        accept(trial);
      }
    }
  }

  const groups = order.map((block) =>
    controls.flatMap((control, i) =>
      control.block === block && control.min < control.max ? [i] : [],
    ),
  );
  const browIds = groups[order.indexOf("brows")] as number[];
  for (const size of [48, 26, 13]) {
    for (const id of browIds) {
      const { min, max } = controls[id] as IPhotoControl;
      const value = parameters[id] as number;
      for (const sign of [-1, 1]) {
        const trial = parameters.slice();
        trial[id] = Math.min(max, Math.max(min, value + (sign * (max - min) * size) / 512));
        accept(trial);
      }
    }
  }
  const allIds = [...cameraIds, ...groups.flat()];
  for (let pass = 0; pass < iterations; pass++) {
    let moved = refine(cameraIds);
    for (const ids of groups) moved = refine(ids) || moved;
    if (!refine(allIds) && !moved) break;
  }
  return {
    controls: parameters.slice(0, initial.length),
    cameras: current.cameras,
    iou,
    initialIoU: baseline,
  };
}
