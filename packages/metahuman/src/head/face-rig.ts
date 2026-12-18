import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { HEAD, JOINTS } from "./archive.js";
import type { IFaceArchive, IFaceRigTables, IHeadSides } from "./archive.js";
import { headIndex } from "./indexed.js";
const DEG = Math.PI / 180;
const saturate = (n: number) => Math.max(0, Math.min(1, n));
type RigArchive = IFaceArchive & IFaceRigTables;
// LOD 0 controls -> multiplicative pose-space correctives -> sparse linear
// joint channels. Neck RBF inputs stay at zero because Humanoit poses the neck.
export function evaluateChannels(
  db: RigArchive,
  raw: Float32Array,
  output = new Float32Array(JOINTS * 9),
  anatomy?: IHeadSides,
) {
  const values = new Float32Array(826);
  values.set(raw.subarray(0, 263));
  values.fill(1, 263, 808);
  const { psdRows, psdCols, psdValues, jointControlOffsets, jointChannels, jointValues } = db;
  for (let i = 0; i < psdRows.length; i++)
    values[headIndex(psdRows, i)] =
      headIndex(values, headIndex(psdRows, i)) *
      (headIndex(values, headIndex(psdCols, i)) * headIndex(psdValues, i));
  output.fill(0);
  for (let i = 0; i < 808; i++) {
    const w = Math.min(1, headIndex(values, i));
    if (!w) continue;
    for (let j = headIndex(jointControlOffsets, i); j < headIndex(jointControlOffsets, i + 1); j++)
      output[headIndex(jointChannels, j)] =
        headIndex(output, headIndex(jointChannels, j)) + w * headIndex(jointValues, j);
  }
  // Vary the translational glide independently of jaw rotation. Scale
  // only the calibrated opening / excursion contribution in parent space,
  // keeping the skin and lower arch on the same path.
  if (anatomy)
    for (const [control, drivers] of [
      ["openingGlide", ["jawOpen"]],
      ["sideGlide", ["jawLeft", "jawRight"]],
    ] as const) {
      const amount = Math.min(
        1,
        Math.max(-1, ((anatomy.left?.[control] || 0) + (anatomy.right?.[control] || 0)) / 200),
      );
      if (!amount) continue;
      for (const name of drivers) {
        const i = db.raw.indexOf(name);
        if (i < 0 || !headIndex(raw, i)) continue;
        const gain =
          amount * 0.5 * headIndex(raw, i) * (name === "jawOpen" ? headIndex(raw, i) : 1);
        for (
          let j = headIndex(jointControlOffsets, i);
          j < headIndex(jointControlOffsets, i + 1);
          j++
        ) {
          const k = headIndex(jointChannels, j);
          const id = Math.floor(k / 9);
          if ((id === 698 || id === 804) && k % 9 < 3)
            output[k] = headIndex(output, k) + gain * headIndex(jointValues, j);
        }
      }
    }
  return output;
}

// Restore local-space translations from model-space deltas. The DNA
// template supplies joint orientations and scales. Motion is layered later.
export function fittedBind(db: RigArchive, delta: Float32Array) {
  const { parents, bindLocal, bindRot: r } = db;
  const out = bindLocal.slice();
  for (let i = 0; i < JOINTS; i++) {
    const j = i * 9;
    const k = i * 3;
    const p = headIndex(parents, i);
    const b = 9 * p;
    const x = headIndex(delta, k) - (i ? headIndex(delta, 3 * p) : 0);
    const y = headIndex(delta, k + 1) - (i ? headIndex(delta, 3 * p + 1) : 0);
    const z = headIndex(delta, k + 2) - (i ? headIndex(delta, 3 * p + 2) : 0);
    out[j] =
      headIndex(out, j) +
      (i ? headIndex(r, b) * x + headIndex(r, b + 3) * y + headIndex(r, b + 6) * z : x);
    out[j + 1] =
      headIndex(out, j + 1) +
      (i ? headIndex(r, b + 1) * x + headIndex(r, b + 4) * y + headIndex(r, b + 7) * z : y);
    out[j + 2] =
      headIndex(out, j + 2) +
      (i ? headIndex(r, b + 2) * x + headIndex(r, b + 5) * y + headIndex(r, b + 8) * z : z);
  }
  return out;
}

