#include <webgpu/webgpu.h>
#include "mystral/webgpu_compat.h"

#include <iostream>

// The same production helper used by all surface acquisition paths. No device or display
// is needed: a suboptimal image is usable, while timeout/lost/outdated remain failures.
int main() {
    if (!wgpuSurfaceTextureStatusIsSuccess(WGPUSurfaceGetCurrentTextureStatus_Success_Compat)) {
        std::cerr << "optimal surface acquisition was rejected\n";
        return 1;
    }
#if defined(MYSTRAL_WEBGPU_DAWN) || defined(MYSTRAL_WEBGPU_WGPU_MODERN)
    if (!wgpuSurfaceTextureStatusIsSuccess(WGPUSurfaceGetCurrentTextureStatus_SuccessSuboptimal)) {
        std::cerr << "suboptimal surface acquisition was rejected\n";
        return 1;
    }
    if (wgpuSurfaceTextureStatusIsSuccess(WGPUSurfaceGetCurrentTextureStatus_Error)) return 2;
#endif
#if defined(MYSTRAL_WEBGPU_WGPU_MODERN)
    // Pinned Dawn folds these failures into Error; only wgpu declares distinct statuses.
    if (wgpuSurfaceTextureStatusIsSuccess(WGPUSurfaceGetCurrentTextureStatus_OutOfMemory)) return 2;
    if (wgpuSurfaceTextureStatusIsSuccess(WGPUSurfaceGetCurrentTextureStatus_DeviceLost)) return 2;
#endif
    for (const auto status : {WGPUSurfaceGetCurrentTextureStatus_Timeout,
                              WGPUSurfaceGetCurrentTextureStatus_Outdated,
                              WGPUSurfaceGetCurrentTextureStatus_Lost,
                              WGPUSurfaceGetCurrentTextureStatus_Force32}) {
        if (wgpuSurfaceTextureStatusIsSuccess(status)) {
            std::cerr << "failed surface acquisition was accepted\n";
            return 2;
        }
    }
    // Exactly one failure is recoverable: Outdated names a stale swapchain, and the acquire path
    // rebuilds it. Treating it like the dead ends would restore the perpetual post-resize failure.
    if (!wgpuSurfaceTextureStatusNeedsReconfigure(WGPUSurfaceGetCurrentTextureStatus_Outdated)) {
        std::cerr << "outdated surface acquisition was not recognised as recoverable\n";
        return 3;
    }
#if defined(__ANDROID__)
    // Android loses the window itself; the host must rebuild the surface, not just the swapchain.
    if (!wgpuSurfaceTextureStatusNeedsSurfaceRebuild(WGPUSurfaceGetCurrentTextureStatus_Lost)) {
        std::cerr << "android lost surface acquisition was not recognised as rebuildable\n";
        return 4;
    }
#endif
    for (const auto status : {WGPUSurfaceGetCurrentTextureStatus_Success_Compat,
                              WGPUSurfaceGetCurrentTextureStatus_Timeout,
                              WGPUSurfaceGetCurrentTextureStatus_Lost,
                              WGPUSurfaceGetCurrentTextureStatus_Force32}) {
        if (wgpuSurfaceTextureStatusNeedsReconfigure(status)) {
            std::cerr << "only an outdated surface acquisition is recoverable\n";
            return 3;
        }
#if !defined(__ANDROID__)
        if (wgpuSurfaceTextureStatusNeedsSurfaceRebuild(status)) {
            std::cerr << "only android rebuilds a lost surface\n";
            return 4;
        }
#else
        if (status != WGPUSurfaceGetCurrentTextureStatus_Lost &&
            wgpuSurfaceTextureStatusNeedsSurfaceRebuild(status)) {
            std::cerr << "only a lost surface acquisition needs a rebuild\n";
            return 4;
        }
#endif
    }
    std::cout << "native surface acquisition status contract passed\n";
    return 0;
}
