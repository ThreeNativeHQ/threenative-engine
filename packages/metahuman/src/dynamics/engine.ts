import { Vector3 } from "three";
import { normals, smooth, topology } from "../dna/mesh.js";
import { type IAirToePose, airToes } from "./air-toes.js";
import { type IFingerPad, handContact } from "./contact.js";
import { type IElasticBand, createLoadFields } from "./loads.js";
import { type IGripLoad, type ITearLoad, createGripLoads } from "./local-loads.js";
import {
  type IContactPatch,
  type IDynamicsMesh,
  finishPatch,
  patchLayout,
  patchWeights,
  reconstruct,
} from "./refine.js";
export interface IDynamicsFrame {
  readonly positions: Float32Array;
  readonly joints: Float32Array;
  readonly rotations: Float32Array;
}
export interface IDynamicsSurface extends IDynamicsFrame {
  readonly normals: Float32Array;
  readonly refinement?: IContactPatch;
}
export interface IDynamicsLoads {
  readonly loads?: Readonly<Record<string, number>>;
  readonly contact?: (band: string, vertex: number) => number;
  readonly softness?: number;
  readonly pads?: readonly IFingerPad[];
  readonly grips?: readonly IGripLoad[];
  readonly tears?: readonly ITearLoad[];
  readonly feet?: readonly IAirToePose[];
}
interface IDynamicsSnapshot {
  readonly time: number;
  readonly responses: readonly Float32Array[];
  readonly grip: ReturnType<ReturnType<typeof createGripLoads>["snapshot"]>;
}
function midpoints(base: Float32Array, parents: Uint32Array, stride: number) {
  const result = new Float32Array(base.length + (parents.length / 2) * stride);
  result.set(base);
  for (let i = base.length, j = 0; j < parents.length; i += stride, j += 2) {
    const a = stride * (parents[j] as number);
    const b = stride * (parents[j + 1] as number);
    for (let c = 0; c < stride; c++)
      result[i + c] = 0.5 * ((result[a + c] as number) + (result[b + c] as number));
  }
  return result;
}
/**
 * Apply garment pressure and local loads to welded body frames in metres.
 * @situation Indent a body under drafted elastic bands and render an adaptive contact patch.
 * @requires npm i @threenative/metahuman
 * @example const dynamics = createDynamics(weldedMesh, [waistband]); dynamics.step(frame, { loads: { waist: 1 } }, 0);
 */
