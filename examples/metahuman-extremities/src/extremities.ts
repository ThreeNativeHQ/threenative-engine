import {
  buildDorsalVeins,
  createExtremityViewport,
  createNailPlate,
  dorsalFootRelief,
  lateralFootRelief,
  nailBedLandmarks,
  nailFilmAttributes,
  nailPadContact,
  packExtremityAttributes,
  sampleDorsalVeins,
  toeOcclusion,
} from "@threenative/metahuman/extremities";
import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { TOE_CHAINS, buildFoot, tiptoe, tiptoeDirection } from "./foot.js";
import { HAND_CHAINS, type IDigitChain, buildHand } from "./hand.js";
import { type Vec, add, cross, dot, scale, sub, unit } from "./sdf.js";

// Builds the close-up hand and foot: generated skin, tendon and ankle relief, the tiptoe pose,
// plantar floor contact, ten raised nail plates on the posed skin, viewport-only nail-seat and toe
// rounding, and the packed shading fields the editable extremities.ts graph reads.

/** Hand chart origin in world metres; |x| >= 0.22 and y >= 0.45 select the hand channels. */
export const HAND_ORIGIN: Vec = [0.35, 0.62, 0];
const FOOT_LAYOUT = 1;
const SINK_MM = 1.8;
// This generated skin is faceted at 0.7-0.78 mm. A plate 12 % narrower than the anatomical bed
// keeps its rim on the dorsal crown, where the zero-overlap seat stays within 0.10 mm.
const NAIL_WIDTH = 0.88;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const read = (a: ArrayLike<number>, i: number): Vec => [
  a[3 * i] as number,
  a[3 * i + 1] as number,
  a[3 * i + 2] as number,
];
const isHand = (p: Vec) => p[1] >= 0.45 && Math.abs(p[0]) >= 0.22;
/** Squared distance from vertex `i` of a packed array to `q`, without allocating. */
function distance2(a: ArrayLike<number>, i: number, q: Vec) {
  const x = (a[3 * i] as number) - q[0];
  const y = (a[3 * i + 1] as number) - q[1];
  const z = (a[3 * i + 2] as number) - q[2];
  return x * x + y * y + z * z;
}

function vertexNormals(positions: Float32Array, triangles: Uint32Array) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(triangles, 1));
  geometry.computeVertexNormals();
  return geometry.getAttribute("normal").array as Float32Array;
}

export interface INail {
  readonly id: IDigitChain["id"];
  readonly plate: ReturnType<typeof createNailPlate>;
  readonly film: ReturnType<typeof nailFilmAttributes>;
  readonly origin: Vec;
  readonly forward: Vec;
  readonly dorsal: Vec;
  /** Base skin triangles under and around the plate, for the viewport nail seat. */
  readonly seat: number[];
}

