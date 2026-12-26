#include "engine/renderer/renderer_internal.h"
#include <chrono>
#include <cstdio>
#include <random>
using namespace tn::engine;
int main(int argc,char**argv){
  unsigned n=std::atoi(argv[1]), mode=std::atoi(argv[2]);
  shader::StageModule vertex{shader::Stage::Vertex};
  for(const auto* name:{"position","normal","uv","color","wind","instanceColor","instanceMatrix0","instanceMatrix1","instanceMatrix2","instanceMatrix3"})
    vertex.attributes.push_back({name,0,shader::Type::vec(3)});
  if(mode==4 || mode==5) vertex.attributes.resize(3);
  std::vector<std::vector<DrawItem::CustomAttribute>> attrs(n);
  std::vector<DrawItem> items(n);
  for(unsigned i=0;i<n;++i) {
    auto& a=attrs[i];
    if(mode!=0){ a.push_back({"tangent",nullptr,false}); a.push_back({"uv1",nullptr,false}); a.push_back({"wind",nullptr,false}); a.push_back({"extra",nullptr,false}); }
    if(mode>=2 && mode<=3 && i%3==0) a.push_back({"wind",nullptr,true});
    if(mode==3){ a.push_back({"unrelated",nullptr,true}); a.push_back({"instanceColor",nullptr,true}); }
    if(mode==5) a={{"tangent",nullptr,true},{"uv1",nullptr,true},{"wind",nullptr,true}};
    if(mode==6) {a.clear(); for(const auto& v:vertex.attributes)a.push_back({v.name,nullptr,true});}
    items[i].attributes=&a;
  }
  // Independent brute-force oracle: duplicate names, absent names, and 64-bit boundary.
  if(argc>3){
    for(unsigned q=0;q<64;++q){
      shader::StageModule stage{shader::Stage::Vertex};
      std::vector<DrawItem::CustomAttribute> a;
      for(unsigned i=0;i<80;++i) stage.attributes.push_back({"a"+std::to_string((i+q)%43),i,shader::Type::vec(3)});
      for(unsigned i=0;i<25;++i) a.push_back({"a"+std::to_string((i*7+q)%51),nullptr,(i+q)%4==0});
      a.push_back({"a"+std::to_string((q+63)%43),nullptr,true});
      a.push_back({a.front().name,nullptr,true});
      uint64_t expected=0;
      for(unsigned i=0;i<64;++i) for(const auto& c:a)
        if(c.perInstance&&c.name==stage.attributes[i].name) expected|=uint64_t(1)<<i;
      DrawItem item;item.attributes=&a;
      if(instanceStepMask(stage,item)!=expected)return 1;
    }
    puts("PASS 64 masks: duplicates, missing names, live flags and bit 63");
    return 0;
  }
  for(int r=-3;r<32;++r){
    auto start=std::chrono::steady_clock::now();
    uint64_t h=1469598103934665603ull;
    for(unsigned f=0;f<32;++f)for(auto& item:items)h=(h^instanceStepMask(vertex,item))*1099511628211ull;
    auto end=std::chrono::steady_clock::now();
    if(r>=0)std::printf("%.9f %016llx\n",std::chrono::duration<double,std::milli>(end-start).count()/32,(unsigned long long)h);
  }
}
