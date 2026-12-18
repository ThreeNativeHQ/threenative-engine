import { smooth } from "./math.js";
import type { IScalpBody, IScalpField, IScalpHead } from "./types.js";

export const earColliders = [
  [-0.079, 1.588, 0.002, 0.016, 0.035, 0.022],
  [0.079, 1.588, 0.002, 0.016, 0.035, 0.022],
] as const;

// Outside radius of the fitted skin in portrait coordinates. A small polar
// texture lets every follower check the skin after its guide displacement.
// Rasterize triangles, not just the roots, to cover the sparse crown.
const w = 160;
const h = 96;
const turn = 2 * Math.PI;
export const scalpOrigin = [0, 1.61, 0.01] as const;
const unit = 0.2 / 255;

export function scalpField(body: IScalpBody, head?: IScalpHead): IScalpField {
  const p = head?.anchor ?? body.anchor;
  const t = body.triangles;
  const coordinates = new Float32Array(Math.min(p.length, 24049 * 3));
  for (let i = 0; i < coordinates.length; i += 3) {
    const x = p[i] ?? 0;
    const y = (p[i + 1] ?? 0) - scalpOrigin[1];
    const z = (p[i + 2] ?? 0) - scalpOrigin[2];
    coordinates[i] = w * (0.5 + Math.atan2(x, z) / turn) - 0.5;
    coordinates[i + 1] = h * (0.5 + Math.atan2(y, Math.hypot(x, z)) / Math.PI) - 0.5;
    coordinates[i + 2] = Math.hypot(x, y, z);
  }
  const data = new Uint8Array(w * h);
  const v = coordinates;
  for (let i = 0; i < t.length; i += 3) {
    const a = (t[i] as number) * 3;
    const b = (t[i + 1] as number) * 3;
    const c = (t[i + 2] as number) * 3;
    if (
      Math.max(a, b, c) >= v.length ||
      Math.max(p[a + 1] ?? 0, p[b + 1] ?? 0, p[c + 1] ?? 0) < 1.47
    )
      continue;
    const x = v[a] ?? 0;
    const y = v[a + 1] ?? 0;
    const dy = (v[b + 1] ?? 0) - y;
    const ey = (v[c + 1] ?? 0) - y;
    let dx = (v[b] ?? 0) - x;
    let ex = (v[c] ?? 0) - x;
    dx -= Math.round(dx / w) * w;
    ex -= Math.round(ex / w) * w;
    const det = dx * ey - ex * dy;
    if (Math.abs(det) < 1e-8) continue;
    for (
      let j = Math.max(0, Math.ceil(y + Math.min(0, dy, ey)));
      j <= Math.min(h - 1, y + Math.max(0, dy, ey));
      j += 1
    ) {
      for (let k = Math.ceil(x + Math.min(0, dx, ex)); k <= x + Math.max(0, dx, ex); k += 1) {
        const u = ((k - x) * ey - (j - y) * ex) / det;
        const q = (dx * (j - y) - dy * (k - x)) / det;
        if (u < 0 || q < 0 || u + q > 1) continue;
        const r = (1 - u - q) * (v[a + 2] ?? 0) + u * (v[b + 2] ?? 0) + q * (v[c + 2] ?? 0);
        const id = j * w + ((k + w) % w);
        data[id] = Math.max(data[id] ?? 0, Math.min(255, Math.ceil(r / unit)));
      }
    }
  }
  // Cap the pole where longitude is undefined. Leave the neck opening
  // alone, as the moving neck and shoulder contacts handle it.
  let crown = 0;
  for (let i = 0; i < v.length; i += 3) crown = Math.max(crown, (p[i + 1] ?? 0) - scalpOrigin[1]);
  const cap = Math.min(255, Math.ceil(crown / unit));
  for (let j = h - 1; j >= h - 5; j -= 1)
    for (let i = j * w; i < (j + 1) * w; i += 1) if (!data[i]) data[i] = cap;
  // Bridge narrow concavities around the ear rim. An edge between two
  // clear vertices can otherwise pass through the intervening ridge.
  const samples = data.slice();
  for (let j = 1; j < h - 1; j += 1) {
    for (let i = 0; i < w; i += 1) {
      const k = j * w + i;
      if (!samples[k]) continue;
      const azimuth = Math.abs(turn * ((i + 0.5) / w - 0.5));
      const rim = Math.hypot((azimuth - Math.PI * 0.5) / 0.43, ((j + 0.5) / h - 0.47) * 5.5);
      const extra = Math.round(5 * Math.max(0, 1 - rim * rim) ** 2);
      const spread = rim < 1 ? 3 : 1;
      for (let dy = -spread; dy <= spread; dy += 1) {
        for (let dx = -spread; dx <= spread; dx += 1) {
          const near = samples[(j + dy) * w + ((i + w + dx) % w)] ?? 0;
          const falloff = Math.max(Math.abs(dx), Math.abs(dy));
          if (near > (data[k] ?? 0) + falloff) data[k] = near - falloff;
        }
      }
      data[k] = Math.min(255, (data[k] ?? 0) + extra);
    }
  }
  return fromScalp(data);
}

