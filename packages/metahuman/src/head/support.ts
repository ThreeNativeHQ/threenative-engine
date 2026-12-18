// Geometry in the calibrated head frame (mm). Joint 698 drives the lower
// arch, 804 drives the jaw skin. They share a pivot in the rest archive.
import { Matrix3, Vector3 } from "three";
import type { HeadControls, IFaceArchive, IHeadSides } from "./archive.js";
import { HEAD, JOINTS, LEFT } from "./archive.js";
import { headIndex } from "./indexed.js";
const supportControls: { Skeleton: [string, string][]; Tissue: [string, string][] } = {
  Skeleton: [
    ["maxillaAdvance", "Upper jaw forward"],
    ["maxillaLift", "Upper jaw height"],
    ["maxillaPitch", "Upper jaw pitch"],
    ["archCant", "Bite plane cant"],
    ["archYaw", "Bite plane yaw"],
    ["archAdvance", "Both jaws forward"],
    ["mandibleAdvance", "Lower jaw forward"],
    ["boneRamus", "Ramus length"],
    ["boneBody", "Jaw body length"],
    ["boneAngle", "Mandible angle"],
    ["boneSpan", "Jaw corner span"],
    ["chinShift", "Chin deviation"],
    ["boneChinHeight", "Chin bone height"],
    ["boneChinDepth", "Chin bone projection"],
    ["pivotHeight", "Jaw pivot height"],
    ["pivotDepth", "Jaw pivot depth"],
    ["upperArchWidth", "Upper arch width"],
    ["lowerArchWidth", "Lower arch width"],
    ["upperArchDepth", "Upper arch depth"],
    ["lowerArchDepth", "Lower arch depth"],
    ["openingGlide", "Opening glide"],
    ["sideGlide", "Side glide"],
  ],
  Tissue: [
    ["temporalPad", "Temple fat"],
    ["deepCheek", "Deep cheek support"],
    ["medialPad", "Inner cheek fat"],
    ["middlePad", "Middle cheek fat"],
    ["lateralPad", "Outer cheek fat"],
    ["buccalPad", "Buccal fullness"],
    ["jowlPad", "Jowl fullness"],
    ["submentalPad", "Under-chin thickness"],
    ["mentalPad", "Chin pad thickness"],
    ["masseterBulk", "Masseter bulk"],
    ["orbitalPad", "Lower orbital pad"],
    ["submalarDepth", "Under-cheek depth"],
    ["malarShift", "Cheek pad lift"],
  ],
};
const sat = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => sat(x) ** 2 * (3 - 2 * sat(x));
const factor = (s: HeadControls | undefined, k: string) =>
  Math.max(-1, Math.min(1, (s?.[k] || 0) * 0.01));
