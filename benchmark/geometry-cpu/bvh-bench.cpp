#include TN_BVH_SOURCE
#include <chrono>
#include <cstdio>
#include <bit>
using namespace tn::engine;
int main(int argc, char** argv) {
  const unsigned side = argc > 1 ? std::atoi(argv[1]) : 128;
  const int repeats = argc > 2 ? std::atoi(argv[2]) : 8;
  std::vector<double> xyz; std::vector<uint32_t> idx;
  for(unsigned y=0;y<=side;++y) for(unsigned x=0;x<=side;++x) {
    xyz.push_back(x);xyz.push_back(y);xyz.push_back(std::sin(x*0.1)*std::cos(y*0.1));
  }
  for(unsigned y=0;y<side;++y) for(unsigned x=0;x<side;++x) {
    const auto a=y*(side+1)+x; const auto b=a+side+1;
    idx.insert(idx.end(), {a,a+1,b,a+1,b+1,b});
  }
  auto p=BufferAttribute::fromFloats(xyz,3), ix=BufferAttribute::fromIndices(idx);
  for(int r=-2;r<repeats;++r) {
    auto begin=std::chrono::steady_clock::now();
    TriangleBVH tree(p,ix,{},0,idx.size());
    auto finish=std::chrono::steady_clock::now();
    uint64_t digest=1469598103934665603ull;
    const auto add=[&](double value){digest=(digest^std::bit_cast<uint64_t>(value))*1099511628211ull;};
    for(auto& n:tree.nodes) {
      add(n.bounds.min.x);add(n.bounds.min.y);add(n.bounds.min.z);
      add(n.bounds.max.x);add(n.bounds.max.y);add(n.bounds.max.z);
      add(n.begin);add(n.count);add(n.left);add(n.right);
    }
    for(auto v:tree.starts)add(v);
    if(r>=0)std::printf("%u %.6f %016llx\n",side,std::chrono::duration<double,std::milli>(finish-begin).count(),(unsigned long long)digest);
  }
}
