import type { InstancedBufferAttribute, Matrix4, Object3D } from "three";
import { reportMarkerOnce } from "./report-once.js";

/**
 * The method the owned engine puts on every `Object3D` to copy its world matrix into a caller's
 * `Matrix4`. Plain three.js has no such method and reads `matrixWorld` instead.
 *
 * The engine defines this name in `runtime-native/src/engine/abi/bindings_scene.cpp` and probes it in
 * `adapters/v8/math/entry.js`. `__tests__/engine-hooks.spec.ts` holds those two copies to this one,
 * so a rename on either side fails a spec instead of silently taking every caller down the slow path.
 */
export const COPY_MATRIX_WORLD_HOOK = "__tnCopyMatrixWorld";

/** Read current local TRS without aliasing live transform views. */
export const LOCAL_TRS_HOOK = "__tnLocalTrs";

type LocalTrsHook = () => readonly number[];

/** Read `[px, py, pz, qx, qy, qz, qw, sx, sy, sz]` via `__tnLocalTrs`, or undefined on plain three.js. */
export function localTrs(object: Object3D): readonly number[] | undefined {
  const hook = (object as Object3D & Record<string, unknown>)[LOCAL_TRS_HOOK];
  if (typeof hook !== "function") return undefined;
  const values = (hook as LocalTrsHook).call(object);
  return Array.isArray(values) && values.length >= 10 ? values : undefined;
}

type CopyMatrixWorld = (target: Matrix4) => void;

/** An `Object3D` that may carry the engine's hook; the property is absent on plain three.js. */
type HookCarrier = Object3D & { readonly [COPY_MATRIX_WORLD_HOOK]?: unknown };

function hookOf(object: Object3D): CopyMatrixWorld | undefined {
  const hook = (object as HookCarrier)[COPY_MATRIX_WORLD_HOOK];
  return typeof hook === "function" ? (hook as CopyMatrixWorld) : undefined;
}

/** Whether `object` belongs to the owned engine, which copies world matrices out instead of aliasing them. */
export function hasCopyMatrixWorldHook(object: Object3D): boolean {
  return hookOf(object) !== undefined;
}

/**
 * The method `name` of `object` in the owned engine, or undefined on plain three.js. The owned engine
 * without this method is an error: the slow TypeScript path runs then, and nobody would see it.
 */
export function engineHook(object: object, name: string): unknown {
  const hook = (object as Record<string, unknown>)[name];
  if (typeof hook === "function") return hook;
  if (hookOf(object as Object3D) !== undefined)
    reportMarkerOnce(
      `TN_ENGINE_HOOK_MISSING ${name}`,
      "the engine runs, but it does not have this method, so TypeScript does the work. Install the @threenative packages of one release.",
      "error",
    );
  return undefined;
}

/**
 * Copy `object`'s current world matrix into `target` through the engine's hook.
 * @returns false when the object has no hook, so the caller reads `object.matrixWorld` itself
 */
export function copyMatrixWorld(object: Object3D, target: Matrix4): boolean {
  const hook = hookOf(object);
  if (hook === undefined) return false;
  hook.call(object, target);
  return true;
}

/**
 * PRD-898 J4: the owned engine's posed-bounds call. `root.__tnSphereBounds(objects, radii)` runs
 * `root.updateWorldMatrix(true, true)` and answers `[minX, minY, minZ, maxX, maxY, maxZ]` over a sphere
 * of `radii[i]` at each object's world origin, in one crossing instead of one per bone. The engine
 * defines it in `runtime-native/src/engine/abi/bindings_scene.cpp`; plain three.js has none.
 */
export const SPHERE_BOUNDS_HOOK = "__tnSphereBounds";

/** The spheres are handed to the engine once; the per-frame call then takes no arguments. */
export const SPHERE_BOUNDS_ATTACH_HOOK = "__tnSphereBoundsAttach";

/** Native one-call envelope builder: computes sphere radii + biasY in C++ without exposing GPU skinning. */
export const SPHERE_BOUNDS_BUILD_HOOK = "__tnSphereBoundsBuild";

/** Single-call GroundSnap measure + shift on the owned engine, avoiding JS re-measurement and bone double walks. */
export const GROUND_SNAP_APPLY_HOOK = "__tnGroundSnapApply";

/** The same for many characters in one call, measured across the engine's worker threads. */
export const GROUND_SNAP_APPLY_ALL_HOOK = "__tnGroundSnapApplyAll";

/** Single-call Billboard3D facing computation on the owned engine. */
export const BILLBOARD_FACE_HOOK = "__tnBillboardFace";

/** Queue an update range, merging it into the last range when they touch or overlap, in C++. */
export const MERGE_UPDATE_RANGE_HOOK = "__tnMergeUpdateRange";

/** PRD-1048: the owned engine's batch world-position read, answering packed x,y,z per attached object. */
export const WORLD_POSITIONS_HOOK = "__tnWorldPositions";

/** PRD-1048: the owned engine's SpriteBatch3D fill, matrix sort and upload queue in one call. */
export const FILL_SPRITES_HOOK = "__tnFillSprites";

