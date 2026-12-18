import { smooth } from "../dna/mesh.js";

// Broad relief on either side of the front of the lower leg. The angular
// coordinate follows the neutral cross-section of each shin. Distances are
// measured on the reference body so a subsequent pose cannot move the detail.
export function shinGain(detail: { readonly shinDefinition?: number }) {
  const v = detail?.shinDefinition;
  return v !== undefined && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) * 0.01 : 0;
}

function bell(x: number) {
  return Math.exp(-x * x);
}

// Return radial displacement in metres. Positive u points outwards on
// either leg. Leave the calf, knee, ankle and the joint centres alone.
/**
 * Return the radial displacement in metres at a point on the neutral shin.
 * @situation Evaluate the same bind-space shin displacement used by the procedural sculpt.
 * @requires npm i @threenative/metahuman
 * @example const shift = shinDisplacement(0.235, 0.7, 0.7, 0.5);
 */
export function shinDisplacement(y: number, u: number, v: number, gain: number) {
  if (!gain || y <= 0.11 || y >= 0.43 || v <= 0) return 0;
  const a = (Math.atan2(u, v) * 180) / Math.PI;
  const band = (angle: number, radius: number, center: number, length: number) =>
    bell((a - angle) / radius) * bell((y - center) / length);
  const outer =
    0.93 * band(26, 18, 0.23, 0.082) +
    0.73 * band(61, 16, 0.23, 0.092) -
    1.67 * band(46, 13, 0.235, 0.055);
  const inner =
    0.51 * band(-23, 16, 0.235, 0.048) -
    1.17 * band(-45, 16, 0.215, 0.084) -
    1.36 * band(-32, 25, 0.164, 0.045) +
    0.5 * band(3, 23, 0.17, 0.054);
  return (
    0.001 *
    gain *
    (outer + inner) *
    smooth(0.11, 0.14, y) *
    smooth(0.43, 0.34, y) *
    smooth(0, 0.32, v)
  );
}

// The narrow part of each transition falls between mesh samples. Add
// only this residual as a surface gradient, in millimetres per millimetre,
// in both the live surface and normal-map baker. No change to base color.
/**
 * Analytic normal residual for the neutral shin valley.
 * @situation Apply the analytic shin-valley normal residual in a game-owned skin shader.
 * @requires npm i @threenative/metahuman
 * @example const vertexSnippet = shinGLSL;
 */
export const shinGLSL = `
uniform float shinDefinition;
vec3 shinValley(vec3 q,vec2 side,float y,float depth){
  vec2 tangent=vec2(side.y,-side.x);
  float u=dot(q.xz,tangent)/6.,v=(q.y-y)/48.;
  float h=depth*exp(-u*u-v*v)*smoothstep(6.,27.,dot(q.xz,side));
  return (2.*h)*vec3(tangent.x*u/6.,v/48.,tangent.y*u/6.);
}
float shinMask(vec3 p){
  return smoothstep(.112,.157,p.y)*(1.-smoothstep(.34,.42,p.y))*smoothstep(-.014,.015,p.z);
}
vec3 shinSlope(vec3 p){
  float gain=shinMask(p)*shinDefinition;
  if(gain<=0.)return vec3(0.);
  vec3 q=vec3(1000.*abs(p.x)-130.,1000.*p.y,1000.*p.z+7.);
  // Lean of the neutral shaft relative to the lower ankle.
  q.xz+=vec2(.03,.04)*(q.y-216.);
  vec3 d=shinValley(q,vec2(.71934,.69466),225.,1.76)
        +shinValley(q,vec2(-.62932,.77715),218.,1.23);
  return gain*vec3(sign(p.x)*d.x,d.y+dot(d.xz,vec2(.03,.04)),d.z);
}
`;
