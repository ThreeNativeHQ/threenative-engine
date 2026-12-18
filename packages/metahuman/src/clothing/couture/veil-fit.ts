import type { ICoutureBody } from "./couture.js";

// Fit the leading edge against a raster of the front of the neutral head.
export function veilProfile(body: ICoutureBody, scale: number) {
  const width = 161;
  const height = 104;
  const depth = new Float32Array(width * height);
  const p = body.positions;
  const s = 1000 / scale;
  const originY = body.head.y - 0.025 * scale;
  const rasterX = (i: number) => 80 + ((p[i] as number) - body.head.x) * s;
  const rasterY = (i: number) => ((p[i + 1] as number) - originY) * s;
  const rasterZ = (i: number) => ((p[i + 2] as number) - body.head.z) * s;
  for (let t = 0; t < body.indices.length; t += 3) {
    const i = (body.indices[t] as number) * 3;
    const j = (body.indices[t + 1] as number) * 3;
    const k = (body.indices[t + 2] as number) * 3;
    const x = rasterX(i);
    const y = rasterY(i);
    const z = rasterZ(i);
    const ax = rasterX(j) - x;
    const ay = rasterY(j) - y;
    const az = rasterZ(j) - z;
    const bx = rasterX(k) - x;
    const by = rasterY(k) - y;
    const bz = rasterZ(k) - z;
    if (Math.max(z, z + az, z + bz) < 20) continue;
    const det = ax * by - ay * bx;
    if (Math.abs(det) < 1e-6) continue;
    const right = Math.min(width - 1, x + Math.max(0, ax, bx));
    const top = Math.min(height - 1, y + Math.max(0, ay, by));
    for (let v = Math.max(0, Math.ceil(y + Math.min(0, ay, by))); v <= top; v++) {
      for (let u = Math.max(0, Math.ceil(x + Math.min(0, ax, bx))); u <= right; u++) {
        const a = ((u - x) * by - (v - y) * bx) / det;
        const b = ((v - y) * ax - (u - x) * ay) / det;
        if (a < 0 || b < 0 || a + b > 1) continue;
        const at = u + v * width;
        depth[at] = Math.max(depth[at] as number, z + a * az + b * bz);
      }
    }
  }

  // The binding bridges hollows beside the nose.
  return (x: number, y: number) => {
    let best = 0;
    for (
      let v = Math.max(0, Math.round(y) - 1502);
      v <= Math.min(height - 1, Math.round(y) - 1498);
      v++
    ) {
      for (let u = Math.max(-80, Math.round(x) - 14); u <= Math.min(80, Math.round(x) + 14); u++) {
        best = Math.max(
          best,
          (depth[80 + u + v * width] as number) - 0.048 * (u - x) ** 2 - 0.18 * (v + 1500 - y) ** 2,
        );
      }
    }
    return best;
  };
}
