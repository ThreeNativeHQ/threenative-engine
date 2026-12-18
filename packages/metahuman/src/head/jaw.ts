// Coordinated jaw edits in the neutral frame, before expression skinning.
// The archives contain facial joints and a dental mesh, not a measured skull.
import { Matrix3, Vector3 } from "three";
import type { HeadControls, IFaceArchive, IHeadSides } from "./archive.js";
import { HEAD, JOINTS, LEFT } from "./archive.js";
import { headIndex, headValue } from "./indexed.js";

export const structure = {
  "Upper jaw": [
    ["maxillaDepth", "Maxilla projection"],
    ["midfaceLength", "Midface length"],
    ["dentalWidth", "Dental arch width"],
  ],
  "Lower jaw": [
    ["mandibleDepth", "Mandible projection"],
    ["jawPitch", "Jaw plane tilt"],
    ["biteDepth", "Lower bite offset"],
  ],
};
const keys = Object.values(structure)
  .flat()
  .map(([id]) => headValue(id));
const ramp = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const read = (x: unknown) => Math.max(-1, Math.min(1, (Number(x) || 0) / 100));

export function jawFit(db: IFaceArchive, anchor: Float32Array) {
  const m = db.fit;
  const inverse = new Matrix3()
    .set(
      headIndex(m, 0),
      headIndex(m, 1),
      headIndex(m, 2),
      headIndex(m, 4),
      headIndex(m, 5),
      headIndex(m, 6),
      headIndex(m, 8),
      headIndex(m, 9),
      headIndex(m, 10),
    )
    .invert();
  const v = new Vector3();
  // In this archive, the lower dental driver descends from the
  // mandible pivot. Tongue weights and mixed gum weights follow the archive.
  const hinge = 698;
  const upper = 697;
  const lower = 787;
  const arch = new Int8Array(JOINTS);
  for (let j = 0; j < JOINTS; j++)
    arch[j] = j === upper ? -1 : j === lower ? 1 : (arch[headIndex(db.parents, j)] ?? 0);
  const fields: {
    index: number;
    x: number;
    y: number;
    z: number;
    support: number;
    mandible: number;
    mouth: number;
    left: number;
  }[] = [];
  function position(a: Float32Array, i: number): [number, number, number] {
    const x = headIndex(a, i);
    const y = headIndex(a, i + 1);
    const z = headIndex(a, i + 2);
    const axis = (j: number) =>
      10 *
      (x * headIndex(m, j) +
        y * headIndex(m, j + 1) +
        z * headIndex(m, j + 2) +
        headIndex(m, j + 3));
    return [axis(0), axis(4) - 1600, axis(8)];
  }
  function add(index: number, x: number, y: number, z: number, dental = 0, isArch = false) {
    // Blend across the closed lip seam to avoid peeling one lip off the other.
    const support = isArch
      ? 1
      : ramp((-y - 12) / 34) *
        ramp((y + 135) / 34) *
        ramp((z - 31) / 50) *
        ramp((77 - Math.abs(x)) / 30);
    if (!support) return;
    const mandible = isArch ? dental : ramp((-y - 51) / 26);
    const mouth = isArch
      ? 1
      : ramp((z - 72) / 37) *
        ramp((-y - 33) / 20) *
        ramp((y + 95) / 23) *
        ramp((48 - Math.abs(x)) / 21);
    fields.push({ index, x, y, z, support, mandible, mouth, left: ramp((x + 9) / 18) });
  }
  function build() {
    for (let i = 0; i < HEAD; i++) {
      const j = 3 * i;
      if (headIndex(db.mask, i) > 0)
        add(
          3 * JOINTS + j,
          headIndex(anchor, j) * 1000,
          headIndex(anchor, j + 1) * 1000 - 1600,
          headIndex(anchor, j + 2) * 1000,
        );
    }
    for (let i = HEAD; i < LEFT; i++) {
      let weight = 0;
      for (let j = headIndex(db.skinOffsets, i); j < headIndex(db.skinOffsets, i + 1); j++)
        if (headIndex(arch, headIndex(db.skinIds, j)) > 0) weight += headIndex(db.skinWeights, j);
      add(3 * (JOINTS + i), ...position(db.native, 3 * i), Math.min(1, weight), true);
    }
    for (let j = 0; j < JOINTS; j++) {
      if (j === hinge || j <= 85) continue;
      add(
        3 * j,
        ...position(db.bindOrigin, 3 * j),
        headIndex(arch, j) > 0 ? 1 : 0,
        headIndex(arch, j) !== 0,
      );
    }
  }
  return (base: Float32Array, settings?: IHeadSides) => {
    if (!settings) return base;
    // Ease the high end of forward pitch before the underside of the chin
    // folds against the pinned throat on open-mouth poses. Keep both arches
    // and skin on the same rotation.
    const side = (values?: HeadControls) =>
      keys.map((k) => {
        const x = read(values?.[k]);
        return k === "jawPitch" && x > 0.4 ? 0.4 + 0.27 * Math.tanh((x - 0.4) / 0.27) : x;
      });
    const a = side(settings.left);
    const b = side(settings.right);
    if (!a.some(Boolean) && !b.some(Boolean)) return base;
    if (!fields.length) build();
    const out = base.slice();
    const weights = new Float64Array(keys.length);
    for (const { index, x, y, z, support, mandible, mouth, left } of fields) {
      for (let k = 0; k < weights.length; k++)
        weights[k] = left * headIndex(a, k) + (1 - left) * headIndex(b, k);
      const maxilla = headIndex(weights, 0);
      const length = headIndex(weights, 1);
      const width = headIndex(weights, 2);
      const jaw = headIndex(weights, 3);
      const angle = headIndex(weights, 4);
      const bite = headIndex(weights, 5);
      // Common translation keeps the two arches together. Limit relative
      // travel at the incisors while allowing larger changes to the chin.
      const shared = 1.65 * (maxilla + jaw);
      const relation = 0.55 * (jaw - maxilla);
      const upperOffset = -0.75 * Math.tanh(relation);
      const offset = 1.5 * Math.tanh(relation + bite);
      const front =
        shared +
        upperOffset +
        mandible * offset +
        2.25 * (1 - mouth) * (mandible * jaw + (1 - mandible) * maxilla);
      // Rotate the supported tissue around the transverse axis near the hinge.
      const theta = 0.046 * angle;
      const c = Math.cos(theta) - 1;
      const s = Math.sin(theta);
      const dx = 0.069 * width * x * mouth;
      const dy = -3.5 * length + c * (y + 36) - s * (z - 34);
      const dz = front + s * (y + 36) + c * (z - 34);
      v.set(dx, dy, dz)
        .applyMatrix3(inverse)
        .multiplyScalar(0.1 * support);
      out[index] = headIndex(out, index) + v.x;
      out[index + 1] = headIndex(out, index + 1) + v.y;
      out[index + 2] = headIndex(out, index + 2) + v.z;
    }
    return out;
  };
}
