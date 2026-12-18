import type { BufferGeometry, Vector2, Vector3, Vector4 } from "three";

// CPU readings of the two terms the starter's teeth graph computes per vertex, so the playtest
// asserts measured values. They mirror `teeth.ts`; restyling that graph means updating these.

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Mean crown-sphere blocking: crown vertices see their adjacent and opposing crowns, tissue
 * kind 2 (the tongue) sees all 28 with a broader, doubled coverage^1.5 falloff.
 */
export function crownBlocking(geometry: BufferGeometry, spheres: readonly Vector4[]) {
  const p = geometry.getAttribute("position");
  const n = geometry.getAttribute("normal");
  const id = geometry.getAttribute("crownId");
  const tissue = geometry.getAttribute("tissue");
  let sum = 0;
  let count = 0;
  let max = 0;
  for (let v = 0; v < p.count; v++) {
    const crown = id.getX(v);
    const tongue = tissue.getX(v) > 1.5 && tissue.getX(v) < 2.5;
    if (crown < 0 && !tongue) continue;
    const row = crown > 13.5 ? 1 : 0;
    const column = crown - 14 * row;
    let total = 0;
    spheres.forEach((sphere, i) => {
      const otherRow = i > 13.5 ? 1 : 0;
      const distance = Math.abs(column - (i - 14 * otherRow));
      const pair =
        otherRow === row ? (distance > 0.5 && distance < 1.5 ? 1 : 0) : distance < 2.5 ? 1 : 0;
      const candidate = crown >= 0 ? pair : 1;
      if (!candidate) return;
      const ox = sphere.x - p.getX(v);
      const oy = sphere.y - p.getY(v);
      const oz = sphere.z - p.getZ(v);
      const d2 = Math.max(1e-10, ox * ox + oy * oy + oz * oz);
      const coverage = Math.min(1, (sphere.w * sphere.w) / d2);
      const along = (ox * n.getX(v) + oy * n.getY(v) + oz * n.getZ(v)) / Math.sqrt(d2);
      const facing = Math.min(1, Math.max(0, along * 0.703 + 0.297));
      total += (crown >= 0 ? coverage ** 2 : 2 * coverage ** 1.5) * facing;
    });
    const blocked = 1 - Math.exp(-2.8 * total);
    sum += blocked;
    max = Math.max(max, blocked);
    count++;
  }
  return { mean: sum / count, max };
}

/** Mean oral light gate for one light direction over the vertices `pick` selects. */
export function oralGate(
  geometry: BufferGeometry,
  light: Vector3,
  centre: Vector3,
  opening: Vector2,
  pick: (vertex: number) => boolean,
) {
  const p = geometry.getAttribute("position");
  const facing = smooth(0.03, 0.4, light.z);
  let sum = 0;
  let count = 0;
  for (let v = 0; v < p.count; v++) {
    if (!pick(v)) continue;
    const px = p.getX(v) - centre.x;
    const py = p.getY(v) - centre.y;
    const travel = Math.max(0, centre.z - p.getZ(v)) / Math.max(light.z, 0.0001);
    const hx = (px + light.x * travel) / Math.max(opening.x, 0.0001);
    const hy = (py + light.y * travel) / Math.max(opening.y, 0.0001);
    sum += (1 - smooth(0.55, 1.45, Math.hypot(hx, hy))) * facing;
    count++;
  }
  if (!count) throw new Error("Oral gate picked no vertex");
  return sum / count;
}