// Below the jaw a grazing ray can hit the shoulder instead of the neck.
// Sample no lower than the last continuous ring of skull (about 52° down)
// and use its horizontal extent. Fade the correction over the last 14 mm
// where the dressed body field takes over. Keep the face radial.
const neckLatitude = -0.91;
const neckCos = Math.cos(neckLatitude);

export function fromScalp(data: Uint8Array): IScalpField {
  if (data.length !== w * h) throw new Error("Invalid fitted scalp dimensions");
  function project(points: Float32Array, k: number, margin = 0.002): void {
    const x = points[k] ?? 0;
    const y = (points[k + 1] ?? 0) - scalpOrigin[1];
    const z = (points[k + 2] ?? 0) - scalpOrigin[2];
    const r2 = x * x + y * y + z * z;
    if (y < -0.135 || r2 > 0.04 || r2 < 1e-12) return;
    const horizontal = Math.hypot(x, z);
    const neck =
      y < -0.041 && horizontal > 0.0001
        ? smooth(0.041, 0.067, -y) *
          (1 - smooth(0.3, 0.7, z / horizontal) * smooth(-0.114, -0.084, y))
        : 0;
    const latitude = Math.atan2(y, horizontal);
    const angle = latitude + neck * Math.max(0, neckLatitude - latitude);
    // Match the shader's pole convention when float32 rounds the origin.
    const u = w * (0.5 + Math.atan2(x, z + 1e-7) / turn) - 0.5;
    const q = Math.min(h - 1, Math.max(0, h * (0.5 + angle / Math.PI) - 0.5));
    const a = (Math.floor(u) + w) % w;
    const b = (a + 1) % w;
    const m = Math.floor(q) * w;
    const n = Math.min(m + w, (h - 1) * w);
    const s = u - Math.floor(u);
    const f = q - Math.floor(q);
    const skin =
      (((data[m + a] ?? 0) * (1 - s) + (data[m + b] ?? 0) * s) * (1 - f) +
        ((data[n + a] ?? 0) * (1 - s) + (data[n + b] ?? 0) * s) * f) *
      unit;
    const radius = skin + margin;
    if (!neck && r2 >= radius * radius) return;
    const len = Math.sqrt(r2);
    const radial = (1 - neck) * Math.max(0, radius / len - 1);
    const side = neck
      ? smooth(-0.135, -0.121, y) *
        Math.max(0, (skin * Math.max(neckCos, horizontal / len) + margin) / horizontal - 1)
      : 0;
    if (!radial && !side) return;
    const scale = 1 + radial + neck * side;
    points[k] = x * scale;
    points[k + 1] = y * (1 + radial) + scalpOrigin[1];
    points[k + 2] = z * scale + scalpOrigin[2];
  }
  return { data, w, h, project };
}

// Strands, lock cards and the game player use the same single texture query
// as the CPU. Replace only the outward push, preserving cuff compression.
export const scalpProjectionGLSL = `
vec3 projectScalp(vec3 p,vec3 r,float len,float margin){
  float horizontal=length(r.xz);
  float neck=0.;
  if(r.y<-.041&&horizontal>.0001){
    float face=smoothstep(.3,.7,r.z/horizontal)*smoothstep(-.114,-.084,r.y);
    neck=smoothstep(.041,.067,-r.y)*(1.-face);
  }
  float latitude=atan(r.y,horizontal);
  float angle=mix(latitude,max(latitude,${neckLatitude}),neck);
  vec2 uv=vec2(.5+atan(r.x,r.z+.0000001)/6.2831853,.5+angle/3.14159265);
  float skin=.2*textureLod(skinRadius,uv,0.).r;
  vec3 fitted=fitToScalp(p,r,len,skin+margin);
  if(neck==0.)return fitted;
  float radial=max(0.,(skin+margin)/len-1.);
  float radius=skin*max(${neckCos},horizontal/len)+margin;
  float side=smoothstep(-.135,-.121,r.y)*max(0.,radius/horizontal-1.);
  return fitted+neck*(vec3(r.x,0.,r.z)*side-r*radial);
}
`;
