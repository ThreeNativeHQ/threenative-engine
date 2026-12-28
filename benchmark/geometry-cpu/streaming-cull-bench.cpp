#include "engine/scene/projected_cull.h"
#include "engine/scene/nodes.h"
#include "engine/scene/camera.h"
#include "engine/scene/geometry.h"
#include <chrono>
#include <cstdio>
#include <memory>
#include <vector>
using namespace tn::engine;
int main(int argc,char**argv) {
 const unsigned count=argc>1?std::atoi(argv[1]):10000; const int reps=argc>2?std::atoi(argv[2]):16;const unsigned churn=argc>3?std::atoi(argv[3]):1;
 auto scene=std::make_shared<Scene>(); auto geometry=std::make_shared<BufferGeometry>(); geometry->boundingSphere=std::make_shared<Sphere>(Vector3{},1);
 std::vector<std::shared_ptr<Group>> groups; const unsigned branches=100; unsigned leaves=count/branches;
 for(unsigned g=0;g<branches;++g){auto group=std::make_shared<Group>();scene->add(*group);groups.push_back(group);for(unsigned i=0;i<leaves;++i){auto mesh=std::make_shared<Mesh>(geometry,nullptr);mesh->position.set(double(i%15)-7,0,-1000-double(g));group->add(*mesh);}}
 auto camera=std::make_shared<PerspectiveCamera>(50,1,.1,5000); camera->updateMatrixWorld(); scene->updateMatrixWorld();
 ProjectedCull cull; cull.apply(*scene,*camera,true,720,2,true); cull.restore();
 uint64_t digest=0;
 for(int r=-3;r<reps;++r){
   double elapsed=0;digest=1469598103934665603ull;
   for(unsigned f=0;f<32;++f){
     std::vector<std::shared_ptr<Object3D>> transient;
     for(unsigned j=0;j<churn;++j){auto node=std::make_shared<Object3D>();groups[(f+j)%branches]->add(*node);transient.push_back(node);}
     auto t=std::chrono::steady_clock::now();
     const auto report=cull.apply(*scene,*camera,true,720,2,true);
     auto e=std::chrono::steady_clock::now();
     elapsed+=std::chrono::duration<double,std::milli>(e-t).count();
     for(auto x:{report.considered,report.culled,report.cameraAttached,report.marked,report.shadowCasters,report.withoutBounds,report.dynamicBounds,report.frustumCulled})digest=(digest^x)*1099511628211ull;
     for(auto& group:groups)for(auto* node:group->children)digest=(digest^node->visible())*1099511628211ull;
     cull.restore();for(auto& obj:transient)obj->removeFromParent();
   }
   if(r>=0)std::printf("%u %.6f %016llx\n",count,elapsed/32,(unsigned long long)digest);
 }
}
