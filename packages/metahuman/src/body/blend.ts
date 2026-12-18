export interface IBodyBlendMask {
  readonly name: string;
  readonly vertices: Uint16Array;
  readonly weights: Float32Array;
  readonly shape: readonly number[];
  readonly skeleton: readonly number[];
  readonly joints: readonly number[];
}

export interface IBodyResiduals {
  /** Legacy DLT1 offsets in centimetres. */
  readonly vertices: Float32Array;
  readonly joints: Float32Array;
  readonly seam: Float32Array;
}

export interface IBodyBindOffsets {
  readonly scale?: number;
  readonly residuals?: IBodyResiduals;
}

export interface IBodyDonorState extends IBodyBindOffsets {
  readonly positions: Float32Array;
  readonly joints: Float32Array;
  readonly channels: Float32Array;
  readonly attachments?: Readonly<Record<string, Float32Array>>;
}

export interface IBodyDonor {
  readonly state: IBodyDonorState;
  readonly weight: number;
}

export interface IBodyBlendOptions {
  readonly mode?: "Both" | "Shape" | "Skeleton";
  readonly regions?: readonly string[];
  readonly symmetry?: boolean;
  /** Re-evaluate mixed channels and residuals on the compatible body basis. */
  readonly evaluateBind?: (
    channels: Float32Array,
    offsets: IBodyBindOffsets,
  ) => Pick<IBodyDonorState, "positions" | "joints">;
}

export interface IBodySnapshotLayout {
  readonly vertexCount: number;
  readonly jointCount: number;
  readonly guiCount: number;
  readonly channelCount: number;
}

export interface IBodySnapshot extends IBodyDonorState {
  readonly rotations: Float32Array;
  readonly gui: Float32Array;
}

function readFloatBlock(view: DataView, offset: number, count: number) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = view.getFloat32(offset + 4 * i, true);
  if (!out.every(Number.isFinite)) throw new RangeError("Non-finite body archive value");
  return out;
}
function checkIndices(value: unknown): readonly number[] {
  if (!Array.isArray(value) || value.some((i) => !Number.isInteger(i) || i < 0))
    throw new RangeError("Invalid MIX1 region indices");
  return value;
}

/**
 * Decode the 27 signed-order MIX1 region masks and their raw-channel and joint selectors.
 * @situation Import locally staged body blend masks for regional donor mixing.
 * @requires npm i @threenative/metahuman
 * @example const masks = readBodyBlendMasks(mixBytes, topology.vertexCount);
 */
export function readBodyBlendMasks(bytes: Uint8Array, vertexCount: number): IBodyBlendMask[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 12 || view.getUint32(0) !== 0x4d495831)
    throw new RangeError("Invalid MIX1 magic");
  const size = view.getUint32(4, true);
  const count = view.getUint32(8, true);
  const start = 12 + Math.ceil(size / 4) * 4;
  if (size > 1_000_000 || start + 6 * count !== view.byteLength)
    throw new RangeError("Invalid MIX1 length");
  const table: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(12, 12 + size)),
  );
  if (
    !table ||
    typeof table !== "object" ||
    Array.isArray(table) ||
    Object.keys(table).length !== 27
  ) {
    throw new RangeError("Expected 27 MIX1 regions");
  }
  const weights = readFloatBlock(view, start, count);
  const ids = new Uint16Array(count);
  for (let i = 0; i < count; i++) ids[i] = view.getUint16(start + 4 * count + 2 * i, true);
  if (weights.some((w) => w < 0 || w > 1) || ids.some((i) => i >= vertexCount))
    throw new RangeError("Invalid MIX1 mask value");
  return Object.entries(table).map(
    ([name, row]: [
      string,
      { offset: number; count: number; shape: unknown; skeleton: unknown; joints?: unknown },
    ]) => {
      if (
        !row ||
        !Number.isInteger(row.offset) ||
        !Number.isInteger(row.count) ||
        row.offset < 0 ||
        row.count < 1 ||
        row.offset + row.count > count
      )
        throw new RangeError(`Invalid MIX1 region ${name}`);
      const { offset, count: length } = row;
      return {
        name,
        vertices: ids.slice(offset, offset + length),
        weights: weights.slice(offset, offset + length),
        shape: checkIndices(row.shape),
        skeleton: checkIndices(row.skeleton),
        joints: checkIndices(row.joints ?? []),
      };
    },
  );
}

/**
 * Read the mixed-unit UEB1 snapshot. Positions and joints are converted from centimetres into metres.
 * @situation Use a locally supplied UEB1 body snapshot as a regional donor.
 * @requires npm i @threenative/metahuman
 * @override layout: use matching vertex, joint, GUI and raw-channel counts for a synthetic topology.
 * @example const donor = readBodySnapshot(snapshotBytes);
 */
