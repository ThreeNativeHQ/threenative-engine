import { MathUtils, Vector3 } from "three";
import type { IBodyTopology } from "../body/archive.js";
import { smooth } from "../dna/mesh.js";
import { type DigitAngles, digitAngles } from "./angles.js";
import { type IContactRay, plantarContact, toeContact } from "./contact.js";
import { type IExtremityControls, controlsFor } from "./controls.js";
import { type IDigitFrame, digitFrame, toeIndex } from "./digit-frame.js";
import { createLocalNormals } from "./local-normals.js";
import { nativeExtremityKernels } from "./native.js";
import { separateToes } from "./toe-spacing.js";

export interface IExtremityContact {
  readonly floor?: number;
  /** Heel, midfoot and ball weld IDs, in that order, for each foot. */
  readonly plantar?: {
    readonly left?: readonly Uint32Array[];
    readonly right?: readonly Uint32Array[];
  };
  readonly nailPins?: Uint8Array;
}

function deformRay(
  output: Float32Array,
  digit: IDigitFrame,
  settings: IExtremityControls,
  angles: DigitAngles,
  native: ReturnType<typeof nativeExtremityKernels>,
) {
  const { origin, forward, across, dorsal, length, stations } = digitFrame(digit);
  const { id, side } = digit;
  const s = controlsFor(settings, side, "shape");
  const c = controlsFor(settings, side, "pose");
  const shape = (key: string) => s?.[id + key] ?? 0;
  const control = (key: string) => c?.[key] ?? 0;
  const tag = side === "left" ? "_l" : "_r";
  const toe = toeIndex(id);
  const mirror = (side === "left" && toe < 0) || (side === "right" && toe >= 0) ? -1 : 1;
  const joint = (j: number) => angles[`${id}_0${j + 1}${tag}`] ?? ([0, 0, 0] as const);
  const dip =
    toe > 0
      ? MathUtils.degToRad(
          MathUtils.clamp(control(`${id}Dip`) + 0.17 * control("toeCurl"), -12, 34),
        )
      : 0;
  const lengthGain = 1 + 0.01 * shape("Length");
  const pivots = digit.joints.slice(0, -1).map((j) => {
    const delta = j.clone().sub(origin);
    return j.clone().addScaledVector(forward, delta.dot(forward) * (lengthGain - 1));
  });
  if (pivots[1])
    pivots[1].addScaledVector(
      forward,
      (toe >= 0 ? 0 : shape(id === "thumb" ? "IpPosition" : "PipPosition")) * 0.001,
    );
  if (pivots[2]) pivots[2].addScaledVector(forward, shape("DipPosition") * 0.001);
  if (toe > 0 && pivots.length === 2)
    pivots.push(
      (pivots[1] as Vector3)
        .clone()
        .lerp(
          (digit.joints.at(-1) as Vector3)
            .clone()
            .sub(origin)
            .multiplyScalar(lengthGain)
            .add(origin),
          0.52,
        ),
    );
  // Distal rotations run first so each proximal joint carries its descendants.
  const rotations = pivots.reverse().map((pivot, n) => {
    const j = pivots.length - 1 - n;
    const [roll, spread, flex] = joint(j);
    return {
      pivot,
      station: pivot.clone().sub(origin).dot(forward) / (length * lengthGain),
      roll: mirror * MathUtils.degToRad(roll),
      spread: mirror * MathUtils.degToRad(spread),
      flex: j === 2 && toe > 0 ? dip : MathUtils.degToRad(toe < 0 ? flex : -flex),
    };
  });
  const rotated = new Vector3();
  const p = new Vector3();
  const shaft = new Vector3();
  const offset = new Vector3();
  const thumbPlacement = s?.thumbPlacement ?? 0;
  const points = native ? new Float64Array(4 * digit.vertices.length) : undefined;
  const fan = MathUtils.degToRad(control("metatarsalFan")) * (toe - 2);
  const finish = (i: number, t: number, foldDepth: number) => {
    if (toe >= 0) {
      p.addScaledVector(across, mirror * Math.sin(fan) * t * length);
      p.addScaledVector(dorsal, foldDepth);
    }
    p.toArray(output, 3 * i);
  };
  const folds = points && toe >= 0 ? new Float64Array(digit.vertices.length) : undefined;
  for (const [n, i] of digit.vertices.entries()) {
    p.fromArray(output, 3 * i).sub(origin);
    const t = p.dot(forward) / length;
    let segment = 0;
    while (segment < stations.length - 2 && t > (stations[segment + 1] as number)) segment++;
    const fraction = MathUtils.clamp(
      (t - (stations[segment] as number)) /
        ((stations[segment + 1] as number) - (stations[segment] as number)),
      0,
      1,
    );
    shaft
      .copy(digit.joints[segment] as Vector3)
      .lerp(digit.joints[segment + 1] as Vector3, fraction)
      .sub(origin);
    offset.copy(p).sub(shaft);
    const jointFullness = smooth(0.2, 0, Math.abs(t - (stations[1] as number)));
    const distalFullness =
      stations.length > 3 ? smooth(0.17, 0, Math.abs(t - (stations[2] as number))) : 0;
    const tip = smooth(0.58, 0.99, t);
    const root = smooth(-0.18, 0.26, t);
    const width =
      shape("Width") +
      (1 - jointFullness) * shape("ShaftWidth") +
      jointFullness * shape("JointWidth") +
      distalFullness * shape("DistalJointWidth") +
      tip * (shape("PulpWidth") - shape("Taper"));
    p.addScaledVector(forward, p.dot(forward) * (lengthGain - 1));
    p.addScaledVector(
      across,
      0.01 * width * offset.dot(across) * root +
        0.001 *
          root *
          mirror *
          (shape("Offset") +
            tip * shape("PulpBias") * 0.04 +
            (id === "thumb" ? thumbPlacement : 0)),
    );
    p.addScaledVector(
      dorsal,
      offset.dot(dorsal) * 0.01 * (shape("Depth") - tip * shape("Taper")) * root +
        0.001 * (tip * -shape("Pad") + jointFullness * shape("JointHeight")) * root,
    );
    if (id === "thumb") p.addScaledVector(forward, 0.001 * (s?.thumbReach ?? 0) * root);
    p.applyAxisAngle(
      dorsal,
      mirror * MathUtils.degToRad(shape("Heading") + tip * shape("TipHeading")) * root,
    );
    p.add(origin);

    const foldDepth =
      -control("plantarFolds") *
      0.000006 *
      jointFullness *
      Math.max(0, -offset.dot(dorsal) / 0.004);
    if (points) {
      p.toArray(points, 4 * n);
      points[4 * n + 3] = t;
      if (folds) folds[n] = foldDepth;
      continue;
    }
    for (const [index, { pivot, station, roll, spread, flex }] of rotations.entries()) {
      const weight =
        index === rotations.length - 1 ? root : smooth(station - 0.12, station + 0.14, t);
      if (!weight) continue;
      rotated
        .copy(p)
        .sub(pivot)
        .applyAxisAngle(forward, roll * weight)
        .applyAxisAngle(dorsal, spread * weight)
        .applyAxisAngle(across, flex * weight);
      p.copy(rotated).add(pivot);
    }
    finish(i, t, foldDepth);
  }
  if (native && points && points.length) {
    const posed = new Float64Array(
      native.articulate(
        points,
        Float64Array.of(...forward.toArray(), ...dorsal.toArray(), ...across.toArray()),
        Float64Array.from(
          rotations.flatMap(({ pivot, station, roll, spread, flex }) => [
            ...pivot.toArray(),
            station,
            roll,
            spread,
            flex,
          ]),
        ),
      ),
    );
    for (const [n, i] of digit.vertices.entries()) {
      p.fromArray(posed, 3 * n);
      finish(i, points[4 * n + 3] as number, folds?.[n] ?? 0);
    }
  }
}

