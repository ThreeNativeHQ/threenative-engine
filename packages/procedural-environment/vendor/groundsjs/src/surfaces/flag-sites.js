// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Match the two nearest sites returned by cell() in bake.js.
export const flagSites = (grid, jitter) => `
    vec2 grid=${grid}, delta=vec2(0.), nextDelta=vec2(0.);
    float first=10., second=10.;
    vec4 flag=vec4(0.);
    for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
      ivec2 site=ivec2(floor(grid))+ivec2(i,j);
      vec4 seed=hash4(site,239u);
      vec2 offset=grid-vec2(site)-0.5-${jitter}*(seed.xy-0.5);
      float dist=length(offset);
      if(dist<first){
        second=first; nextDelta=delta;
        first=dist; delta=offset; flag=seed;
      }else if(dist<second){
        second=dist; nextDelta=offset;
      }
    }
`