const keys = supportControls.Skeleton.slice(0, -2).map(([id]) => id);
// Template-attached compartments. The direction is transported by the edited
// local surface frame. Centres stay attached to the same patch on every head.
// Centre, support radii, nominal outward direction, maximum thickness change.
type Pad = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  ((u: number, v: number, w: number) => number)?,
];
const pads: Pad[] = [
  [66, 28, 63, 18, 35, 38, 1, 0, 0.16, 3.6],
  [29, -26, 111, 21, 15, 19, 0.2, 0.24, 1, 3.4],
  [24, -41, 115, 12, 17, 15, 0.36, 0.02, 1, 2.8],
  [43, -32, 103, 15, 20, 21, 0.58, 0.06, 1, 3.6],
  [59, -25, 79, 14, 26, 27, 1, 0, 0.38, 3.4],
  [48, -52, 94, 19, 20, 24, 0.89, -0.1, 0.76, 4.8],
  [38, -78, 94, 18, 17, 24, 0.8, -0.6, 0.52, 3.9],
  [12, -111, 78, 30, 18, 24, 0.1, -1, 0.1, 4.8],
  [9, -94, 114, 19, 15, 18, 0.2, -0.12, 1, 3.2],
  [56, -58, 66, 17, 27, 22, 1, 0, 0.25, 4.4],
  [32, -6, 106, 15, 8, 16, 0.2, 0, 1, 1.7],
  [56, -47, 86, 20, 16, 28, 0.85, -0.06, 0.77, -4.5, submalar],
  [41, -31, 104, 18, 16, 23, 0.57, 0.1, 1, 4.3, shift],
];
// The depression slopes toward the mouth. Keep it off the lip corner,
// orbital margin and jawline. Lift trades fullness across the malar crest
// using a signed derivative of the pad, rather than inflating both bands.
function submalar(u: number, v: number, w: number) {
  return Math.exp(-(u * u + (v - 0.74 * u) ** 2 + w * w));
}
function shift(u: number, v: number, w: number) {
  const h = v - 0.37 * u;
  return 2.33 * h * Math.exp(-(u * u + h * h + w * w));
}
export function createSupport(db: IFaceArchive, anchor: Float32Array) {
  const f = db.fit;
  const m = new Matrix3().set(
    headIndex(f, 0),
    headIndex(f, 1),
    headIndex(f, 2),
    headIndex(f, 4),
    headIndex(f, 5),
    headIndex(f, 6),
    headIndex(f, 8),
    headIndex(f, 9),
    headIndex(f, 10),
  );
  const inv = m.clone().invert();
  const tmp = new Vector3();
  const local = (p: Float32Array, i: number) =>
    new Vector3()
      .fromArray(p, i * 3)
      .applyMatrix3(m)
      .add(new Vector3(headIndex(f, 3), headIndex(f, 7) - 160, headIndex(f, 11)))
      .multiplyScalar(10);
  const origin = (i: number) =>
    i < JOINTS
      ? local(db.bindOrigin, i)
      : i < JOINTS + HEAD
        ? new Vector3()
            .fromArray(anchor, 3 * (i - JOINTS))
            .multiplyScalar(1000)
            .sub(new Vector3(0, 1600, 0))
        : local(db.native, i - JOINTS);
  type PadSide = {
    sign: number;
    axis: Vector3;
    ids: number[];
    normal: (points: Vector3[]) => Vector3;
    rest: Vector3;
    weights: Float32Array;
  };
  const cache = new Map<number, PadSide[]>();
  const at = (i: number, base: Float32Array) =>
    origin(i).add(
      tmp
        .fromArray(base, i * 3)
        .applyMatrix3(m)
        .multiplyScalar(10),
    );
  function add(out: Float32Array, i: number, x: number, y: number, z: number) {
    tmp.set(x, y, z).applyMatrix3(inv).multiplyScalar(0.1);
    out[i] = headIndex(out, i) + tmp.x;
    out[i + 1] = headIndex(out, i + 1) + tmp.y;
    out[i + 2] = headIndex(out, i + 2) + tmp.z;
  }
  // Transport a thickness direction with two tangents on the local face.
  function padField(n: number) {
    const cached = cache.get(n);
    if (cached) return cached;
    const [cx, cy, cz, rx, ry, rz, nx, ny, nz, depth, profile] = headIndex(pads, n);
    const result = [];
    for (const sign of [-1, 1]) {
      const axis = new Vector3(sign * nx, ny, nz).normalize();
      const u = new Vector3()
        .crossVectors(axis, Math.abs(ny) > 0.9 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0))
        .normalize();
      const v = new Vector3().crossVectors(axis, u);
      const centre = new Vector3(sign * cx, cy, cz);
      const targets = [
        centre,
        centre.clone().addScaledVector(u, 12),
        centre.clone().addScaledVector(v, 12),
      ];
      const ids: number[] = [];
      const dist = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
      const weights = [];
      for (let j = 0; j < HEAD; j++) {
        if (!headIndex(db.mask, j)) continue;
        const p = origin(j + JOINTS);
        const x = p.x * sign;
        if (x < -10 || p.z < 15) continue;
        const d = ((x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2 + ((p.z - cz) / rz) ** 2;
        if (d > 8) continue;
        const shield = ease((p.z - 20) / 25) * ease((p.y + 150) / 25) * ease((x + 10) / 20);
        const falloff = profile
          ? profile((x - cx) / rx, (p.y - cy) / ry, (p.z - cz) / rz) *
            ease((x - 25) / 12) *
            ease((-p.y - 6) / 11) *
            ease((p.y + 73) / 13)
          : Math.exp(-d);
        const w = depth * falloff * shield * ease((8 - d) / 3);
        if (Math.abs(w) > 1e-6) weights.push(3 * (j + JOINTS), w);
        targets.forEach((t, k) => {
          const a = p.distanceToSquared(t);
          if (a < headIndex(dist, k)) {
            dist[k] = a;
            ids[k] = j + JOINTS;
          }
        });
      }
      if (ids.length !== 3) continue;
      const normal = (points: Vector3[]) =>
        new Vector3()
          .crossVectors(
            headIndex(points, 1).sub(headIndex(points, 0)),
            headIndex(points, 2).sub(headIndex(points, 0)),
          )
          .normalize();
      result.push({
        sign,
        axis,
        ids,
        normal,
        rest: normal(ids.map(origin)),
        weights: Float32Array.from(weights),
      });
    }
    cache.set(n, result);
    return result;
  }
  function tissue(base: Float32Array, s: IHeadSides) {
    let out = base;
    supportControls.Tissue.forEach(([id], n) => {
      if (!s.left?.[id] && !s.right?.[id]) return;
      if (out === base) out = base.slice();
      for (const { sign, axis, ids, normal, rest, weights } of padField(n)) {
        const amount = factor(sign > 0 ? s.left : s.right, id);
        if (!amount) continue;
        const cur = normal(ids.map((i) => at(i, base)));
        const rot = new Vector3().crossVectors(rest, cur);
        const d = axis.clone();
        if (rot.lengthSq() > 1e-8)
          d.applyAxisAngle(rot.normalize(), Math.min(0.36, rest.angleTo(cur)));
        d.multiplyScalar(0.1 * amount).applyMatrix3(inv);
        for (let j = 0; j < weights.length; j += 2) {
          const k = headIndex(weights, j);
          const w = headIndex(weights, j + 1);
          out[k] = headIndex(out, k) + w * d.x;
          out[k + 1] = headIndex(out, k + 1) + w * d.y;
          out[k + 2] = headIndex(out, k + 2) + w * d.z;
        }
      }
    });
    return out;
  }
  const fields: {
    i: number;
    side: number;
    arch: number | null;
    support: number;
    lower: number;
    corner: number;
    chin: number;
    pivot: boolean;
  }[] = [];
  function prepare() {
    for (let i = 86; i < JOINTS + LEFT; i++) {
      const skin = i >= JOINTS && i < JOINTS + HEAD;
      const j = i - JOINTS;
      if (skin && !headIndex(db.mask, j)) continue;
      const { x, y, z } = origin(i);
      const side = ease((x + 14) / 28);
      const pivot = i === 698 || i === 804;
      let arch = null;
      if (i >= JOINTS + HEAD) {
        arch = 0;
        for (let k = headIndex(db.skinOffsets, j); k < headIndex(db.skinOffsets, j + 1); k++)
          if (headIndex(db.skinIds, k) >= 787) arch += headIndex(db.skinWeights, k);
        arch = sat(arch);
      } else if (i === 697) arch = 0;
      else if (i >= 787 && i <= 803) arch = 1;
      const ax = Math.abs(x);
      const support =
        arch !== null
          ? 1
          : ease((-y - 8) / 32) * ease((y + 144) / 36) * ease((z - 20) / 48) * ease((81 - ax) / 25);
      const corner =
        Math.exp(-(((ax - 58) / 24) ** 2 + ((y + 74) / 29) ** 2 + ((z - 49) / 38) ** 2)) *
        ease((z - 10) / 24);
      if (!pivot && !support && corner < 0.001) continue;
      const lower = arch ?? ease((-y - 50) / 30);
      const chin = ease((-y - 70) / 25) * ease((z - 56) / 38) * ease((50 - ax) / 30);
      fields.push({ i, side, arch, support, lower, corner, chin, pivot });
    }
  }
  function skeleton(base: Float32Array, s: IHeadSides) {
    if (!keys.some((k) => s.left?.[k] || s.right?.[k])) return base;
    if (!fields.length) prepare();
    const out = base.slice();
    const left = keys.map((k) => factor(s.left, k));
    const right = keys.map((k) => factor(s.right, k));
    const avg = left.map((v, i) => (v + headIndex(right, i)) * 0.5);
    const hinge = at(698, base);
    const incisor = at(697, base);
    const jaw = at(JOINTS + 5339, base);
    const tip = at(JOINTS + 16958, base);
    // Sagittal link directions. Width is independent of these two lengths.
    const ramus = jaw.clone().sub(hinge);
    const body = tip.clone().sub(jaw);
    ramus.x = body.x = 0;
    ramus.normalize();
    body.normalize();
    const w = new Float64Array(keys.length);
    for (const { i, side, arch, support, lower, corner, chin, pivot } of fields) {
      if (pivot) {
        add(out, 3 * i, 0, 3 * headIndex(avg, 14), 3 * headIndex(avg, 15));
        continue;
      }
      // One coherent frame for rigid motion. Regional lengths and arch
      // shapes may differ on each side, blended across the midline.
      for (let k = 0; k < w.length; k++)
        w[k] = headIndex(right, k) + side * (headIndex(left, k) - headIndex(right, k));
      const { x, y, z } = at(i, base);
      const up = 1 - lower;
      const archWeight =
        arch !== null
          ? 1
          : ease((z - 72) / 38) * ease((50 - Math.abs(x)) / 24) * ease((y + 100) / 24);
      const pitch = 0.052 * headIndex(avg, 2) * up;
      const roll = 0.043 * headIndex(avg, 3);
      const yaw = 0.043 * headIndex(avg, 4);
      const a = x - incisor.x;
      const b = y - incisor.y;
      const c = z - incisor.z;
      const r = b * Math.cos(pitch) - c * Math.sin(pitch);
      const t = b * Math.sin(pitch) + c * Math.cos(pitch);
      const u = a * Math.cos(yaw) + t * Math.sin(yaw);
      const width = up * headIndex(w, 16) + lower * headIndex(w, 17);
      const depth = up * headIndex(w, 18) + lower * headIndex(w, 19);
      let dx = u * Math.cos(roll) - r * Math.sin(roll) - a + width * 0.072 * x * archWeight;
      let dy = u * Math.sin(roll) + r * Math.cos(roll) - b + up * 2.3 * headIndex(avg, 1);
      let dz =
        t * Math.cos(yaw) -
        a * Math.sin(yaw) -
        c +
        2.7 * headIndex(avg, 5) +
        2 * (up * headIndex(avg, 0) + lower * headIndex(avg, 6)) +
        2.1 * depth * ease((z - 65) / 46) * archWeight;
      // Shift the angle along the ramus. Rotate the body around the angle
      // then carry the anterior arch and chin along the changed link.
      const link = arch === null ? w : avg;
      const length = 3 * headIndex(link, 7);
      const extension = 3.5 * headIndex(link, 8);
      const turn = 0.048 * headIndex(link, 9);
      const back = arch === null ? corner : 0;
      const front = arch === null ? lower * ease((z - 46) / 57) : lower;
      dy +=
        front *
        (length * ramus.y +
          extension * body.y +
          (y - jaw.y) * (Math.cos(turn) - 1) -
          (z - jaw.z) * Math.sin(turn));
      dz +=
        front *
        (length * ramus.z +
          extension * body.z +
          (z - jaw.z) * (Math.cos(turn) - 1) +
          (y - jaw.y) * Math.sin(turn));
      if (arch === null) {
        dx += chin * 3.6 * headIndex(avg, 11);
        dy -= chin * 4 * headIndex(w, 12);
        dz += chin * 3.6 * headIndex(w, 13);
      }
      add(
        out,
        3 * i,
        support * dx + back * 4 * headIndex(w, 10) * Math.tanh(x / 12),
        support * dy + back * length * ramus.y,
        support * dz + back * length * ramus.z,
      );
    }
    return out;
  }
  return (base: Float32Array, s?: IHeadSides) => (s ? tissue(skeleton(base, s), s) : base);
}
