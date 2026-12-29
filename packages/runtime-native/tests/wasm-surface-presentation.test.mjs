import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";

const compiler = process.env.CXX || "c++";
const host = readFileSync(new URL("../src/engine/wasm/web_host.cpp", import.meta.url), "utf8");

function runProbe(body) {
  const directory = makeTempDirSync("tn-wasm-surface-");
  try {
    const source = join(directory, "probe.cpp");
    const executable = join(directory, "probe");
    writeFileSync(source, body);
    const built = spawnSync(compiler, ["-std=c++20", source, "-o", executable], { encoding: "utf8" });
    assert.equal(built.status, 0, built.error?.message ?? built.stderr);
    const result = spawnSync(executable, [], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr || `surface probe exited ${result.status}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("Wasm surface acquisition only creates views for successful status with a texture", () => {
  const acquire = host.match(/ {4}const auto acquire = \[&\]\(\) -> WGPUTextureView \{[\s\S]+?\n {4}\};/u);
  assert.ok(acquire);
  runProbe(`
#include <cstdio>
#include <stdexcept>
using WGPUTextureView = void*;
enum Status {
    SuccessOptimal = 1, SuccessSuboptimal, Timeout, Outdated, Lost, Error, OutOfMemory
};
constexpr auto WGPUSurfaceGetCurrentTextureStatus_Lost = Lost;
constexpr auto WGPUSurfaceGetCurrentTextureStatus_Timeout = Timeout;
struct WGPUSurfaceTexture { void* texture; Status status; };
int surface = 0, madeViews = 0, configurations = 0;
bool hasTexture = true;
Status requested = SuccessOptimal;
int resource;
void wgpuSurfaceGetCurrentTexture(int, WGPUSurfaceTexture* frame) {
    *frame = {hasTexture ? &resource : nullptr, requested};
}
void* wgpuTextureCreateView(void*, void*) { ++madeViews; return &resource; }
void wgpuTextureRelease(void*) {}
void configureWebSurface() { ++configurations; }
bool wgpuSurfaceTextureStatusIsSuccess(Status status) {
    return status == SuccessOptimal || status == SuccessSuboptimal;
}
bool wgpuSurfaceTextureStatusNeedsReconfigure(Status status) { return status == Outdated; }
void* present() {
    WGPUSurfaceTexture frame = {};
    WGPUTextureView view = nullptr;
    ${acquire[0]}
    return acquire();
}
int main() {
    for (auto status : {Timeout, Outdated, Lost, Error, OutOfMemory}) {
        requested = status;
        try {
            if (present()) return 10 + status;
            if (status == Error || status == OutOfMemory) return 20 + status;
        } catch (const std::runtime_error& error) {
            if (status != Error && status != OutOfMemory) return 30 + status;
            if (std::string(error.what()).find("TN_WASM_SURFACE:") != 0) return 40 + status;
        }
        if (madeViews != 0) return 50 + status;
    }
    if (configurations != 2) return 60;
    for (auto status : {SuccessOptimal, SuccessSuboptimal}) {
        requested = status;
        if (!present()) return 70 + status;
    }
    hasTexture = false;
    try { present(); return 80; } catch (const std::runtime_error&) {}
    return madeViews != 2 ? 81 : 0;
}
`);
});

test("Wasm starts each hold and release with a fresh presentation serial", () => {
  const hold = host.match(/extern "C" void tnw_web_set_presentation_hold\([^)]*\) \{[\s\S]+?\n\}/u);
  assert.ok(hold);
  runProbe(`
bool presentationHeld = false;
bool pageInUse = false;
unsigned long long firstPresentedSerial = 42;
struct Renderer {
    void deferUncompiledDraws(bool) {}
    void setPresentationRevealed(bool) {}
    void paceGeometry(bool on) { paced = on; }
    int paced = -1;
} drawn;
Renderer* renderer = &drawn;
${hold[0]}
int main() {
    tnw_web_set_presentation_hold(1);
    if (!presentationHeld || firstPresentedSerial != 0) return 1;
    if (drawn.paced != 0) return 4;  // behind the cover geometry goes out at full speed
    firstPresentedSerial = 43;
    tnw_web_set_presentation_hold(1);
    if (firstPresentedSerial != 43) return 2;
    tnw_web_set_presentation_hold(0);
    if (drawn.paced != 1) return 5;
    pageInUse = true;
    tnw_web_set_presentation_hold(1);
    if (drawn.paced != 1) return 6;  // a player who uses the menu keeps a page that answers
    tnw_web_set_presentation_hold(0);
    return presentationHeld || firstPresentedSerial != 0 ? 3 : 0;
}
`);
});

test("renderer rejects invalid texture descriptors before the GPU create call", () => {
  const material = readFileSync(
    new URL("../src/engine/renderer/renderer_material.cpp", import.meta.url),
    "utf8",
  );
  const create = material.match(/WGPUTexture Renderer::createMaterialTexture\([^)]*\) \{[\s\S]+?\n\}/u);
  assert.ok(create);
  runProbe(`
#include <algorithm>
#include <cstdint>
#include <stdexcept>
using WGPUTexture = void*;
enum { WGPUTextureDimension_2D, WGPUTextureDimension_3D };
enum { WGPUTextureFormat_RGBA8Unorm, WGPUTextureFormat_RGBA8UnormSrgb, WGPUTextureFormat_RGBA16Float,
       WGPUTextureFormat_RGBA32Float, WGPUTextureFormat_Depth32Float, WGPUTextureFormat_BC7RGBAUnorm };
constexpr auto WGPUTextureUsage_RenderAttachment = 1;
struct WGPUTextureDescriptor {
    int dimension;
    struct { uint32_t width, height, depth; } size;
    int format, usage;
    uint32_t mipLevelCount, sampleCount;
};
int gpuCreates = 0;
int allocation;
WGPUTexture wgpuDeviceCreateTexture(int, const WGPUTextureDescriptor*) {
    ++gpuCreates;
    return &allocation;
}
uint32_t mipLevelCount(uint32_t w, uint32_t h) {
    uint32_t levels = 1;
    for (auto size = std::max(w, h); size > 1; size >>= 1) ++levels;
    return levels;
}
namespace waste {
    struct Counters { int textureCreatedBytes; };
    Counters counters() { return {}; }
    void debugAdd(int, int) {}
}
struct Renderer {
    int device_ = 0;
    struct Limits {
        uint32_t maxTextureDimension2D = 32, maxTextureDimension3D = 16, maxTextureArrayLayers = 8;
    };
    Limits deviceLimits() { return {}; }
    struct MaterialTexture {
        struct Key {
            uint32_t width = 4, height = 4, depth = 1, levels = 1;
            int format = WGPUTextureFormat_RGBA8Unorm, usage = 0;
            bool volume = false, cube = false, array = false;
            int bytes() const { return 0; }
        };
    };
    WGPUTexture createMaterialTexture(const MaterialTexture::Key&);
};
${create[0]}
int main() {
    Renderer renderer;
    auto refuses = [&](Renderer::MaterialTexture::Key key) {
        try { renderer.createMaterialTexture(key); }
        catch (const std::runtime_error& error) {
            return std::string(error.what()).find("TN_NATIVE_TEXTURE_INVALID:") == 0;
        }
        return false;
    };
    if (!refuses({.width = 0})) return 1;
    if (!refuses({.height = 33})) return 2;
    if (!refuses({.levels = 5})) return 3;
    if (!refuses({.format = WGPUTextureFormat_BC7RGBAUnorm, .usage = WGPUTextureUsage_RenderAttachment})) return 4;
    if (gpuCreates != 0) return 5;
    return renderer.createMaterialTexture({}) && gpuCreates == 1 ? 0 : 6;
}
`);
});
