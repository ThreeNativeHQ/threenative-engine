#include "engine/foundation/math/Primitives.h"
#include "engine/foundation/math/Matrix.h"
#include <bit>
#include <chrono>
#include <cstdio>
#include <vector>
#include <random>
using namespace tn::engine;
int main(int argc,char**argv){
 const unsigned n=argc>1?std::atoi(argv[1]):4000; const int repeats=argc>2?std::atoi(argv[2]):16;
 std::mt19937 random(731); std::uniform_real_distribution<double> pos(-2,2),radius(.001,.5);
 std::vector<Box3> boxes; std::vector<Matrix4> matrices;
 for(unsigned i=0;i<n;++i){Vector3 p(pos(random),pos(random),pos(random));double r=radius(random);boxes.emplace_back().set(Vector3(p.x-r,p.y-r,p.z-r),Vector3(p.x+r,p.y+r,p.z+r)); Matrix4 m; m.set(0.5,0.3,0,p.x,0,0.7,-0.2,p.y,0.25,0,0.5,p.z,0,0,0,1);matrices.push_back(m);}
 std::vector<Box3> results(n*32);
 for(int r=-3;r<repeats;++r){ 
 auto start=std::chrono::steady_clock::now();
 for(unsigned loop=0;loop<32;++loop)for(unsigned i=0;i<n;++i){matrices[i].elements[12]+=.001;results[loop*n+i].copy(boxes[i]).applyMatrix4(matrices[i]);}
 auto end=std::chrono::steady_clock::now();uint64_t digest=1469598103934665603ull;for(auto& b:results)for(double v:{b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z})digest=(digest^std::bit_cast<uint64_t>(v))*1099511628211ull;
 if(r>=0) std::printf("%u %.6f %016llx\n",n,std::chrono::duration<double,std::milli>(end-start).count()/32,(unsigned long long)digest);
 }
}
