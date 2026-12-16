// IanCadle/Ultra-Water 30ea65e water/bakeTextures.js, MIT. Bake the tile once, without a GL context.
import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  RGFormat,
  RepeatWrapping,
} from "three";
const size = 512;
let tile: Uint8Array | undefined;
function bake() {
  const fract = (x: number) => x - Math.floor(x);
  function cells(period: number, offset: number) {
    const sites = new Float32Array(period * period * 2);
    for (let i = 0; i < period * period; i++) {
      const a = fract((i % period) * 0.1031);
      const b = fract(Math.floor(i / period) * 0.103);
      const c = fract((i % period) * 0.0973);
      const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
      sites[2 * i] = fract((a + b + 2 * d) * (c + d));
      sites[2 * i + 1] = fract((a + c + 2 * d) * (b + d));
    }
    return (u: number, v: number, nearest = false) => {
      const x = u * period + offset;
      const y = v * period + offset;
      const i = Math.floor(x);
      const j = Math.floor(y);
      let f1 = 8;
      let f2 = 8;
      for (let k = j - 1; k <= j + 1; k++)
        for (let m = i - 1; m <= i + 1; m++) {
          const n = 2 * (((m + period) % period) + period * ((k + period) % period));
          const dx = m - x + (sites[n] as number);
          const dy = k - y + (sites[n + 1] as number);
          const d = dx * dx + dy * dy;
          if (d < f1) {
            f2 = f1;
            f1 = d;
          } else if (d < f2) f2 = d;
        }
      return nearest ? Math.sqrt(f1) : Math.sqrt(f2) - Math.sqrt(f1);
    };
  }
  const a = cells(9, 0);
  const b = cells(23, 0.5);
  const c = cells(61, 0);
  const d = cells(7, 0.3);
  const e = cells(17, 0.7);
  const f = cells(41, 0.1);
  const dome = (r: number) => Math.sqrt(Math.min(1, r * 2.2));
  const bytes = new Uint8Array(size * size * 2);
  for (let i = 0; i < size * size; i++) {
    const u = ((i % size) + 0.5) / size;
    const v = (Math.floor(i / size) + 0.5) / size;
    const lace = 1 - MathUtils.smoothstep(a(u, v), 0, 0.22);
    const fine = 1 - MathUtils.smoothstep(b(u, v), 0, 0.16);
    const bubbles = 1 - MathUtils.smoothstep(c(u, v, true), 0.15, 0.55);
    bytes[i * 2] =
      255 *
      MathUtils.clamp(
        0.85 * (lace * 0.55 + fine * 0.3 + bubbles * 0.25 + (1 - a(u, v, true)) * 0.25),
        0,
        1,
      );
    bytes[i * 2 + 1] = 255 * (dome(d(u, v)) * 0.5 + dome(e(u, v)) * 0.32 + dome(f(u, v)) * 0.18);
  }
  return bytes;
}
export function foamTexture() {
  tile ??= bake();
  const map = new DataTexture(tile, size, size, RGFormat);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}