/** Fit one raised plate to the posed skin around a distal phalanx; world metres. */
function fitNail(chain: IDigitChain, positions: Float32Array, triangles: Uint32Array): INail {
  const last = chain.joints.length - 1;
  const tip = chain.joints[last] as Vec;
  const dip = chain.joints[last - 1] as Vec;
  const { start, end, radius } = nailBedLandmarks(chain.id);
  const halfLength = (end - start) * 0.00043;
  const tipRadius = (chain.radii[last] as number) * 0.001;
  const along = Math.hypot(...sub(tip, dip)) + 0.35 * tipRadius - halfLength;
  const origin = add(dip, scale(chain.forward, along));
  // A compact patch keeps the bed ray tree and the overlap check local to this digit.
  const remap = new Map<number, number>();
  const local: number[] = [];
  const patch: number[] = [];
  const faces: number[] = [];
  for (let f = 0; f < triangles.length; f += 3) {
    const ids = [triangles[f], triangles[f + 1], triangles[f + 2]] as number[];
    if (!ids.every((id) => distance2(positions, id, origin) < 0.016 ** 2)) continue;
    faces.push(f / 3);
    for (const id of ids) {
      if (!remap.has(id)) {
        remap.set(id, local.length / 3);
        local.push(...read(positions, id));
      }
      patch.push(remap.get(id) as number);
    }
  }
  const plate = createNailPlate(
    {
      positions: Float32Array.from(local),
      triangles: Uint32Array.from(patch),
      origin: new Vector3(...origin),
      forward: new Vector3(...chain.forward),
      dorsal: new Vector3(...chain.dorsal),
    },
    { id: chain.id, halfWidth: radius * 0.00085 * NAIL_WIDTH },
  );
  // The seat is the plate footprint plus a 0.55 mm rim band: the recess it carves stays under
  // the plate, where its subdivision bumps cannot show.
  const half = plate.positions.length / 6;
  const under: Vec[] = [];
  for (let i = half; i < 2 * half; i++) under.push(read(plate.positions, i));
  const seat = faces.filter((f) => {
    const c = scale(
      add(
        add(
          read(positions, triangles[3 * f] as number),
          read(positions, triangles[3 * f + 1] as number),
        ),
        read(positions, triangles[3 * f + 2] as number),
      ),
      1 / 3,
    );
    return under.some((u) => Math.hypot(...sub(u, c)) < 0.00055);
  });
  return {
    id: chain.id,
    plate,
    film: nailFilmAttributes(plate),
    origin,
    forward: chain.forward,
    dorsal: chain.dorsal,
    seat,
  };
}

const worldChain = (chain: IDigitChain, place: (p: Vec) => Vec): IDigitChain => ({
  ...chain,
  joints: chain.joints.map(place),
  radii: chain.radii,
});

