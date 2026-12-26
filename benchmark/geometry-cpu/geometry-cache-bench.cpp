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
int main(int argc,char** argv) {
    const unsigned n=std::atoi(argv[1]), passes=std::atoi(argv[2]), reps=std::atoi(argv[3]);
    CompileDevice d;
    if (!d.device) return 1;
    GpuResources gpu(d.instance,d.device,d.queue,d.events,1);
    GeometryCache cache(gpu);
    std::vector<std::shared_ptr<BufferStore>> stores;
    std::vector<Handle> handles;
    waste::setDebugEnabled(false);
    for(unsigned i=0;i<n;++i){
        auto store=std::make_shared<BufferStore>(Scalar::U32,16);
        handles.push_back(cache.sync(*store,WGPUBufferUsage_Vertex));
        stores.push_back(std::move(store));
    }
    std::vector<unsigned> order(n);
    for (unsigned i=0;i<n;++i) order[i]=i;
    if (argc>4 && std::atoi(argv[4])) {
        std::mt19937 rng(728);
        std::shuffle(order.begin(), order.end(), rng);
    }
    cache.sweep();
    const auto startUploads=cache.stats().fullUploads;
    volatile uint64_t sink=0;
    for(int r=-3;r<int(reps);++r){
        auto begin=std::chrono::steady_clock::now();
        uint64_t digest=1469598103934665603ull;
        for(unsigned frame=0;frame<64;++frame) {
            for(unsigned pass=0;pass<passes;++pass) {
                for(unsigned i:order) {
                    auto h=cache.sync(*stores[i],WGPUBufferUsage_Vertex);
                    if(h.index!=handles[i].index || h.generation!=handles[i].generation) std::abort();
                    digest=(digest^h.index)*1099511628211ull;
                }
            }
        }
        auto end=std::chrono::steady_clock::now();
        if (cache.stats().fullUploads!=startUploads) std::abort();
        sink=digest;
        if(r>=0) std::printf("%.8f %016llx\n",std::chrono::duration<double,std::milli>(end-begin).count()/64,(unsigned long long)digest);
    }
}
