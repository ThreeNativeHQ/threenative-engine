#include "engine/renderer/material_uniforms.h"
#include <chrono>
#include <bit>
#include <cstdio>
using namespace tn::engine::shader;
int main(int argc,char**argv){
 unsigned n=argc>1?std::atoi(argv[1]):1000; int repeat=argc>2?std::atoi(argv[2]):16; unsigned rich=argc>3?std::atoi(argv[3]):1;
 std::vector<MaterialNodes> materials(n);
 for(unsigned i=0;i<n;++i) if(i%4!=0){ auto& m=materials[i]; m.colorNode=graph::uniform("colorTune",Type::f32(),{double(i)*0.01}); if(rich){m.positionNode=graph::uniform("movementTune",Type::f32(),{0.2});m.roughnessNode=graph::uniform("surfaceTune",Type::f32(),{0.8});m.emissiveNode=graph::uniform("glowTune",Type::f32(),{0.13});m.mrt.push_back({"mask",graph::uniform("maskTune",Type::f32(),{0.9})});}}
 std::vector<UniformField> fields;for(auto name:{"time","deltaTime","colorTune","movementTune","surfaceTune","glowTune","maskTune","other","unknown"})fields.emplace_back(name,Type::f32(),0,4);
 std::vector<BoundUniform> bindings;std::vector<double> values(n*fields.size()*16);
 for(int r=-3;r<repeat;++r){const auto start=std::chrono::steady_clock::now();
 for(unsigned frame=0;frame<16;++frame){std::array<double,2> clock{double(frame),0.016}; for(unsigned i=0;i<n;++i){bindMaterialUniforms(bindings,materials[i],clock);for(unsigned j=0;j<fields.size();++j){auto* u=findBoundUniform(bindings,fields[j]);values[(frame*n+i)*fields.size()+j]=u?u->values[0]:-1;}}}
 const auto end=std::chrono::steady_clock::now();uint64_t digest=1469598103934665603ull;for(double v:values)digest=(digest^std::bit_cast<uint64_t>(v))*1099511628211ull;
 if(r>=0)std::printf("%u %.6f %016llx\n",n,std::chrono::duration<double,std::milli>(end-start).count()/16,(unsigned long long)digest);
 }
}
