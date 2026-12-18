import { Matrix3 } from "three";
import { createAnatomy } from "./anatomy.js";
import {
  HEAD,
  type HeadControls,
  type IFaceArchive,
  type IHeadSides,
  JOINTS,
  LIDS,
  checkFaceTemplate,
} from "./archive.js";
import { browMechanics } from "./brow-muscles.js";
import { createRig } from "./face-rig.js";
import { type HeadPatchEdit, shapeDelta } from "./identity.js";
import { headIndex } from "./indexed.js";
import { jawFit } from "./jaw.js";
import { neckBlend } from "./neck.js";
import { ocularFit } from "./ocular.js";
import { type IHeadPrecision, precisionLayer } from "./precision.js";
import { type IReliefSettings, createRelief } from "./relief.js";
import { type IHeadSmoothing, smoothingLayer } from "./smoothing.js";
import { createSupport } from "./support.js";
import type { SkullAtlas } from "./tissue/atlas.js";
import { createHeadTissue } from "./tissue/index.js";

export { readFaceArchive } from "./archive.js";
export type {
  HeadControls,
  IFaceArchive,
  IFacePatch,
  IFaceRigTables,
  IFaceTemplate,
  IHeadSides,
} from "./archive.js";
export type { HeadPatchEdit, IHeadPatchTransform } from "./identity.js";
export type { IHeadPrecision } from "./precision.js";
export { headRegionPresets } from "./region-presets.js";
export type { IHeadSmoothing } from "./smoothing.js";

const stages = [
  "identity",
  "relief",
  "jaw",
  "support",
  "anatomy",
  "browRest",
  "ocular",
  "precision",
  "neck",
  "smoothing",
  "variants",
] as const;
export interface IHeadSculptSettings extends IReliefSettings {
  readonly patches?: Readonly<Record<string, HeadPatchEdit>>;
  readonly headScale?: number;
  readonly anatomy?: IHeadSides;
  readonly expressions?: HeadControls;
  readonly muscles?: HeadControls;
  readonly precision?: IHeadPrecision;
  readonly pins?: readonly number[];
  readonly neckInfluence?: number;
  readonly smoothing?: IHeadSmoothing;
  /** One-based lash variant. Zero uses the fitted default. */
  readonly lashes?: number;
}

export interface IHeadSculptFrame {
  readonly stages: typeof stages;
  /** Fitted open neutral, including mobile lid sculpt, in metres. */
  readonly open: Float32Array;
  /** Fitted neutral without mobile lid sculpt, in metres. */
  readonly rest: Float32Array;
  /** Expressed head, teeth, eyes and lashes in the template frame, in metres. */
  readonly positions: Float32Array;
  /** Neutral joint displacements in FACE bind centimetres. */
  readonly jointDeltas: Float32Array;
}

function fitVariants(data: IFaceArchive, delta: Float32Array, lashes: number): Float32Array {
  const out = data.native.slice();
  for (let i = 0; i < LIDS * 3; i++) out[i] = headIndex(out, i) + headIndex(delta, i + JOINTS * 3);
  const { assetLashes, strips, stripCounts, rootIds, rootOffsets, lashModes, lashModesScale } =
    data;
  if (assetLashes) out.set(assetLashes, LIDS * 3);
  if (strips && stripCounts && rootIds && rootOffsets) {
    let offset = 0;
    for (let i = 0; i < stripCounts.length; i++) {
      const count = headIndex(stripCounts, i) * 2;
      const start = headIndex(rootOffsets, i);
      const end = headIndex(rootOffsets, i + 1);
      for (let axis = 0; axis < 3; axis++) {
        let sum = 0;
        for (let j = start; j < end; j++)
          sum += headIndex(delta, (JOINTS + headIndex(rootIds, j)) * 3 + axis);
        for (let j = offset; j < offset + count && end > start; j++) {
          const index = (LIDS + headIndex(strips, j)) * 3 + axis;
          out[index] = headIndex(out, index) + sum / (end - start);
        }
      }
      offset += count;
    }
  }
  if (lashes && lashModes && lashModesScale) {
    const scale = headIndex(lashModesScale, lashes - 1);
    if (scale === undefined) throw new Error("Unknown FACE lash variant");
    const length = out.length - LIDS * 3;
    for (let i = 0; i < length; i++) {
      const k = LIDS * 3 + i;
      out[k] = headIndex(out, k) + scale * headIndex(lashModes, (lashes - 1) * length + i);
    }
  }
  return out;
}

/**
 * Create the deterministic eleven-stage head sculpt evaluator from FACE tables.
 * @requires npm i @threenative/metahuman
 * @situation fit parametric anatomy and precision edits on the welded head before body coupling
 * @example const frame = createHeadSculpt(archive).fit({ headScale: 1.02 });
 */
