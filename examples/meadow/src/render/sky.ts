import type { MeadowSurroundings } from "@threenative/procedural-environment/meadow";
import { BackSide, Mesh, SphereGeometry } from "three";
import {
  attribute,
  cameraPosition,
  float,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
  wgslFn,
} from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import type { Kernel } from "../terrain.js";
import type { IAir } from "./air.js";

const call = (source: string) => wgslFn(source) as unknown as (...values: unknown[]) => Kernel;

/** One smoke column's local frame at a ray: (across, up, bend, width). `s` is (azimuth, base, width). */
const plumeFrame = call(`
fn skyPlume(d: vec3f, s: vec3f, warp: vec2f) -> vec4f {
  let az = atan2(d.x, -d.z) - s.x; let y = d.y / length(d.xz) - s.y;
  let k = max(y, 0.0) / 0.36;
  return vec4f(az, y, az - k * k * 0.09 - warp.x * 0.16 * (0.2 + k), s.z + 0.115 * pow(k, 0.75));
}`);
/** Density and light of a column from its frame and puff noise. */
const plumeBody = call(`
fn skyPlumeBody(q: vec4f, puff: f32) -> vec2f {
  if (q.y < 0.0 || q.y > 0.42 || abs(q.x) > 0.45) { return vec2f(0.0); }
  let k = q.y / 0.36; let e = 1.0 - abs(q.z) / q.w;
  let den = smoothstep(0.0, 0.42, e + (puff - 0.5) * 1.5 - 0.15) * (1.0 - smoothstep(0.55, 1.05, k + (puff - 0.5) * 0.5)) * smoothstep(0.0, 0.02, q.y);
  return vec2f(den, clamp(0.35 - q.z / q.w * 0.5 + (puff - 0.45) * 1.6, 0.0, 1.0));
}`);
/** Haze to blue, thin cloud and the sun. n: (cloud a.r, cloud b.g). */
const skyBody = call(`
fn skyBody(d: vec3f, light: mat4x4f, n: vec2f) -> vec3f {
  let sun = light[1].xyz; let y = max(d.y, 0.0); let toSun = clamp(dot(d, sun), 0.0, 1.0);
  let fog = light[0].rgb * mix(vec3f(1.0), vec3f(1.35, 1.2, 1.0), pow(toSun, 6.0));
  var c = mix(fog * 1.04, vec3f(0.135, 0.235, 0.40) * light[3].b, 1.0 - exp(-y * 3.6));
  let cloud = smoothstep(0.42, 0.86, n.x * 0.62 + n.y * 0.48) * smoothstep(0.01, 0.16, y);
  c = mix(c, vec3f(0.78, 0.80, 0.82) * (0.25 + 0.24 * light[2].g), cloud * 0.62);
  return c + light[2].rgb * (pow(toSun, 350.0) * 0.8 + pow(toSun, 9.0) * 0.045);
}`);
/** Smoke over the sky. s: the two columns as (density, light) pairs, far then near. */
const skySmoke = call(`
fn skySmoke(sky: vec3f, s: vec4f, blue: f32) -> vec3f {
  var c = mix(sky, mix(vec3f(0.085, 0.092, 0.10), vec3f(0.32, 0.33, 0.34), s.y) * blue * 0.9, s.x * 0.8);
  c = mix(c, mix(vec3f(0.06, 0.066, 0.074), vec3f(0.27, 0.28, 0.29), s.w) * blue * 0.9, s.z * 0.9);
  return c;
}`);
/** Woodland on the horizon hides the edge of the terrain. n: noise at three widths. */
const skyWood = call(`
fn skyWood(sky: vec3f, d: vec3f, haze: vec3f, n: vec3f) -> vec3f {
  let hgt = 0.010 + 0.030 * n.x + 0.014 * n.y + 0.008 * n.z;
  let el = d.y / length(d.xz);
  let wood = 1.0 - smoothstep(hgt - 0.0018, hgt + 0.0018, el);
  return mix(sky, mix(vec3f(0.035, 0.05, 0.03), haze, 0.62), wood);
}`);

/** Haze, streaked cloud, two smoke columns and a far tree line, on a sphere round the eye. */
export function createSky(world: MeadowSurroundings, air: IAir, clock: Kernel): Mesh {
  const eye = cameraPosition as unknown as Kernel;
  const place = attribute("position", "vec3") as unknown as Kernel;
  const material = new MeshBasicNodeMaterial({ depthWrite: false, side: BackSide });
  material.positionNode = place.mul(1500).add(eye) as never;
  const d = (varying(place as never) as Kernel).normalize().toVar();
  const N = (x: Kernel, y: Kernel | number): Kernel =>
    (texture(world.noise, vec2(x as never, y as never)) as unknown as Kernel).level(float(0));
  const flat = d.xz.div(d.y.max(0).add(0.16));
  const a = N(
    flat.x.mul(0.055).add(clock.mul(0.0006)),
    flat.y.mul(0.11).add(clock.mul(0.0006)),
  ).toVar();
  const b = N(
    flat.x.mul(0.19).add(a.r.mul(0.15)).sub(clock.mul(0.001)),
    flat.y.mul(0.34).add(a.g.mul(0.15)).sub(clock.mul(0.001)),
  );
  const plume = (azimuth: number, base: number, width: number, seed: number): Kernel => {
    const t = clock.mul(0.006);
    const frame = plumeFrame(d, vec3(azimuth, base, width), vec2(0, 0)).toVar();
    const warp = N(
      frame.x.mul(0.9).add(seed),
      frame.y
        .mul(0.7)
        .add(seed * 0.7)
        .sub(t),
    )
      .rg.sub(0.5)
      .toVar();
    const near = N(
      frame.x.mul(2.3).add(warp.x.mul(0.3)).add(seed),
      frame.y.mul(2.3).add(warp.y.mul(0.3)).sub(t.mul(3)),
    ).r;
    const fine = N(
      frame.x.mul(6.1).add(warp.x.mul(0.5)).sub(seed),
      frame.y.mul(6.1).add(warp.y.mul(0.5)).sub(t.mul(5)),
    ).g;
    return plumeBody(
      plumeFrame(d, vec3(azimuth, base, width), warp),
      near.mul(0.65).add(fine.mul(0.35)),
    );
  };
  const far = plume(-0.26, 0.02, 0.02, 0.63);
  const close = plume(0.37, 0.015, 0.022, 0.2);
  const light = world.lightColumns(air.haze);
  const turn = (d.x.atan(d.z.negate()) as Kernel).div(Math.PI * 2).toVar();
  const smoky = skySmoke(
    skyBody(d, light, vec2(a.r, b.g)),
    vec4(far.x, far.y, close.x, close.y),
    world.nodes.skyColor.z,
  );
  const sky = skyWood(
    smoky,
    d,
    air.haze.xyz,
    vec3(N(turn.mul(3), 0.3).r, N(turn.mul(21), 0.7).g, N(turn.mul(90), 0.1).b),
  );
  material.colorNode = air.finish(sky, d.add(eye), eye, 0) as never;
  const mesh = new Mesh(new SphereGeometry(1, 48, 24), material);
  mesh.name = "sky";
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}