/**
 * Sculpt and articulate welded digit charts, then solve adjacent toe and plantar contact.
 * @requires npm i @threenative/metahuman
 * @situation Run digit sculpt on a body bind frame or contact on its posed frame.
 * @constraint Chart vertex IDs must refer to the welded FRMA or FMR1 topology.
 * @override contact: supply floor height, plantar zones, or fixed nail margins.
 * @example const feet = evaluateExtremities(topology, positions, charts, { toeCurl: 80 }, { floor: 0 });
 */
export function evaluateExtremities(
  topology: IBodyTopology,
  positions: Float32Array,
  digits: readonly IDigitFrame[],
  settings: IExtremityControls = {},
  contact: IExtremityContact | number = {},
  sourceNormals?: Float32Array,
) {
  const { floor, plantar, nailPins } = typeof contact === "number" ? { floor: contact } : contact;
  const { vertexCount, triangles } = topology;
  if (
    positions.length !== vertexCount * 3 ||
    !positions.every(Number.isFinite) ||
    (floor !== undefined && !Number.isFinite(floor)) ||
    (nailPins && nailPins.length !== vertexCount)
  )
    throw new RangeError("Invalid extremity frame");
  const native = nativeExtremityKernels();
  let result = positions.slice();
  let pressure = new Float32Array(vertexCount);
  const owners = new Int32Array(vertexCount).fill(-1);
  const angles = digitAngles(settings);
  const keys = new Set<string>();
  digits.forEach((digit, n) => {
    const key = digit.side + digit.id;
    if (keys.has(key)) throw new RangeError("Duplicate digit chart");
    keys.add(key);
    for (const i of digit.vertices) {
      if (i >= vertexCount || owners[i] !== -1)
        throw new RangeError("Overlapping or invalid digit chart");
      owners[i] = n;
    }
    deformRay(result, digit, settings, angles, native);
  });
  const faces = digits.map((): number[] => []);
  for (let f = 0; f < triangles.length; f += 3) {
    const a = triangles[f] as number;
    const b = triangles[f + 1] as number;
    const c = triangles[f + 2] as number;
    const digit = owners[a];
    if (digit !== undefined && digit >= 0 && digit === owners[b] && digit === owners[c])
      (faces[digit] as number[]).push(a, b, c);
  }
  const changed = new Set(digits.flatMap((digit) => Array.from(digit.vertices)));
  for (const side of ["left", "right"] as const) {
    const rays: (IContactRay | undefined)[] = Array.from({ length: 5 });
    const charts: (IDigitFrame | undefined)[] = Array.from({ length: 5 });
    digits.forEach((digit, i) => {
      const toe = toeIndex(digit.id);
      if (digit.side === side && toe >= 0) {
        charts[toe] = digit;
        rays[toe] = { vertices: digit.vertices, triangles: Uint32Array.from(faces[i] as number[]) };
      }
    });
    const pose = controlsFor(settings, side, "pose");
    const softness = (pose?.toeCompliance ?? 0) * 0.01;
    const shape = controlsFor(settings, side, "shape");
    const gather = 0.01 * Math.max(pose?.toeGather ?? 0, shape?.toePacking ?? 0);
    const spacing = 0.001 * (shape?.toeSpacing ?? 0);
    if (softness || gather || spacing || pose?.toeCurl)
      separateToes(result, charts, gather, spacing, nailPins);
    const empty = new Uint32Array(0);
    const pads = [...rays.map((ray) => ray?.vertices ?? empty), ...(plantar?.[side] ?? [])];
    if (pads.length > 8 || pads.some((ids) => ids.some((i) => i >= vertexCount)))
      throw new RangeError("Invalid plantar zones");
    for (const ids of pads) for (const i of ids) changed.add(i);
    const surfaces = rays.map((ray) => ray ?? { vertices: empty, triangles: empty });
    const load = 0.01 * (pose?.padCompression ?? 0);
    if (native && (floor !== undefined || softness)) {
      const lists = [...pads, ...surfaces.map((ray) => ray.triangles)];
      const groups = new Uint32Array(1 + lists.reduce((size, ids) => size + 1 + ids.length, 0));
      groups[0] = pads.length;
      let cursor = 1;
      for (const ids of lists) {
        groups[cursor++] = ids.length;
        groups.set(ids, cursor);
        cursor += ids.length;
      }
      ({ positions: result, pressure } = native.contact(
        result,
        pressure,
        groups,
        nailPins?.slice() ?? new Uint8Array(0),
        softness,
        load,
        floor,
      ));
    } else {
      if (floor !== undefined) {
        if (load) plantarContact(result, pads, load, floor, pressure);
        for (const ids of pads)
          for (const i of ids) result[3 * i + 1] = Math.max(floor, result[3 * i + 1] as number);
      }
      toeContact(result, surfaces, softness, floor, nailPins);
    }
  }
  return {
    positions: result,
    pressure,
    normals: sourceNormals
      ? createLocalNormals(vertexCount, triangles, changed)(result, sourceNormals)
      : undefined,
  };
}
