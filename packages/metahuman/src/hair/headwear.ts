export interface IHeadwearFit {
  tilt: number;
  height: number;
  ease?: number;
}

export interface IVector4Target {
  set(x: number, y: number, z: number, w: number): unknown;
}

// The knit cuff in clothing/night/beanie.js, expressed in the fitted
// portrait's local frame. The head joint frame tilts another 3.25 degrees.
export function fitHeadwear<T extends IVector4Target>(
  target: T,
  fit: IHeadwearFit | null | undefined,
): T | unknown {
  if (!fit) return target.set(0, 0, 0, 0);
  const angle = ((32.25 + fit.tilt) * Math.PI) / 180;
  const up = Math.cos(angle);
  const back = Math.sin(angle);
  const height = up * 1.614 - back * 0.027 + (fit.height - 50) * 0.00034;
  return target.set(up, -back, height, 0.0015 + Math.max(0, fit.ease ?? 0) * 0.0008);
}

// Limit lift over the scalp in the last few centimetres below the cuff.
// Use the existing skin query after motion, leaving all groom data untouched.
export const headwearGLSL = `
#ifndef GAME_POSE
uniform vec4 hairCover;
#endif
vec3 fitToScalp(vec3 p,vec3 r,float len,float radius){
  float shift=max(0.,radius/len-1.);
  #ifndef GAME_POSE
  if(hairCover.w>0.&&radius>.02){
    vec3 limit=skinOrigin+r*((radius+hairCover.w)/len);
    // Measure the fall down the nape at the actual strand height. Using
    // the projected height would pull the free ends up into the cuff.
    float h=dot(vec2(p.y,limit.z),hairCover.xy)-hairCover.z;
    // The rolled opening dips at the back. Follow it until the yarn
    // has turned inward so long locks clear the underside as they fall.
    h+=.021*smoothstep(.024,.090,-r.z);
    float cover=smoothstep(-.045,-.004,h)*smoothstep(-.135,-.10,r.y);
    // The thick turned rib has room to keep the fringe full over
    // the forehead as it emerges from under the opening.
    float fringe=.013*smoothstep(.061,.105,r.z)*(1.-smoothstep(.004,.040,h));
    shift+=min(0.,(radius+hairCover.w+fringe)/len-1.)*cover;
    // A long lock can bridge the concave nape between scalp samples.
    // Guide it through the back opening horizontally, keeping its length.
    if(r.z<-.025){
      vec3 q=p+r*shift;
      float edge=dot(vec2(q.y,-.070),hairCover.xy)-hairCover.z;
      vec2 radial=q.xz-skinOrigin.xz;
      float tuck=smoothstep(-.068,-.019,edge)*smoothstep(.025,.061,-r.z);
      q.xz+=radial*min(0.,(.0685+hairCover.w)/length(radial)-1.)*tuck;
      return q;
    }
  }
  #endif
  return p+r*shift;
}
`;