/** Generate, pose and shade-pack both extremities. */
export function buildExtremities() {
  // Hand: generated straight in its fan pose; the chart is the hand frame in millimetres.
  const hand = buildHand();
  const handPlace = (p: Vec): Vec => add(HAND_ORIGIN, scale(p, 0.001));

  // Foot: generated at rest in the canonical chart, relief displaced along the rest normal.
  const foot = buildFoot();
  const footCount = foot.positions.length / 3;
  const restNormals = vertexNormals(foot.positions, foot.triangles);
  const rest = foot.positions.slice();
  let dorsalReliefMm = 0;
  for (let i = 0; i < footCount; i++) {
    const p = read(foot.positions, i);
    const n = read(restNormals, i);
    if (n[1] < -0.3) continue;
    const tendon = 1000 * dorsalFootRelief(...p);
    const lateral = 1000 * lateralFootRelief(...p).metreOffset;
    dorsalReliefMm = Math.max(dorsalReliefMm, tendon);
    foot.positions.set(add(p, scale(n, tendon + lateral)), 3 * i);
  }
  // Tiptoe, then sink so the ball and toe pads press SINK_MM into the floor and flatten.
  const posed = new Float32Array(foot.positions.length);
  const posedNormals = vertexNormals(foot.positions, foot.triangles);
  let floor = Number.POSITIVE_INFINITY;
  for (let i = 0; i < footCount; i++) {
    const p = tiptoe(read(foot.positions, i));
    posed.set(p, 3 * i);
    posedNormals.set(tiptoeDirection(read(rest, i), read(posedNormals, i)), 3 * i);
    floor = Math.min(floor, p[1]);
  }
  const sink = -floor - SINK_MM;
  let plantarCrushMm = 0;
  let heelMm = Number.POSITIVE_INFINITY;
  for (let i = 0; i < footCount; i++) {
    const k = 3 * i + 1;
    posed[k] = (posed[k] as number) + sink;
    const depth = Math.max(0, -(posed[k] as number));
    if (depth > 0) {
      // Plantar soft tissue: the crushed depth flattens onto the floor and bulges sideways.
      posed[k] = 0;
      posed[k - 1] = (posed[k - 1] as number) + 0.55 * depth * (posedNormals[k - 1] as number);
      posed[k + 1] = (posed[k + 1] as number) + 0.55 * depth * (posedNormals[k + 1] as number);
      plantarCrushMm = Math.max(plantarCrushMm, depth);
    }
    if ((rest[3 * i + 2] as number) < -35) heelMm = Math.min(heelMm, posed[k] as number);
  }
  const footPlace = (p: Vec): Vec => {
    const q = tiptoe(p);
    return scale([q[0], q[1] + sink, q[2]], 0.001);
  };

  // One welded base skin: the simulation and export topology the nails sit on.
  const handCount = hand.positions.length / 3;
  const positions = new Float32Array(hand.positions.length + posed.length);
  const chart = new Float32Array(positions.length);
  for (let i = 0; i < handCount; i++) positions.set(handPlace(read(hand.positions, i)), 3 * i);
  for (let i = 0; i < footCount; i++)
    positions.set(scale(read(posed, i), 0.001), 3 * (handCount + i));
  chart.set(hand.positions, 0);
  chart.set(rest, hand.positions.length);
  const triangles = new Uint32Array(hand.triangles.length + foot.triangles.length);
  triangles.set(hand.triangles, 0);
  triangles.set(
    foot.triangles.map((id) => id + handCount),
    hand.triangles.length,
  );

  const chains = [
    ...HAND_CHAINS.map((c) => worldChain(c, handPlace)),
    ...TOE_CHAINS.map((c) => worldChain(c, footPlace)),
  ];
  const nails = chains.map((chain) => {
    try {
      return fitNail(chain, positions, triangles);
    } catch (error) {
      throw new Error(`Nail ${chain.id}: ${(error as Error).message}`);
    }
  });

  // Viewport-only refinement: nail seats two levels, toe tips one; base IDs stay untouched.
  const before = positions.slice();
  const beforeTriangles = triangles.slice();
  const seatFaces = new Set(nails.flatMap((nail) => nail.seat));
  const tips = TOE_CHAINS.map((c) => footPlace(c.joints[c.joints.length - 1] as Vec));
  const toeFaces: number[] = [];
  for (let f = 0; f < triangles.length / 3; f++) {
    if (seatFaces.has(f) || (triangles[3 * f] as number) < handCount) continue;
    const c = read(positions, triangles[3 * f] as number);
    if (tips.some((t) => Math.hypot(...sub(t, c)) < 0.013)) toeFaces.push(f);
  }
  const view = createExtremityViewport({ positions, triangles }, toeFaces, seatFaces);
  // The same faces refined in the chart give each display vertex its rest chart coordinate.
  const chartView = createExtremityViewport({ positions: chart, triangles }, toeFaces, seatFaces);
  const baseUnchanged =
    before.every((v, i) => v === positions[i]) &&
    beforeTriangles.every((v, i) => v === triangles[i]);

  const display = view.display;
  const count = display.positions.length / 3;
  const handVeins = buildDorsalVeins("hand");
  const footVeins = buildDorsalVeins("foot");
  const fields = {
    hand: {
      field: new Float32Array(count * 4),
      vein: new Float32Array(count * 4),
      relief: new Float32Array(count * 4),
    },
    foot: {
      field: new Float32Array(count * 4),
      vein: new Float32Array(count * 4),
      relief: new Float32Array(count * 4),
    },
  };
  const toeIds: number[] = [];
  let handVeinMm = 0;
  for (let i = 0; i < count; i++) {
    const p = read(display.positions, i);
    const c = read(chartView.display.positions, i);
    const n = read(display.normals, i);
    if (isHand(p)) {
      const mask = smooth(0.15, 0.55, n[2]) * smooth(-55, -40, c[1]) * (1 - smooth(70, 82, c[1]));
      if (mask > 0) {
        const s = sampleDorsalVeins(handVeins, c[0], c[1]);
        handVeinMm = Math.max(handVeinMm, s.height * mask);
        fields.hand.vein.set(
          [s.gradient[0] * mask, s.gradient[1] * mask, 0, s.absorb * mask],
          4 * i,
        );
      }
      continue;
    }
    const back = tiptoeDirection(c, n, true);
    const mask = smooth(0.1, 0.5, back[1]);
    if (mask > 0) {
      const s = sampleDorsalVeins(
        footVeins,
        c[0],
        c[2] - 20 - 0.8 * Math.max(0, c[1] - 60),
        FOOT_LAYOUT,
      );
      const g = tiptoeDirection(c, [s.gradient[0] * mask, 0, s.gradient[1] * mask]);
      fields.foot.vein.set([...g, s.absorb * mask], 4 * i);
    }
    const slope = tiptoeDirection(c, lateralFootRelief(...c).slope);
    fields.foot.relief.set([...slope, 0], 4 * i);
    const pressure = n[1] < -0.4 ? 1 - smooth(0, 0.0025, p[1]) : 0;
    fields.foot.field[4 * i + 2] = pressure;
    if (c[2] > 118 && c[1] < 32) toeIds.push(i);
  }
  // A 5 mm reach covers the 1-2 mm interdigital gaps; the cost grows with the reach cubed.
  const occlusion = toeOcclusion(display, display.normals, toeIds, 0.005);
  for (const i of toeIds) fields.foot.field[4 * i] = occlusion[i] as number;

  // Nail-groove crevice shadow on the distal pad, in each plate's bed chart.
  for (const nail of nails) {
    const across = unit(cross(nail.dorsal, nail.forward));
    const up = cross(nail.forward, across);
    const toLocal = (q: Vec): Vec => {
      const d = sub(q, nail.origin);
      return [dot(d, across), dot(d, nail.forward), dot(d, up)];
    };
    const { segments, chart: plateChart } = nail.plate;
    const half = nail.plate.positions.length / 6;
    const rim: number[] = [];
    const rimUv: number[] = [];
    for (let s = 0; s < segments; s++) {
      const id = half + 1 + segments * 4 + s;
      rim.push(...toLocal(read(nail.plate.positions, id)));
      rimUv.push(plateChart[2 * id] as number, ((plateChart[2 * id + 1] as number) + 1) / 2);
    }
    const ids: number[] = [];
    const pad: number[] = [];
    for (let i = 0; i < count; i++) {
      if (distance2(display.positions, i, nail.origin) > 0.011 ** 2) continue;
      ids.push(i);
      pad.push(...toLocal(read(display.positions, i)));
    }
    const shade = nailPadContact(
      Float32Array.from(pad),
      Float32Array.from(rim),
      Float32Array.from(rimUv),
      0.3,
    );
    const target = isHand(nail.origin) ? fields.hand.field : fields.foot.field;
    ids.forEach((id, k) => {
      target[4 * id + 1] = Math.max(target[4 * id + 1] as number, shade[k] as number);
    });
  }

  const packed = packExtremityAttributes(display.positions, fields.hand, fields.foot);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(display.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(display.normals, 3));
  geometry.setAttribute("extremityField", new BufferAttribute(packed.field, 4));
  geometry.setAttribute("extremityVein", new BufferAttribute(packed.vein, 4));
  geometry.setAttribute("extremityRelief", new BufferAttribute(packed.relief, 4));
  geometry.setIndex(new BufferAttribute(display.triangles, 1));

  return {
    geometry,
    nails,
    stats: {
      baseVertices: view.baseVertexCount,
      displayVertices: count,
      baseUnchanged: baseUnchanged ? 1 : 0,
      dorsalReliefMm,
      plantarCrushMm,
      heelRiseMm: heelMm,
      handVeinMm,
      maxBedClearanceMm: 1000 * Math.max(...nails.map((n) => n.plate.maxBedClearance)),
      seatFaces: seatFaces.size,
    },
  };
}