export function createHeadSculpt(
  data: IFaceArchive,
  options: { readonly skullAtlas?: SkullAtlas } = {},
): {
  fit(settings?: IHeadSculptSettings): IHeadSculptFrame;
} {
  checkFaceTemplate(data);
  const { anchor, fit: m } = data;
  const linear = new Matrix3().set(
    headIndex(m, 0),
    headIndex(m, 1),
    headIndex(m, 2),
    headIndex(m, 4),
    headIndex(m, 5),
    headIndex(m, 6),
    headIndex(m, 8),
    headIndex(m, 9),
    headIndex(m, 10),
  );
  if (!Number.isFinite(linear.determinant()) || Math.abs(linear.determinant()) < 1e-9)
    throw new Error("Singular FACE bind transform");
  const relief = createRelief(data);
  const jaw = jawFit(data, anchor);
  const support = createSupport(data, anchor);
  const anatomy = createAnatomy(data, anchor);
  const rig = data.rig && createRig({ ...data, ...data.rig }, anchor);
  const tissue = options.skullAtlas && createHeadTissue(data, options.skullAtlas);
  const recruit = !tissue && rig && browMechanics(data, rig, toTemplate);
  const ocular = ocularFit(data, anchor);
  const precision = precisionLayer(data, anchor);
  const neck = neckBlend(anchor);
  const smooth = smoothingLayer(data, anchor, data.triangles);

  function toTemplate(native: Float32Array): Float32Array {
    const out = new Float32Array(native.length);
    for (let i = 0; i < out.length; i += 3) {
      const skin = i < 3 * HEAD;
      const w = skin ? headIndex(data.mask, i / 3) : 1;
      const x = headIndex(native, i) - (skin ? headIndex(data.native, i) : 0);
      const y = headIndex(native, i + 1) - (skin ? headIndex(data.native, i + 1) : 0);
      const z = headIndex(native, i + 2) - (skin ? headIndex(data.native, i + 2) : 0);
      for (let axis = 0; axis < 3; axis++) {
        const j = axis * 4;
        out[i + axis] =
          (skin ? headIndex(anchor, i + axis) : 0) +
          0.01 *
            w *
            (headIndex(m, j) * x +
              headIndex(m, j + 1) * y +
              headIndex(m, j + 2) * z +
              (skin ? 0 : headIndex(m, j + 3)));
      }
    }
    return out;
  }

  function fit(settings: IHeadSculptSettings = {}): IHeadSculptFrame {
    const {
      patches = {},
      headScale = 1,
      anatomy: controls,
      expressions,
      muscles,
      smoothing,
      lashes = 0,
    } = settings;
    if (muscles && !tissue && !rig && Object.values(muscles).some((value) => value > 0)) {
      throw new Error("FACE muscle posing requires an expression rig or skull atlas");
    }
    if (!Number.isInteger(lashes) || lashes < 0 || lashes > (data.lashModesScale?.length ?? 0)) {
      throw new Error("Unknown FACE lash variant");
    }
    const raw = new Float32Array(263);
    const authored = new Set<number>();
    for (const [i, name] of data.raw.entries()) {
      const value = expressions?.[name] ?? 0;
      if (!Number.isFinite(value)) throw new Error("Invalid FACE expression");
      raw[i] = Math.min(1, Math.max(0, value));
      if (expressions && Object.hasOwn(expressions, name)) authored.add(i);
    }
    const pinIds = new Set(settings.pins);
    const precisionIds = new Set<number>();
    if (settings.precision?.strength !== 0)
      for (const id of Object.keys(settings.precision?.points ?? {})) {
        precisionIds.add(Number(id));
        pinIds.add(Number(id));
      }
    const shape = shapeDelta(data, patches, headScale);
    const shaped = anatomy(support(jaw(relief(shape, settings), controls), controls), controls);
    const socket = ocular(rig ? rig.browRest(shaped, controls) : shaped, controls);
    const finish = (delta: Float32Array) => {
      const pinned = precision(delta, settings.precision);
      const blended = neck(pinned, settings.neckInfluence);
      if (pinned !== blended)
        for (const id of precisionIds) {
          const i = (JOINTS + id) * 3;
          blended.set(pinned.subarray(i, i + 3), i);
        }
      return smooth(blended, smoothing, pinIds);
    };
    const restDelta = finish(socket.rest);
    const openDelta = socket.open === socket.rest ? restDelta : finish(socket.open);
    let poseDelta = openDelta;
    if (socket.mobile?.some(([, id]) => raw[id])) {
      const blink = socket.open.slice();
      for (const [i, id] of socket.mobile)
        for (let k = i; k < i + 3; k++) {
          blink[k] =
            headIndex(socket.open, k) +
            (headIndex(socket.rest, k) - headIndex(socket.open, k)) * (raw[id] ?? 0);
        }
      poseDelta = finish(blink);
    }
    const openNative = fitVariants(data, openDelta, lashes);
    const rest = toTemplate(fitVariants(data, restDelta, lashes));
    const open = toTemplate(openNative);
    const pose = poseDelta === openDelta ? openNative : fitVariants(data, poseDelta, lashes);
    if (recruit) recruit(muscles, raw, pose, poseDelta, authored);
    const positions = toTemplate(
      rig ? rig(pose, poseDelta, raw, undefined, undefined, controls) : pose,
    );
    return {
      stages,
      open,
      rest,
      positions: tissue && muscles ? tissue.deform(open, positions, muscles) : positions,
      jointDeltas: openDelta.slice(0, JOINTS * 3),
    };
  }
  return { fit };
}
export {
  createHeadDmt,
  type HeadEdit,
  type IHeadGesture,
  type IHeadMarker,
  type IHeadMarkerOptions,
} from "./dmt.js";
export { createHeadPicker } from "./picking.js";
export { browMuscles } from "./brow-muscles.js";
export {
  type ISkullMesh,
  readSkullAtlas,
  type SkullAtlas,
  validateSkullMesh,
} from "./tissue/atlas.js";
export { createHeadTissue } from "./tissue/index.js";
export {
  createHeadCoupling,
  type IHeadCouplingBody,
  type IHeadCouplingTopology,
} from "./coupling.js";
export type { HeadRatios } from "./balance/geometry.js";
export {
  balanceHeadProportions,
  type IHeadBalanceOptions,
  type IHeadBalanceResult,
} from "./balance/rf.js";