/** The object set is handed to the engine once; each read then takes no arguments. */
export const WORLD_POSITIONS_ATTACH_HOOK = "__tnWorldPositionsAttach";

/** PRD-1048: SightField's boxes, its visible groups, its ground, and one line-of-sight query, on a carrier object. */
export const SIGHT_BOXES_HOOK = "__tnSightBoxes";
export const SIGHT_GROUPS_HOOK = "__tnSightGroups";
export const SIGHT_GROUND_HOOK = "__tnSightGround";
export const SIGHT_CLEAR_HOOK = "__tnSightClear";

type MergeUpdateRangeHook = (this: unknown, start: number, count: number) => void;

type FillSpritesHook = (
  this: unknown,
  records: Float32Array,
  count: number,
  columns: number,
  rows: number,
  sorted: boolean,
  camera: Float64Array,
  way: Float64Array | null,
  cell: InstancedBufferAttribute,
  ways: InstancedBufferAttribute | null,
) => void;

/**
 * Fill a sprite batch through the engine's `__tnFillSprites` hook: matrices, atlas cells, lighting,
 * far-to-near sorting and the prefix uploads happen in C++.
 * @returns false on plain three.js, where the caller runs the JavaScript path
 */
export function fillSprites(
  mesh: object,
  records: Float32Array,
  count: number,
  columns: number,
  rows: number,
  sorted: boolean,
  camera: Float64Array,
  way: Float64Array | null,
  cell: InstancedBufferAttribute,
  ways: InstancedBufferAttribute | null,
): boolean {
  const hook = engineHook(mesh, FILL_SPRITES_HOOK);
  if (hook === undefined) return false;
  (hook as FillSpritesHook).call(
    mesh,
    records,
    count,
    columns,
    rows,
    sorted,
    camera,
    way,
    cell,
    ways,
  );
  return true;
}

/**
 * Add an update range through the engine's `__tnMergeUpdateRange` hook, which widens the last range
 * when the two touch or overlap.
 * @returns false on plain three.js, where the caller updates `updateRanges` itself
 */
export function mergeUpdateRange(attribute: object, start: number, count: number): boolean {
  const hook = (attribute as Record<string, unknown>)[MERGE_UPDATE_RANGE_HOOK];
  if (typeof hook !== "function") return false;
  (hook as MergeUpdateRangeHook).call(attribute, start, count);
  return true;
}

type BillboardFaceHook = (camera: Object3D, lockAxis: number) => void;

/**
 * Orient `object` toward `camera` in C++ (`__tnBillboardFace`) so a billboard update crosses the
 * bridge once instead of 9–12 times per frame.
 * @returns false when `object` has no hook, so the caller computes the quaternion in JS
 */
export function billboardFace(object: Object3D, camera: Object3D, lockAxis: number): boolean {
  const hook = (object as Object3D & Record<string, unknown>)[BILLBOARD_FACE_HOOK];
  if (typeof hook !== "function") return false;
  (hook as BillboardFaceHook).call(object, camera, lockAxis);
  return true;
}

export interface ISphereBoundsHooks {
  readonly attach: (objects: readonly Object3D[], radii: readonly number[]) => void;
  readonly bounds: () => readonly number[];
  readonly buildEnvelope?: (meshes: readonly Object3D[] | null) => number;
  readonly groundSnapApply?: (
    group: Object3D,
    surfaceY: number,
    dt: number,
    maxRate: number,
    enabled: boolean,
    biasY: number,
  ) => number;
  readonly groundSnapApplyAll?: (
    models: readonly Object3D[],
    groups: readonly Object3D[],
    values: readonly number[],
  ) => readonly number[];
}

/** The engine's sphere-bounds calls on `root`, or undefined on plain three.js. */
export function sphereBoundsHook(root: Object3D): ISphereBoundsHooks | undefined {
  const carrier = root as Object3D & Record<string, unknown>;
  const attach = carrier[SPHERE_BOUNDS_ATTACH_HOOK];
  const bounds = carrier[SPHERE_BOUNDS_HOOK];
  const buildEnvelope = carrier[SPHERE_BOUNDS_BUILD_HOOK];
  const groundSnapApply = carrier[GROUND_SNAP_APPLY_HOOK];
  const groundSnapApplyAll = carrier[GROUND_SNAP_APPLY_ALL_HOOK];
  return typeof attach === "function" && typeof bounds === "function"
    ? {
        attach: attach as ISphereBoundsHooks["attach"],
        bounds: bounds as ISphereBoundsHooks["bounds"],
        ...(typeof buildEnvelope === "function"
          ? { buildEnvelope: buildEnvelope as ISphereBoundsHooks["buildEnvelope"] }
          : {}),
        ...(typeof groundSnapApply === "function"
          ? { groundSnapApply: groundSnapApply as ISphereBoundsHooks["groundSnapApply"] }
          : {}),
        ...(typeof groundSnapApplyAll === "function"
          ? { groundSnapApplyAll: groundSnapApplyAll as ISphereBoundsHooks["groundSnapApplyAll"] }
          : {}),
      }
    : undefined;
}
