#include "engine/scene/geometry.h"
#include "engine/foundation/math/Primitives.h"
#include <bit>
#include <chrono>
#include <cstdio>
#include <cmath>
#include <cstdlib>
using namespace tn::engine;
uint64_t mix(uint64_t h,double v){return (h^std::bit_cast<uint64_t>(v))*1099511628211ull;}
int main(int argc,char**argv){
  const unsigned n=std::atoi(argv[1]), stride=std::atoi(argv[2]), mode=std::atoi(argv[3]);
  BufferGeometry geometry;
  std::vector<double> v(n*stride);
  uint32_t r=721;
  for(auto& x:v){r=r*1664525+1013904223; x=double(int32_t(r))/2147483648.0;}
  if(mode==2){v[3]=INFINITY; v[stride*3+1]=NAN;}
  auto attr=BufferAttribute::fromFloats(v,stride);geometry.setAttribute("position",attr);
  auto doBounds=[&](){
    if(mode==1){geometry.computeBoundingSphere(); auto& s=*geometry.boundingSphere;return mix(mix(mix(mix(0,s.center.x),s.center.y),s.center.z),s.radius);}
    geometry.computeBoundingBox(); const auto& b=*geometry.boundingBox;
    return mix(mix(mix(mix(mix(mix(0,b.min.x),b.min.y),b.min.z),b.max.x),b.max.y),b.max.z);
  };
  for(int i=-3;i<24;++i){
    auto start=std::chrono::steady_clock::now();
    uint64_t h=0;for(unsigned f=0;f<24;f++)h=(h^doBounds())*1099511628211ull;
    auto end=std::chrono::steady_clock::now();
    if(i>=0)std::printf("%.9f %016llx\n",std::chrono::duration<double,std::milli>(end-start).count()/24,(unsigned long long)h);
  }
}
