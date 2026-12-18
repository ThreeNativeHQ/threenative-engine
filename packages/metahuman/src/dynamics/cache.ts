import { Inflate, deflateSync } from "fflate";
import { normals } from "../dna/mesh.js";
import type { IDynamicsFrame, IDynamicsSurface } from "./engine.js";
import { type IDynamicsMesh, finishPatch, patchLayout, patchWeights } from "./refine.js";
const magic = 0x32444855;
const header = 32;
function signature(model: IDynamicsMesh) {
  let hash = 2166136261;
  for (const x of model.positions) hash = Math.imul(hash ^ Math.round(x * 100000), 16777619);
  return hash >>> 0;
}
function validTiming(fps: number, frames: number) {
  return Number.isInteger(fps) && fps >= 1 && fps <= 240 && frames >= 1 && frames <= 100000;
}
export function captureFrame(
  frame: IDynamicsFrame & Pick<IDynamicsSurface, "refinement">,
  mesh: IDynamicsMesh,
  jointCount: number,
) {
  const { joints, rotations, refinement } = frame;
  const positions = refinement?.positions ?? frame.positions;
  const offset = 16 + 4 * (joints.length + rotations.length);
  const base = mesh.positions.length / 3;
  if (
    joints.length !== jointCount * 3 ||
    rotations.length !== jointCount * 4 ||
    frame.positions.length !== mesh.positions.length ||
    positions.length % 3 ||
    (refinement && (refinement.mask.length !== base || positions.length < base * 3))
  ) {
    throw new RangeError("Motion cache frame layout changed");
  }
  const raw = new Uint8Array(offset + positions.length * 2 + (refinement ? base : 0));
  const view = new DataView(raw.buffer);
  const origin = [joints[3] ?? 0, joints[4] ?? 0, joints[5] ?? 0];
  for (const [i, value] of [...origin, 0, ...joints, ...rotations].entries()) {
    if (!Number.isFinite(value)) throw new RangeError("Invalid motion cache pose");
    view.setFloat32(i * 4, value, true);
  }
  let peak = 1;
  for (let i = 0; i < positions.length; i++)
    peak = Math.max(peak, Math.abs((positions[i] as number) - (origin[i % 3] as number)));
  if (!Number.isFinite(peak)) throw new RangeError("Invalid motion cache surface");
  const scale = Math.fround(peak / 32766);
  view.setFloat32(12, scale, true);
  for (let i = 0; i < positions.length; i++)
    view.setInt16(
      offset + i * 2,
      Math.round(((positions[i] as number) - (origin[i % 3] as number)) / scale),
      true,
    );
  if (refinement) {
    for (let i = 0; i < base; i++) {
      if (refinement.mask[i])
        raw[offset + positions.length * 2 + i] =
          1 + Math.round(254 * (refinement.weights[i] as number));
    }
  }
  return { bytes: deflateSync(raw, { level: 1 }), size: raw.length };
}
export function packFrames(
  mesh: IDynamicsMesh,
  jointCount: number,
  blocks: readonly ReturnType<typeof captureFrame>[],
  fps: number,
) {
  const frames = blocks.length;
  const table = header + 4 * (2 * frames + 1);
  const total = blocks.reduce((length, block) => length + block.bytes.length, table);
  if (!validTiming(fps, frames) || total > 0xffffffff)
    throw new RangeError("Invalid motion cache size or timing");
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  [magic, signature(mesh), mesh.positions.length, 3 * jointCount, frames, fps].forEach((value, i) =>
    view.setUint32(4 * i, value, true),
  );
  let offset = table;
  blocks.forEach((block, i) => {
    view.setUint32(header + i * 4, offset, true);
    view.setUint32(header + 4 * (frames + 1 + i), block.size, true);
    bytes.set(block.bytes, offset);
    offset += block.bytes.length;
  });
  view.setUint32(header + 4 * frames, offset, true);
  return bytes;
}
function inflateFrame(block: Uint8Array, size: number) {
  const raw = new Uint8Array(size);
  let offset = 0;
  const decoder = new Inflate((chunk) => {
    if (offset + chunk.length > size) throw new RangeError("Invalid motion cache frame size");
    raw.set(chunk, offset);
    offset += chunk.length;
  });
  for (let start = 0; start < block.length; start += 1024) {
    decoder.push(block.subarray(start, start + 1024), start + 1024 >= block.length);
  }
  if (offset !== size) throw new RangeError("Truncated motion cache frame");
  return new DataView(raw.buffer);
}
/**
 * Read a little-endian v2 motion cache for the same fitted body.
 * @situation Replay quantized fixed-rate body motion and viewport detail without running the solvers.
 * @requires npm i @threenative/metahuman
 * @example const playback = openBake(bytes, weldedMesh, jointCount); const frame = playback.sample(0.5);
 */
