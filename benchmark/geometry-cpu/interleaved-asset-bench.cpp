#include "engine/assets/gltf/accessor_copy.h"
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <chrono>
#include <vector>
__attribute__((noinline)) void old(std::byte* out,const std::byte* src,size_t n,size_t stride,size_t item){
  if(stride==item)std::memcpy(out,src,n*item);
  else for(size_t i=0;i<n;++i)std::memcpy(out+i*item,src+i*stride,item);
}
__attribute__((noinline)) void next(std::byte* out,const std::byte* src,size_t n,size_t stride,size_t item){
  tn::engine::gltf::copyAccessorItems(out,reinterpret_cast<const uint8_t*>(src),n,stride,item);
}
struct Row{uint32_t item,stride,count,len;std::vector<std::byte> src,out;};
int main(int argc,char**argv){
 if(argc==2){
    for(size_t item=1;item<=64;++item)for(size_t stride:{item,item+1,item+4,item+19})
      for(size_t count:{size_t(1),size_t(2),size_t(17),size_t(257)})for(size_t align:{size_t(0),size_t(1),size_t(3)}){
        std::vector<std::byte> src(align+(count-1)*stride+item);
        for(size_t i=0;i<src.size();++i)src[i]=std::byte((i*71+item*13)%256);
        std::vector<std::byte> a(count*item+align+8,std::byte(0x55)),b=a;
        old(a.data()+align,src.data()+align,count,stride,item);
        next(b.data()+align,src.data()+align,count,stride,item);
        if(a!=b)return 3;
      }
    puts("PASS 3072 accessor cases: width, stride, count, unaligned offsets and untouched canaries");
    return 0;
 }
 std::ifstream in(argv[1],std::ios::binary); uint32_t n;in.read((char*)&n,4);
 std::vector<Row> rows(n);
 for(auto& r:rows){in.read((char*)&r.item,4);in.read((char*)&r.stride,4);in.read((char*)&r.count,4);in.read((char*)&r.len,4);r.src.resize(r.len);r.out.resize(r.count*r.item);in.read((char*)r.src.data(),r.len);}
 if(!in||n==0)return 2;
 int mode=std::atoi(argv[2]);
 for(int i=-3;i<24;++i){
   uint64_t h=1469598103934665603ull;
   auto start=std::chrono::steady_clock::now();
   for(int rep=0;rep<100;++rep)for(auto& r:rows){
     if(mode)next(r.out.data(),r.src.data(),r.count,r.stride,r.item);else old(r.out.data(),r.src.data(),r.count,r.stride,r.item);
   }
   auto end=std::chrono::steady_clock::now();
   for(auto& r:rows)for(auto x:r.out)h=(h^std::to_integer<unsigned>(x))*1099511628211ull;
   if(i>=0)printf("%.9f %016llx\n",std::chrono::duration<double,std::milli>(end-start).count()/100,(unsigned long long)h);
 }
}