export function createRig(db: RigArchive, anchor: Float32Array) {
  const { parents, bindLocal, bindRot, bindOrigin, skinWeights, skinOffsets, skinIds } = db;
  const matrices = Array.from({ length: JOINTS }, () => new Matrix4());
  const transforms = new Float64Array(JOINTS * 12);
  const euler = new Euler(0, 0, 0, "ZYX");
  const q = new Quaternion();
  const rotation = q.clone();
  const position = new Vector3();
  const scale = position.clone();
  const bind = matrices.map((_, i) => {
    const j = 9 * i + 3;
    return new Quaternion().setFromEuler(
      euler.set(
        headIndex(bindLocal, j) * DEG,
        headIndex(bindLocal, j + 1) * DEG,
        headIndex(bindLocal, j + 2) * DEG,
      ),
    );
  });
  const channels = new Float32Array(JOINTS * 9);
  function palette(
    delta: Float32Array,
    raw: Float32Array,
    calibrated?: Float32Array,
    anatomy?: IHeadSides,
  ) {
    const unit = calibrated ? 1 : DEG;
    const d = calibrated ?? evaluateChannels(db, raw, channels, anatomy);
    const local = fittedBind(db, delta);
    for (let i = 0; i < JOINTS; i++) {
      const j = i * 9;
      const k = 3 * i;
      const p = headIndex(parents, i);
      const r = bindRot;
      position.set(
        headIndex(local, j) + headIndex(d, j),
        headIndex(local, j + 1) + headIndex(d, j + 1),
        headIndex(local, j + 2) + headIndex(d, j + 2),
      );
      q.setFromEuler(
        euler.set(
          headIndex(d, j + 3) * unit,
          headIndex(d, j + 4) * unit,
          headIndex(d, j + 5) * unit,
        ),
      );
      rotation.multiplyQuaternions(headIndex(bind, i), q);
      scale.set(1 + headIndex(d, j + 6), 1 + headIndex(d, j + 7), 1 + headIndex(d, j + 8));
      const world = headIndex(matrices, i).compose(position, rotation, scale);
      if (i) world.premultiply(headIndex(matrices, p));
      const e = world.elements;
      for (let axis = 0; axis < 3; axis++) {
        const h = 12 * i + axis * 4;
        for (let c = 0; c < 3; c++) {
          const z = j + c * 3;
          transforms[h + c] =
            headIndex(e, axis) * headIndex(r, z) +
            headIndex(e, axis + 4) * headIndex(r, z + 1) +
            headIndex(e, axis + 8) * headIndex(r, z + 2);
        }
        transforms[h + 3] =
          headIndex(e, 12 + axis) -
          headIndex(transforms, h) * (headIndex(bindOrigin, k) + headIndex(delta, k)) -
          headIndex(transforms, h + 1) * (headIndex(bindOrigin, k + 1) + headIndex(delta, k + 1)) -
          headIndex(transforms, h + 2) * (headIndex(bindOrigin, k + 2) + headIndex(delta, k + 2));
      }
    }
    return transforms;
  }
  function pose(
    native: Float32Array,
    delta: Float32Array,
    raw: Float32Array,
    target?: Float32Array,
    calibrated?: Float32Array,
    anatomy?: IHeadSides,
  ) {
    if (!calibrated && !raw.some(Boolean)) return native;
    const out = target ?? new Float32Array(native.length);
    const m = palette(delta, raw, calibrated, anatomy);
    for (let v = 0, k = 0; k < out.length; v++, k += 3) {
      const x = headIndex(native, k);
      const y = headIndex(native, k + 1);
      const z = headIndex(native, k + 2);
      let a = 0;
      let b = 0;
      let c = 0;
      for (let j = headIndex(skinOffsets, v); j < headIndex(skinOffsets, v + 1); j++) {
        const w = headIndex(skinWeights, j);
        const o = headIndex(skinIds, j) * 12;
        a +=
          w *
          (headIndex(m, o) * x +
            headIndex(m, o + 1) * y +
            headIndex(m, o + 2) * z +
            headIndex(m, o + 3));
        b +=
          w *
          (headIndex(m, o + 4) * x +
            headIndex(m, o + 5) * y +
            headIndex(m, o + 6) * z +
            headIndex(m, o + 7));
        c +=
          w *
          (headIndex(m, o + 8) * x +
            headIndex(m, o + 9) * y +
            headIndex(m, o + 10) * z +
            headIndex(m, o + 11));
      }
      if (headIndex(skinOffsets, v) === headIndex(skinOffsets, v + 1)) {
        a = x;
        b = y;
        c = z;
      }
      out[k] = a;
      out[k + 1] = b;
      out[k + 2] = c;
    }
    return out;
  }

  // Resting brow shape uses the archive's actual joint translations,
  // rotations and skin weights. A signed fraction of each calibrated action
  // can go either way around the neutral bind. Expression channels remain free.
  const drivers: { side: keyof IHeadSides; key: string; i: number; gain: number }[] = [];
  for (const [side, suffix] of [
    ["left", "L"],
    ["right", "R"],
  ] as const) {
    for (const [key, action, gain] of [
      ["browInnerY", "browRaiseIn", 0.29],
      ["browOuterY", "browRaiseOuter", 0.29],
      ["browPeakY", "browDown", -0.38],
      ["browSpan", "browLateral", -0.42],
    ] as const) {
      const i = db.raw.indexOf(action + suffix);
      if (i >= 0) drivers.push({ side, key, i, gain });
    }
  }
  // The expression also drives the lid crease. Reserve that part of the
  // movement for animation. Fade from the upper lid to the lowest brow
  // landmark in the welded rest template so the guard follows skin identity.
  const low = headIndex(anchor, 4050 * 3 + 1) + 0.001;
  const high = headIndex(anchor, 5118 * 3 + 1);
  const influence = (y: number) => {
    const t = high > low ? saturate((y - low) / (high - low)) : 0;
    return t * t * (3 - 2 * t);
  };
  const browSkin = Float32Array.from({ length: HEAD }, (_, v) =>
    influence(headIndex(anchor, v * 3 + 1)),
  );
  const browBind = Float32Array.from({ length: JOINTS }, (_, i) => {
    const f = db.fit;
    const j = i * 3;
    return influence(
      0.01 *
        (headIndex(f, 4) * headIndex(bindOrigin, j) +
          headIndex(f, 5) * headIndex(bindOrigin, j + 1) +
          headIndex(f, 6) * headIndex(bindOrigin, j + 2) +
          headIndex(f, 7)),
    );
  });
  const restChannels = new Float32Array(JOINTS * 9);
  pose.browRest = (base: Float32Array, anatomy?: IHeadSides) => {
    if (!anatomy || !drivers.some(({ side, key }) => anatomy[side]?.[key])) return base;
    const { jointControlOffsets: offsets, jointChannels: ids, jointValues: values } = db;
    restChannels.fill(0);
    for (const { side, key, i, gain } of drivers) {
      const amount = gain * Math.max(-1, Math.min(1, (anatomy[side]?.[key] || 0) * 0.01));
      if (!amount) continue;
      for (let j = headIndex(offsets, i); j < headIndex(offsets, i + 1); j++) {
        const k = headIndex(ids, j);
        const axis = k % 9;
        restChannels[k] =
          headIndex(restChannels, k) +
          amount * headIndex(values, j) * (axis >= 3 && axis < 6 ? DEG : 1);
      }
    }
    // Difference two palettes at the same fitted bind. This cancels
    // round-off from the inverse bind even for unaffected vertices.
    const neutral = palette(base, zero, zero).slice();
    const moved = palette(base, zero, restChannels);
    for (let i = 0; i < moved.length; i++) moved[i] = headIndex(moved, i) - headIndex(neutral, i);
    const out = base.slice();
    function carry(joint: number, k: number, x: number, y: number, z: number, w: number) {
      for (let a = 0; a < 3; a++) {
        const i = joint * 12 + a * 4;
        out[k + a] =
          headIndex(out, k + a) +
          w *
            (headIndex(moved, i) * x +
              headIndex(moved, i + 1) * y +
              headIndex(moved, i + 2) * z +
              headIndex(moved, i + 3));
      }
    }
    for (let i = 0; i < JOINTS; i++) {
      const k = i * 3;
      carry(
        i,
        k,
        headIndex(bindOrigin, k) + headIndex(base, k),
        headIndex(bindOrigin, k + 1) + headIndex(base, k + 1),
        headIndex(bindOrigin, k + 2) + headIndex(base, k + 2),
        headIndex(browBind, i),
      );
    }
    for (let v = 0; v < HEAD; v++) {
      if (!headIndex(browSkin, v)) continue;
      const k = v * 3;
      const j = k + JOINTS * 3;
      const x = headIndex(db.native, k) + headIndex(base, j);
      const y = headIndex(db.native, k + 1) + headIndex(base, j + 1);
      const z = headIndex(db.native, k + 2) + headIndex(base, j + 2);
      for (let i = headIndex(skinOffsets, v); i < headIndex(skinOffsets, v + 1); i++)
        carry(
          headIndex(skinIds, i),
          j,
          x,
          y,
          z,
          headIndex(skinWeights, i) * headIndex(browSkin, v),
        );
    }
    return out;
  };
  const zero = new Float32Array(JOINTS * 9);
  return pose;
}