export function openBake(bytes: Uint8Array, mesh: IDynamicsMesh, jointCount: number) {
  if (
    bytes.length < header ||
    !Number.isSafeInteger(jointCount) ||
    jointCount < 0 ||
    mesh.positions.length % 3
  ) {
    throw new RangeError("Invalid motion cache layout");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = mesh.positions.length;
  const base = n / 3;
  const joints = jointCount * 3;
  const rotations = jointCount * 4;
  if (
    view.getUint32(0, true) !== magic ||
    view.getUint32(4, true) !== signature(mesh) ||
    view.getUint32(8, true) !== n ||
    view.getUint32(12, true) !== joints
  ) {
    throw new RangeError("Motion cache requires its original fitted body and rig");
  }
  const frames = view.getUint32(16, true);
  const fps = view.getUint32(20, true);
  const table = header + 4 * (2 * frames + 1);
  if (!validTiming(fps, frames) || bytes.length < table || view.getUint32(header, true) !== table) {
    throw new RangeError("Invalid motion cache timing or index");
  }
  const offset = 16 + 4 * (joints + rotations);
  const minimum = offset + 2 * n;
  const maximum = minimum + base + (90 * mesh.triangles.length) / 3;
  const offsets = new Uint32Array(frames + 1);
  const sizes = new Uint32Array(frames);
  for (let i = 0; i <= frames; i++) {
    offsets[i] = view.getUint32(header + 4 * i, true);
    if (
      (offsets[i] as number) > bytes.length ||
      (i > 0 && (offsets[i] as number) <= (offsets[i - 1] as number))
    )
      throw new RangeError("Invalid motion cache index");
    if (i === frames) break;
    sizes[i] = view.getUint32(header + 4 * (frames + 1 + i), true);
    if ((sizes[i] as number) < minimum || (sizes[i] as number) > maximum)
      throw new RangeError("Invalid motion cache frame size");
  }
  if (offsets[frames] !== bytes.length) throw new RangeError("Motion cache length mismatch");
  function sample(time: number): IDynamicsSurface {
    if (!Number.isFinite(time)) throw new RangeError("Invalid motion cache sample time");
    const i = Math.max(0, Math.min(frames - 1, Math.round(time * fps)));
    const size = sizes[i] as number;
    const raw = inflateFrame(bytes.subarray(offsets[i], offsets[i + 1]), size);
    const f = (k: number) => raw.getFloat32(k * 4, true);
    const origin = [f(0), f(1), f(2)];
    const scale = f(3);
    const positionsSize = size === minimum ? n : (size - offset - base) / 2;
    if (
      ![...origin, scale].every(Number.isFinite) ||
      scale <= 0 ||
      positionsSize < n ||
      positionsSize % 3
    ) {
      throw new RangeError("Invalid motion cache samples");
    }
    const j = Float32Array.from({ length: joints }, (_, k) => f(4 + k));
    const r = Float32Array.from({ length: rotations }, (_, k) => f(4 + joints + k));
    if (!j.every(Number.isFinite) || !r.every(Number.isFinite))
      throw new RangeError("Invalid cached pose");
    const all = Float32Array.from(
      { length: positionsSize },
      (_, k) => raw.getInt16(offset + k * 2, true) * scale + (origin[k % 3] as number),
    );
    if (!all.every(Number.isFinite)) throw new RangeError("Invalid cached geometry");
    const positions = all.slice(0, n);
    const normal = normals(positions, mesh.triangles);
    if (size === minimum) return { positions, normals: normal, joints: j, rotations: r };
    const detail = new Uint8Array(raw.buffer, size - base, base);
    const mask = Uint8Array.from(detail, (value) => Number(value !== 0));
    let layout = patchLayout(mesh.triangles, mask, 2);
    const matches = () => 3 * (base + layout.parents.length / 2) === positionsSize;
    if (!matches()) layout = patchLayout(mesh.triangles, mask, 1);
    if (!matches()) throw new RangeError("Invalid cached viewport topology");
    const weights = patchWeights(
      Float32Array.from(detail, (value) => (value ? (value - 1) / 254 : 0)),
      layout.parents,
    );
    const refinement = finishPatch(layout, all, weights, mask, normal);
    return { positions, normals: normal, joints: j, rotations: r, refinement };
  }
  return { fps, frames, length: (frames - 1) / fps, sample };
}
