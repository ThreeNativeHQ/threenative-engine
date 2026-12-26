#include "engine/renderer/geometry_cache.h"
#include "engine/foundation/waste_counters.h"
#include "engine/foundation/handles.h"
#include <algorithm>
#include <random>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <vector>
using namespace tn::engine;
#include "device.inc"
int main(int argc,char**argv){
    CompileDevice d;
    if (!d.device) return 2;
    GpuResources gpu(d.instance,d.device,d.queue,d.events,1);
    GeometryCache cache(gpu);
    if(argc>4 && std::atoi(argv[4])==2) {
        alignas(BufferStore) std::byte storage[sizeof(BufferStore)];
        auto* s=std::construct_at(reinterpret_cast<BufferStore*>(storage), Scalar::U32, 4);
        cache.sync(*s,WGPUBufferUsage_Vertex);
        std::destroy_at(s);
        auto* t=std::construct_at(reinterpret_cast<BufferStore*>(storage), Scalar::F32, 5);
        bool refused=false;
        try { (void)cache.resolved(*t); } catch(const std::runtime_error& e) {
            refused=std::string_view(e.what()).starts_with("TN_RENDER_THREAD_UNSYNCED");
        }
        auto fresh=cache.sync(*t,WGPUBufferUsage_Vertex);
        const auto r=cache.resolved(*t);
        cache.forget(*t); std::destroy_at(t);
        if(!refused){std::fputs("RED: new store at reused address resolved dead buffer\n",stderr);return 1;}
        if(r.buffer.index!=fresh.index||r.buffer.generation!=fresh.generation||r.bytes!=20||r.scalar!=Scalar::F32){std::fprintf(stderr,"r=%u,%u bytes=%llu scalar=%u fresh=%u,%u\n",r.buffer.index,r.buffer.generation,(unsigned long long)r.bytes,unsigned(r.scalar),fresh.index,fresh.generation);return 3;}
        std::puts("PASS resolved identity");return 0;
    }
    const unsigned n=std::atoi(argv[1]), passes=std::atoi(argv[2]), reps=std::atoi(argv[3]);
    std::vector<std::shared_ptr<BufferStore>> stores;
    std::vector<Handle> handles;
    for(unsigned i=0;i<n;i++){
        auto store=std::make_shared<BufferStore>(i%2?Scalar::U32:Scalar::U16,16+i%7);
        handles.push_back(cache.sync(*store,WGPUBufferUsage_Vertex)); stores.push_back(std::move(store));
    }
    std::vector<unsigned> order(n);for(unsigned i=0;i<n;i++)order[i]=i;
    if(argc>4 && std::atoi(argv[4])){std::mt19937 rng(728);std::shuffle(order.begin(),order.end(),rng);}
    cache.sweep();
    // Prewarm as current frame sync does, including identity table growth.
    for(auto i:order)cache.sync(*stores[i],WGPUBufferUsage_Vertex);
    const auto before=cache.stats().fullUploads;
    for(int r=-3;r<int(reps);r++){
        const auto begin=std::chrono::steady_clock::now();
        uint64_t h=1469598103934665603ull;
        for(unsigned f=0;f<64;f++)for(unsigned p=0;p<passes;p++)for(auto i:order){
            auto v=cache.resolved(*stores[i]);
            if(v.buffer.index!=handles[i].index || v.buffer.generation!=handles[i].generation)std::abort();
            h=(h^v.bytes^uint64_t(v.scalar)^v.buffer.index)*1099511628211ull;
        }
        const auto end=std::chrono::steady_clock::now(); if(cache.stats().fullUploads!=before)std::abort();
        if(r>=0)std::printf("%.8f %016llx\n",std::chrono::duration<double,std::milli>(end-begin).count()/64,(unsigned long long)h);
    }
}
