import { Matrix4, Vector3 } from "three";
import { N, stride } from "./curves.js";
import type { IHairEdit, IStyledGroom } from "./types.js";

export interface ISculptUi {
  size?: number;
  strength?: number;
  zone?: number;
  guideFilter?: ReadonlySet<number>;
  singleGuide?: boolean;
  through?: boolean;
  tool?: string;
}

export interface ISculptHit {
  id: number;
  station: number;
}

export interface ICameraRig {
  matrixWorldInverse: Matrix4;
  projectionMatrix: Matrix4;
}

export interface IRootRig {
  matrixWorld: Matrix4;
}

// Falloff is measured in the view where the artist makes the correction.
// Save only small displacements in head space so the result can be turned,
// edited again, fitted to a different face and played in a baked clip.
export function sculptStroke(
  { out, zones }: Pick<IStyledGroom, "out" | "zones">,
  ui: ISculptUi,
  { w, h }: { w: number; h: number },
  hits: readonly ISculptHit[],
  camera: ICameraRig,
  root: IRootRig,
): (points: readonly { x: number; y: number }[]) => IHairEdit | undefined {
  const { size = 52, strength = 80, zone, guideFilter, singleGuide, through } = ui;
  const part = ui.tool === "Part";
  const visible = new Map(hits.map((hit) => [hit.id, hit]));
  const free = Boolean(through && !singleGuide);
  const view = new Matrix4().multiplyMatrices(camera.matrixWorldInverse, root.matrixWorld);
  const local = view.clone().invert().elements;
  const m = camera.projectionMatrix.elements;
  const sx = 2 / (w * (m[0] as number));
  const sy = -2 / (h * (m[5] as number));
  const p = new Vector3();
  const samples: {
    id: number;
    path: { j: number; x: number; y: number; weight: number }[];
  }[] = [];
  for (let id = 0; id < out.length / stride; id += 1) {
    const hit = visible.get(id);
    if ((!free && !hit) || (zone && zones[id] !== zone) || (guideFilter && !guideFilter.has(id)))
      continue;
    const path: { j: number; x: number; y: number; weight: number }[] = [];
    let length = 0;
    for (let j = 1; j < N; j += 1) {
      const k = id * stride + j * 3;
      length += Math.hypot(
        (out[k] ?? 0) - (out[k - 3] ?? 0),
        (out[k + 1] ?? 0) - (out[k - 2] ?? 0),
        (out[k + 2] ?? 0) - (out[k - 1] ?? 0),
      );
      if (part && length >= 0.165) break;
      p.fromArray(out, k).applyMatrix4(view);
      const scale = (m[15] as number) + p.z * (m[11] as number);
      if (scale <= 0) continue;
      p.applyMatrix4(camera.projectionMatrix);
      // A lock may cross its own projection twice. Protect the other fold
      // in surface mode. Work through every layer only by explicit request.
      const arc = free ? 1 : Math.max(0, 1 - ((j - (hit?.station ?? 0)) / 9) ** 2);
      const lift = Math.min(1, length / 0.018);
      // A curl may return to the crown. The part only acts near the root.
      const fall = part ? Math.min(1, (0.165 - length) / 0.09) : 1;
      path.push({
        j,
        x: ((p.x + 1) * w) / 2,
        y: ((1 - p.y) * h) / 2,
        weight: scale * arc * arc * lift * lift * (3 - 2 * lift) * fall * fall * (3 - 2 * fall),
      });
    }
    samples.push({ id, path });
  }
  let weighted:
    | { id: number; first: number; weights: Float32Array; side: Float32Array | null }[]
    | undefined;
  return (points) => {
    const start = points[0];
    const end = points.at(-1);
    if (!start || !end) return undefined;
    const move = end.x - start.x;
    const dy = end.y - start.y;
    // Both sides converge continuously at the press point. Limit the
    // inward pull so a single pass cannot swap the two banks of hair.
    const dx = part ? Math.max(-0.25 * size, Math.min(0.6 * size, move)) : move;
    if (Math.hypot(dx, dy) < 0.5 || !(size > 0 && strength > 0)) return undefined;
    if (!weighted) {
      weighted = [];
      for (const { id, path } of samples) {
        const weights = new Float32Array(N);
        const side = part ? new Float32Array(N) : null;
        let first = N;
        for (const { j, x, y, weight } of path) {
          const r2 = ((x - start.x) ** 2 + (y - start.y) ** 2) / (size * size);
          if (r2 >= 1 || !weight) continue;
          first = Math.min(first, j);
          weights[j] = weight * (1 - r2) ** 2;
          if (side) side[j] = Math.tanh((3.2 * (x - start.x)) / size);
        }
        if (first < N) weighted.push({ id, first, weights, side });
      }
    }
    const changes: [number, number[]][] = [];
    const across: number[] = [];
    const up: number[] = [];
    for (let d = 0; d < 3; d += 1) {
      across.push((local[d] as number) * sx * dx);
      up.push((local[d + 4] as number) * sy * dy);
    }
    const distance = Math.hypot(...across.map((v, d) => v + (up[d] as number)));
    for (const { id, first, weights, side } of weighted) {
      const shift = [first];
      let changed = false;
      for (let j = first; j < N; j += 1) {
        const amount = 1e5 * Math.min(0.18 / distance, (weights[j] as number) * strength * 0.01);
        for (let d = 0; d < 3; d += 1) {
          const units =
            Math.round(((across[d] as number) * (side?.[j] ?? 1) + (up[d] as number)) * amount) ||
            0;
          if (units) changed = true;
          shift.push(units);
        }
      }
      if (changed) changes.push([id, shift]);
    }
    if (changes.length) return { op: "Shape", hits: changes };
    return undefined;
  };
}