export function readBodySnapshot(
  bytes: Uint8Array,
  layout: IBodySnapshotLayout = {
    vertexCount: 54412,
    jointCount: 342,
    guiCount: 580,
    channelCount: 429,
  },
): IBodySnapshot {
  const { vertexCount, jointCount, guiCount, channelCount } = layout;
  const length = 3 * vertexCount + 7 * jointCount + guiCount + channelCount;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    ![vertexCount, jointCount, guiCount, channelCount].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    length === 0 ||
    view.byteLength !== 4 + 4 * length ||
    view.getUint32(0) !== 0x55454231
  )
    throw new RangeError("Invalid UEB1 snapshot");
  const values = readFloatBlock(view, 4, length);
  let i = 0;
  const take = (n: number) => {
    const start = i;
    i += n;
    return values.slice(start, i);
  };
  return {
    positions: take(3 * vertexCount).map((v) => v * 0.01),
    joints: take(3 * jointCount).map((v) => v * 0.01),
    rotations: take(4 * jointCount),
    gui: take(guiCount),
    channels: take(channelCount),
  };
}

/**
 * Decode DLT1 vertex and joint residuals and its optional full-topology seam field.
 * @situation Restore locally supplied body donor residuals after evaluating the blended raw channels.
 * @requires npm i @threenative/metahuman
 * @example const residuals = readBodyResiduals(deltaBytes, topology.vertexCount, 342);
 */
export function readBodyResiduals(
  bytes: Uint8Array,
  vertexCount: number,
  jointCount: number,
): IBodyResiduals {
  const v = vertexCount * 3;
  const j = jointCount * 3;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = (view.byteLength - 4) / 4;
  if (
    !Number.isSafeInteger(vertexCount) ||
    vertexCount <= 0 ||
    !Number.isSafeInteger(jointCount) ||
    jointCount < 0 ||
    (count !== v + j && count !== 2 * v + j) ||
    view.getUint32(0) !== 0x444c5431
  )
    throw new RangeError("Invalid DLT1 residuals");
  const values = readFloatBlock(view, 4, count);
  return {
    vertices: values.slice(0, v),
    joints: values.slice(v, v + j),
    seam: values.slice(v + j),
  };
}

const groups: Readonly<Record<string, RegExp>> = {
  Torso: /^(back|gluteus|groin|pelvis|shoulders|spine_03|spine_04)$/,
  Arms: /^(bicep|elbow|forearm|hand|wrist)_[lr]$/,
  Legs: /^(calf|foot|knee|thigh)_[lr]$/,
  Neck: /^(neck_01|head)$/,
};

const f = Math.fround;
const lerp = (v: number, t: number, alpha: number) => f(v + f(f(alpha) * f(t - v)));

function validateState(state: IBodyDonorState, base: IBodyDonorState) {
  for (const key of ["positions", "joints", "channels"] as const) {
    if (state[key].length !== base[key].length || !state[key].every(Number.isFinite))
      throw new RangeError("Incompatible body donor fields");
  }
  if (state.scale !== undefined && (!Number.isFinite(state.scale) || state.scale <= 0))
    throw new RangeError("Invalid body donor scale");
  const d = state.residuals;
  if (
    d &&
    (d.vertices.length !== base.positions.length ||
      d.joints.length !== base.joints.length ||
      (d.seam.length !== 0 && d.seam.length !== base.positions.length) ||
      ![d.vertices, d.joints, d.seam].every((a) => a.every(Number.isFinite)))
  )
    throw new RangeError("Invalid body donor residuals");
}

/**
 * Blend up to three donors in order, using MIX1 surface and skeleton masks.
 * @situation Borrow local proportions or shape details from multiple compatible character donors.
 * @requires npm i @threenative/metahuman
 * @override options.mode: select Shape or Skeleton in place of Both. options.regions: name specific regions or groups.
 * @constraint Donors must share the base's welded vertex, joint and channel ordering.
 * @example const body = blendBodyRegions(base, [{ state: donor, weight: 0.4 }], masks, { regions: ["Arms"] });
 */
