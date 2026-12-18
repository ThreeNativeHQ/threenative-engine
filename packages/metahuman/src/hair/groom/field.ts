import { Vector3 } from "three";
import { cell, contactField, origin, size } from "../contact.js";
import type { IContactField, IContactSurface } from "../types.js";

const [w, h] = size;
const plane = w * h;
const unit = 0.0005;

export interface IGroomGarment extends IContactSurface {
  readonly id: string;
  readonly fabric: boolean;
}

export interface ILockField extends Pick<IContactField, "gap" | "project"> {
  /** Two little-endian signed depths per texel; 0x7fff marks an empty column. */
  readonly support: Uint8Array;
  /** Reports bare skin or fabric even when no prior motion is available. */
  motion(x: number, y: number, z: number, out: Vector3): 0 | 1 | 2;
}

export function createLockField() {
  let prior = new Map<string, IGroomGarment>();
  return {
    update(layers: readonly IGroomGarment[]): ILockField {
      const next = new Map<string, IGroomGarment>();
      const depth = new Float32Array(plane * 2);
      depth.fill(Number.POSITIVE_INFINITY, 0, plane);
      depth.fill(Number.NEGATIVE_INFINITY, plane);
      const motion = new Float32Array(plane * 8);
      for (const layer of layers) {
        const { id, positions, index, fabric } = layer;
        if (
          next.has(id) ||
          positions.length % 3 ||
          index.length % 3 ||
          !positions.every(Number.isFinite) ||
          !index.every((vertex) => vertex >= 0 && vertex < positions.length / 3)
        ) {
          throw new Error("Invalid lock contact surface.");
        }
        next.set(id, { ...layer, positions: positions.slice(), index: index.slice() });
        const old = prior.get(id);
        const matched =
          old &&
          old.positions.length === positions.length &&
          old.index.length === index.length &&
          old.index.every((vertex, i) => vertex === index[i]);
        const a = new Vector3();
        const b = new Vector3();
        const c = new Vector3();
        for (let j = 0; j < index.length; j += 3) {
          const ia = 3 * (index[j] as number);
          const ib = 3 * (index[j + 1] as number);
          const ic = 3 * (index[j + 2] as number);
          a.fromArray(positions, ia);
          b.fromArray(positions, ib);
          c.fromArray(positions, ic);
          const abx = b.x - a.x;
          const aby = b.y - a.y;
          const acx = c.x - a.x;
          const acy = c.y - a.y;
          const det = abx * acy - aby * acx;
          if (Math.abs(det) < 1e-12) continue;
          const x0 = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) - origin[0]) / cell));
          const x1 = Math.min(w - 1, Math.floor((Math.max(a.x, b.x, c.x) - origin[0]) / cell));
          const y0 = Math.max(0, Math.ceil((Math.min(a.y, b.y, c.y) - origin[1]) / cell));
          const y1 = Math.min(h - 1, Math.floor((Math.max(a.y, b.y, c.y) - origin[1]) / cell));
          for (let row = y0; row <= y1; row++) {
            const y = origin[1] + row * cell - a.y;
            for (let column = x0; column <= x1; column++) {
              const x = origin[0] + column * cell - a.x;
              const u = (x * acy - y * acx) / det;
              const v = (abx * y - aby * x) / det;
              if (u < 0 || v < 0 || u + v > 1) continue;
              const z = a.z + u * (b.z - a.z) + v * (c.z - a.z);
              const k = row * w + column;
              for (const hit of [k, k + plane]) {
                if (hit === k ? z > (depth[hit] as number) : z < (depth[hit] as number)) continue;
                depth[hit] = z;
                const p = hit * 4;
                motion[p] = fabric ? 2 : 1;
                if (matched)
                  for (let d = 0; d < 3; d++) {
                    motion[p + 1 + d] =
                      (1 - u - v) *
                        ((positions[ia + d] as number) - (old.positions[ia + d] as number)) +
                      u * ((positions[ib + d] as number) - (old.positions[ib + d] as number)) +
                      v * ((positions[ic + d] as number) - (old.positions[ic + d] as number));
                  }
                else motion.fill(0, p + 1, p + 4);
              }
            }
          }
        }
      }
      const support = new Uint8Array(plane * 4);
      const view = new DataView(support.buffer);
      for (let i = 0; i < plane; i++) {
        for (let face = 0; face < 2; face++) {
          const value = depth[i + face * plane] as number;
          view.setInt16(
            i * 4 + face * 2,
            Number.isFinite(value)
              ? Math.round(Math.max(-32768, Math.min(32766, value / unit)))
              : 32767,
            true,
          );
        }
      }
      const { gap, project } = contactField(layers);
      prior = next;
      return {
        support,
        gap,
        project,
        motion(x: number, y: number, z: number, out: Vector3): 0 | 1 | 2 {
          out.set(0, 0, 0);
          const column = Math.round((x - origin[0]) / cell);
          const row = Math.round((y - origin[1]) / cell);
          if (column < 0 || column >= w || row < 0 || row >= h) return 0;
          const k = row * w + column;
          const nearest =
            Math.abs(z - (depth[k] as number)) <= Math.abs(z - (depth[k + plane] as number))
              ? k
              : k + plane;
          if (Math.abs(z - (depth[nearest] as number)) > 2 * cell) return 0;
          const material = motion[nearest * 4] as 0 | 1 | 2;
          if (material) out.fromArray(motion, nearest * 4 + 1);
          return material;
        },
      };
    },
  };
}