export function createDynamics(
  mesh: IDynamicsMesh,
  bands: readonly IElasticBand[],
  levels: 1 | 2 = 2,
) {
  if (
    ![1, 2].includes(levels) ||
    mesh.positions.length % 3 ||
    mesh.triangles.length % 3 ||
    !mesh.positions.every(Number.isFinite)
  ) {
    throw new RangeError("Invalid dynamics mesh");
  }
  const rest = mesh.positions.slice();
  const triangles = mesh.triangles.slice();
  const count = rest.length / 3;
  const fields = createLoadFields(rest, topology(count, triangles), bands);
  const grip = createGripLoads();
  const responses = fields.map(() => new Float32Array(count));
  let last = Number.NaN;
  let layout: ReturnType<typeof patchLayout> | undefined;
  let lastMask: Uint8Array | undefined;
  let refinedRest: Float32Array | undefined;
  function restore(state: IDynamicsSnapshot | null) {
    last = state?.time ?? Number.NaN;
    responses.forEach((values, i) => {
      if (state) values.set(state.responses[i] as (typeof state.responses)[number]);
      else values.fill(0);
    });
    grip.restore(state?.grip);
  }
  function step(frame: IDynamicsFrame, input: IDynamicsLoads, time: number): IDynamicsSurface {
    const softness = input.softness ?? 1;
    if (
      frame.positions.length !== rest.length ||
      !frame.positions.every(Number.isFinite) ||
      !Number.isFinite(time) ||
      !Number.isFinite(softness) ||
      softness < 0 ||
      softness > 1
    ) {
      throw new RangeError("Invalid dynamics frame");
    }
    if (time < last) restore(null);
    const dt = Number.isFinite(last) ? time - last : 1 / 60;
    last = time;
    const weights = new Float32Array(count);
    const positions = frame.positions.slice();
    const tears = input.tears ?? [];
    for (const tear of tears) {
      if (
        ![...tear.center.toArray(), tear.rise, tear.radius].every(Number.isFinite) ||
        tear.rise < 0 ||
        tear.radius <= 0
      ) {
        throw new RangeError("Invalid tear relief");
      }
    }
    airToes(positions, input.feet ?? [], weights);
    handContact(positions, input.pads ?? [], softness, weights);
    grip.step(input.grips ?? [], Math.min(dt, 0.05), softness);
    const layers = fields.flatMap((band, index) => {
      const load =
        input.loads && Object.hasOwn(input.loads, band.id) ? (input.loads[band.id] as number) : 0;
      if (!Number.isFinite(load) || load < 0) throw new RangeError("Invalid elastic band load");
      const response = responses[index] as (typeof responses)[number];
      const depth = Math.min(0.015, band.limit * -Math.expm1(-12 * load * softness));
      const decay = band.recovery ? Math.exp((-Math.log(100) * dt * 1000) / band.recovery) : 0;
      let active = false;
      for (const { vertex, d } of band.points) {
        const touch = input.contact?.(band.id, vertex) ?? 1;
        if (!Number.isFinite(touch) || touch < 0 || touch > 1)
          throw new RangeError("Invalid elastic band contact");
        const target = depth * touch;
        const next = target + Math.max(0, (response[vertex] as number) - target) * decay;
        response[vertex] = next > 1e-7 ? next : 0;
        if (response[vertex]) {
          active = true;
          weights[vertex] = Math.max(
            weights[vertex] as number,
            1 - smooth(band.radius, band.radius + 0.024, d),
          );
        }
      }
      return active ? [{ band, response }] : [];
    });
    const point = new Vector3();
    for (let i = 0; i < count && tears.length; i++) {
      point.fromArray(rest, 3 * i);
      for (const tear of tears) if (point.distanceTo(tear.center) < tear.radius) weights[i] = 1;
    }
    const mask = Uint8Array.from(weights, (w) => Number(w > 0));
    if (!lastMask || mask.some((v, i) => v !== lastMask?.[i])) {
      lastMask = mask;
      layout = mask.includes(1) ? patchLayout(triangles, mask, levels) : undefined;
      refinedRest = layout && midpoints(rest, layout.parents, 3);
    }
    const normal = normals(positions, triangles);
    const blend = layout && patchWeights(weights, layout.parents);
    const high = layout && blend && reconstruct(layout, positions, normal, blend);
    const surface = high?.positions ?? positions;
    const surfaceNormals = high?.normals ?? normal;
    const reference = refinedRest ?? rest;
    const inset = new Float32Array(surface.length / 3);
    for (const { band, response } of layers) {
      const depth = layout ? midpoints(response, layout.parents, 1) : response;
      const edge =
        band.distances && (layout ? midpoints(band.distances, layout.parents, 1) : band.distances);
      for (let i = 0; i < depth.length; i++) {
        if (!depth[i]) continue;
        const d = edge?.[i] ?? Math.abs((reference[3 * i + 1] as number) - band.level);
        inset[i] = (inset[i] as number) + (depth[i] as number) * band.deformation(d);
      }
    }
    const motion = new Vector3();
    for (let i = 0; i < inset.length; i++) {
      const k = 3 * i;
      point.fromArray(reference, k);
      let rise = 0;
      for (const tear of tears) {
        rise = Math.max(
          rise,
          softness * tear.rise * (1 - smooth(0, 1, point.distanceTo(tear.center) / tear.radius)),
        );
      }
      const amount = rise - Math.min(0.015, Math.max(-0.008, inset[i] as number));
      grip.sample(point, motion);
      for (let c = 0; c < 3; c++)
        surface[k + c] =
          (surface[k + c] as number) +
          (amount * (surfaceNormals[k + c] as number) + motion.getComponent(c));
    }
    if (high) positions.set(high.positions.subarray(0, positions.length));
    normals(positions, triangles, normal);
    const refinement =
      layout && blend && high && finishPatch(layout, high.positions, blend, mask, normal);
    return { ...frame, positions, normals: normal, refinement };
  }
  return {
    step,
    snapshot: (): IDynamicsSnapshot | null =>
      Number.isFinite(last)
        ? { time: last, responses: responses.map((r) => r.slice()), grip: grip.snapshot() }
        : null,
    restore,
  };
}