export function blendBodyRegions(
  base: IBodyDonorState,
  donors: readonly IBodyDonor[],
  masks: readonly IBodyBlendMask[],
  { mode = "Both", regions = ["Whole"], symmetry = true, evaluateBind }: IBodyBlendOptions = {},
): IBodyDonorState {
  const byName = new Map(masks.map((mask) => [mask.name, mask]));
  if (
    masks.length !== 27 ||
    byName.size !== 27 ||
    donors.length > 3 ||
    !["Both", "Shape", "Skeleton"].includes(mode) ||
    base.positions.length % 3 ||
    base.joints.length % 3
  )
    throw new RangeError("Invalid regional body blend");
  validateState(base, base);
  for (const { state, weight } of donors) {
    if (!Number.isFinite(weight) || weight < 0 || weight > 1)
      throw new RangeError("Invalid body donor weight");
    validateState(state, base);
  }
  const whole = regions.includes("Whole");
  const chosen = new Set<string>();
  for (const name of regions) {
    if (name === "Whole") continue;
    if (Object.hasOwn(groups, name)) {
      for (const part of masks) if (groups[name]?.test(part.name)) chosen.add(part.name);
      continue;
    }
    if (!byName.has(name)) throw new RangeError(`Unknown body blend region ${name}`);
    chosen.add(name);
    if (symmetry && /_[lr]$/.test(name))
      chosen.add(name.slice(0, -1) + (name.endsWith("_l") ? "r" : "l"));
  }
  const shape = mode !== "Skeleton";
  const skeleton = mode !== "Shape";
  const positions = base.positions.slice();
  const joints = base.joints.slice();
  const channels = base.channels.slice();
  const vertexWeights = new Float32Array(positions.length / 3);
  const jointWeights = new Uint8Array(joints.length / 3);
  const selected = masks.filter((m) => whole || chosen.has(m.name));
  const active = donors.filter((row) => row.weight > 0);
  const attachments = Object.fromEntries(
    Object.entries(base.attachments ?? {}).map(([key, value]) => [key, value.slice()]),
  );
  const hasResidual = Boolean(base.residuals || active.some((row) => row.state.residuals));
  const residuals = hasResidual
    ? {
        vertices: base.residuals?.vertices.slice() ?? new Float32Array(positions.length),
        joints: base.residuals?.joints.slice() ?? new Float32Array(joints.length),
        seam:
          active.some((row) => row.state.residuals?.seam.length) || base.residuals?.seam.length
            ? base.residuals?.seam.length
              ? base.residuals.seam.slice()
              : new Float32Array(positions.length)
            : new Float32Array(0),
      }
    : undefined;
  let scale = base.scale ?? 1;
  const activeChannels = new Set<number>();
  const blendHead = shape && selected.some((mask) => mask.name === "head");
  for (const mask of selected) {
    if (
      mask.vertices.length !== mask.weights.length ||
      mask.vertices.some((i) => i >= vertexWeights.length) ||
      mask.weights.some((w) => !Number.isFinite(w) || w < 0 || w > 1) ||
      mask.joints.some((i) => !Number.isInteger(i) || i < 0 || i >= jointWeights.length) ||
      [...mask.shape, ...mask.skeleton].some(
        (i) => !Number.isInteger(i) || i < 0 || i >= channels.length,
      )
    ) {
      throw new RangeError(`Invalid body blend mask ${mask.name}`);
    }
    if (shape)
      mask.vertices.forEach((id, i) => {
        vertexWeights[id] = Math.max(vertexWeights[id] as number, mask.weights[i] as number);
      });
    if (shape) for (const channel of mask.shape) activeChannels.add(channel);
    if (skeleton) {
      for (const channel of mask.skeleton) activeChannels.add(channel);
      for (const joint of mask.joints) jointWeights[joint] = 1;
    }
  }
  // Overlapping regions select one influence per vertex and channel for each donor.
  for (const { state, weight } of active) {
    for (const i of activeChannels) {
      channels[i] = lerp(channels[i] as number, state.channels[i] as number, weight);
    }
    if (shape) {
      for (let i = 0; i < positions.length; i++) {
        const mask = vertexWeights[Math.floor(i / 3)] as number;
        if (!mask) continue;
        const alpha = f(weight * mask);
        positions[i] = lerp(positions[i] as number, state.positions[i] as number, alpha);
        if (residuals) {
          residuals.vertices[i] = lerp(
            residuals.vertices[i] as number,
            state.residuals?.vertices[i] ?? 0,
            alpha,
          );
          if (residuals.seam.length) {
            residuals.seam[i] = lerp(
              residuals.seam[i] as number,
              state.residuals?.seam[i] ?? 0,
              alpha,
            );
          }
        }
      }
    }
    if (skeleton) {
      for (let i = 0; i < joints.length; i++) {
        if (!whole && !jointWeights[Math.floor(i / 3)]) continue;
        joints[i] = lerp(joints[i] as number, state.joints[i] as number, weight);
        if (residuals) {
          residuals.joints[i] = lerp(
            residuals.joints[i] as number,
            state.residuals?.joints[i] ?? 0,
            weight,
          );
        }
      }
      if (whole) scale = lerp(scale, state.scale ?? 1, weight);
    }
    if (blendHead) {
      for (const [key, values] of Object.entries(attachments)) {
        const target = state.attachments?.[key];
        if (!target) continue;
        if (target.length !== values.length || !target.every(Number.isFinite))
          throw new RangeError("Invalid donor attachment");
        for (let i = 0; i < target.length; i++)
          values[i] = lerp(values[i] as number, target[i] as number, weight);
      }
    }
  }
  const bind = evaluateBind?.(channels, { scale, residuals });
  const result = {
    positions: bind?.positions ?? positions,
    joints: bind?.joints ?? joints,
    channels,
    scale,
    residuals,
    attachments,
  };
  if (bind) validateState(result, base);
  return result;
}
