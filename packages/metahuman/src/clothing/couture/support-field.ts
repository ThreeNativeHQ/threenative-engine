import { Quaternion, Vector3 } from "three";
import type { ICoutureLayer } from "./layer-light.js";

// Back-of-body depth in the spine frame. The sheet may always lift off the field.
export function supportField() {
  const pitch = 0.008;
  const width = 176;
  const height = 200;
  const map = new Float32Array(width * height);
  const point = new Vector3();
  const inverse = new Quaternion();
  function fit(
    spine: Vector3,
    rotation: Quaternion,
    body: Float32Array,
    layers: readonly ICoutureLayer[],
    gap: number,
  ) {
    inverse.copy(rotation).invert();
    map.fill(-1);
    function add(positions: Float32Array, margin: number) {
      for (let i = 0; i < positions.length; i += 3) {
        point.fromArray(positions, i).sub(spine).applyQuaternion(inverse);
        const u = width / 2 + point.x / pitch;
        const v = height - 42 + point.y / pitch;
        const d = -point.z + margin;
        if (d < -0.06 || u < 0 || u >= width || v < 0 || v >= height) continue;
        const x = Math.floor(u);
        const y = Math.floor(v);
        for (let b = Math.max(0, y - 2); b <= Math.min(height - 1, y + 3); b++) {
          const h = d - 0.0014 * (v - b) ** 2;
          for (let a = Math.max(0, x - 2); a <= Math.min(width - 1, x + 3); a++) {
            const n = a + b * width;
            map[n] = Math.max(map[n] as number, h - 0.0014 * (u - a) ** 2);
          }
        }
      }
    }
    add(body, 0.008 + gap);
    for (const layer of layers) add(layer.positions, 0.013 + gap + (layer.thickness ?? 0));
    const fall = 1.15 * pitch;
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const n = j * width + i;
        map[n] = Math.max(
          map[n] as number,
          j ? (map[n - width] as number) - fall : -1,
          i ? (map[n - 1] as number) - fall : -1,
        );
      }
    }
    for (let j = height - 1; j >= 0; j--) {
      for (let i = width - 1; i >= 0; i--) {
        const n = j * width + i;
        map[n] = Math.max(
          map[n] as number,
          j + 1 < height ? (map[n + width] as number) - fall : -1,
          i + 1 < width ? (map[n + 1] as number) - fall : -1,
        );
      }
    }
  }

  function resolve(
    p: Float32Array,
    start: number,
    end: number,
    spine: Vector3,
    rotation: Quaternion,
  ) {
    for (let i = start * 3; i < end * 3; i += 3) {
      point.fromArray(p, i).sub(spine).applyQuaternion(inverse);
      const u = width / 2 + point.x / pitch;
      const v = height - 42 + point.y / pitch;
      if (u < 0 || u >= width - 1 || v < 0 || v >= height - 1) continue;
      const a = Math.floor(u);
      const b = Math.floor(v);
      const k = a + b * width;
      const r = u - a;
      const t = v - b;
      const lo = (map[k] as number) * (1 - r) + (map[k + 1] as number) * r;
      const hi = (map[k + width] as number) * (1 - r) + (map[k + width + 1] as number) * r;
      const support = lo + (hi - lo) * t;
      if (-point.z < support) {
        point.z = -support;
        point.applyQuaternion(rotation).add(spine).toArray(p, i);
      }
    }
  }
  return { fit, resolve };
}
