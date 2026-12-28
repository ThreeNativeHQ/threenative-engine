#include "engine/foundation/math/Primitives.h"
#include "engine/foundation/math/Matrix.h"
#include <bit>
#include <chrono>
#include <cstdio>
#include <vector>
#include <random>
#include <string>
using namespace tn::engine;
int main(int argc,char**argv){
 unsigned n=argc>1?std::atoi(argv[1]):4000;int repeats=argc>2?std::atoi(argv[2]):24; std::string mode=argc>3?argv[3]:"all";
 std::mt19937 random(731); std::uniform_real_distribution<double> pos(-2,2),radius(.001,.5);
 std::vector<Box3> boxes; std::vector<Sphere> spheres;
 for(unsigned i=0;i<n;++i){Vector3 p(pos(random),pos(random),pos(random));double r=radius(random);spheres.emplace_back(p,r);boxes.emplace_back().set(Vector3(p.x-r,p.y-r,p.z-r),Vector3(p.x+r,p.y+r,p.z+r));}
 Frustum f; f.setFromProjectionMatrix(Matrix4{});
 std::vector<unsigned char> hits(n*3*100);
 for(int r=-3;r<repeats;++r){
 auto start=std::chrono::steady_clock::now();
 for(unsigned loop=0;loop<100;++loop) { f.planes[0].constant=1.0+loop*0.001;
 const unsigned at=loop*n*3;
 if(mode=="all"||mode=="sphere") for(unsigned i=0;i<n;++i) hits[at+i]=f.intersectsSphere(spheres[i]);
 if(mode=="all"||mode=="box") for(unsigned i=0;i<n;++i) hits[at+n+i]=f.intersectsBox(boxes[i]);
 if(mode=="all"||mode=="point") for(unsigned i=0;i<n;++i) hits[at+2*n+i]=f.containsPoint(spheres[i].center);}
 auto end=std::chrono::steady_clock::now();uint64_t digest=1469598103934665603ull;for(auto x:hits)digest=(digest^x)*1099511628211ull;
 if(r>=0)std::printf("%u %.6f %016llx\n",n,std::chrono::duration<double,std::milli>(end-start).count()/100,(unsigned long long)digest);
 }
}
