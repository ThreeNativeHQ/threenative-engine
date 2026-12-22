#include "engine/renderer/frame_gpu_timer.h"
#include "traa.h"
#include "engine/renderer/pipeline_cache.h"
#include "engine/foundation/math/Matrix.h"
#include "engine/shader/wgsl_strip.h"
#include "mystral/webgpu_compat.h"
#include <algorithm>
#include <cstring>
#include <cmath>
#include <stdexcept>
#include <string_view>
#include <iomanip>
#include <sstream>

namespace tn::engine {
namespace {
TraaPass::Matrix inverse(const TraaPass::Matrix& a) {
    Matrix4 x; x.elements = a; x.invert(); return x.elements;
}
WGPUTextureView view(WGPUTexture texture) { return wgpuTextureCreateView(texture, nullptr); }
}

void TraaPass::enableDebugDump(uint64_t first, uint64_t last) {
    debugDump_ = std::make_unique<DebugDump>();
    debugDump_->first = first; debugDump_->last = last;
}

void TraaPass::stageDebugTexture(WGPUCommandEncoder encoder, WGPUTexture texture, const char* name) {
    if (!debugDump_ || history_.frame() < debugDump_->first || history_.frame() > debugDump_->last) return;
    const auto format = wgpuTextureGetFormat(texture);
    if (format != WGPUTextureFormat_RGBA16Float && format != WGPUTextureFormat_RG11B10Ufloat)
        throw std::runtime_error("TN_TRAA_DUMP_FORMAT_INVALID");
    const auto width = wgpuTextureGetWidth(texture), height = wgpuTextureGetHeight(texture);
    const uint32_t pitch = (width * (format == WGPUTextureFormat_RGBA16Float ? 8 : 4) + 255u) & ~255u;
    const uint64_t size = uint64_t(pitch) * height;
    WGPUBufferDescriptor desc{};
    desc.size = size; desc.usage = WGPUBufferUsage_CopyDst | WGPUBufferUsage_MapRead;
    auto buffer = wgpuDeviceCreateBuffer(device_, &desc);
    if (!buffer) throw std::runtime_error("TN_TRAA_DUMP_BUFFER_FAILED");
    debugDump_->pending.push_back({buffer, name, pitch, size, width, height, format});
    WGPUImageCopyTexture_Compat source{}; source.texture = texture; source.aspect = WGPUTextureAspect_All;
    WGPUImageCopyBuffer_Compat destination{}; destination.buffer = buffer;
    destination.layout.bytesPerRow = pitch; destination.layout.rowsPerImage = height;
    const WGPUExtent3D extent{width, height, 1};
    wgpuCommandEncoderCopyTextureToBuffer(encoder, &source, &destination, &extent);
}

// UE 5.8.3: Engine/Shaders/Private/VelocityShader.usf:61-87 draws a deformed mesh through its own vertex factory, and
// Engine/Shaders/Private/GpuSkinVertexFactory.ush:953-956 skins the previous position with last frame's bones.
shader::OutputPrograms traaVelocityPrograms(const shader::VertexVariant& variant) {
    shader::OutputPrograms out;
    using shader::Type;
    auto& v = out.vertex;
    const auto p = shader::localPosition(v, variant);
    const auto model = v.uniform("modelMatrix", Type::mat(4, 4));
    const auto view = v.uniform("viewMatrix", Type::mat(4, 4));
    const auto local = v.mul(view, v.mul(model, p));
    v.output("position", v.mul(v.uniform("projectionMatrix", Type::mat(4, 4)), local));
    v.output("currentClip", v.mul(v.mul(v.uniform("unjitteredProjection", Type::mat(4, 4)), v.mul(view, model)), p));
    const auto previousModelView = v.mul(v.uniform("previousView", Type::mat(4, 4)),
                                         v.uniform("previousModel", Type::mat(4, 4)));
    v.output("previousClip", v.mul(v.mul(v.uniform("previousProjection", Type::mat(4, 4)), previousModelView), p));
    auto& f = out.fragment;
    const auto current = f.varying("currentClip", Type::vec(4));
    const auto previous = f.varying("previousClip", Type::vec(4));
    f.output("color", f.construct(Type::vec(4), {
        f.sub(f.div(f.swizzle(current, "xy"), f.swizzle(current, "w")),
              f.div(f.swizzle(previous, "xy"), f.swizzle(previous, "w"))), f.constant(0.f), f.constant(1.f)}));
    v.linkVaryings(f);  // a position node's own varyings come first in the vertex stage
    return out;
}

std::array<float, 8> TraaPass::historyDepthRows(const Matrix& projection, const Matrix& view,
                                                const Matrix& previousWorld,
                                                const Matrix& previousInverseProjection) {
    Matrix4 composed;
    composed.elements = view;
    Matrix4 world, inverseProjection;
    world.elements = previousWorld;
    inverseProjection.elements = previousInverseProjection;
    composed.multiply(world).multiply(inverseProjection);
    std::array<float, 8> rows{};
    for (size_t column = 0; column < 4; ++column) {
        const double z = composed.elements[column * 4 + 2];
        const double w = previousInverseProjection[column * 4 + 3];
        rows[column] = float(projection[10] * z + projection[14] * w);
        rows[4 + column] = float(projection[11] * z + projection[15] * w);
    }
    return rows;
}

// TRAANode.setup() with the previous-depth camera transform composed on the host, WebGPU depth (0..1).
// The host composes previousWorld, view and previousInverseProjection into the two rows above, so the
// shader's previous depth is two dot products against the same clip position, not a camera chain.
// Out-of-image loads: depth reads zero, as upstream; a beauty neighbour reads (0, 0, 0, 1), which
// is what the browser returns there (WGSL leaves it implementation-defined; measured with TN_TRAA_DUMP).
// Counted frames record rejection/clipping only. Projection jitter has the opposite sign to UE's;
// depth uses nearest sampling and CPU-composed reprojection rows. The current radial filter shares
// its nine texels with the UE High clamp; incomplete motion uses responsive history.
// UE 5.8.3 TemporalAA.usf:2175-2190,2334-2343 rejects departed dynamic history; here only where the depth shows the
// surface left, so a mover that stops keeps its history instead of showing the input grid while it refills;
// a separate R8 target keeps the authored colour alpha intact.
// UE 5.8.3 TemporalAA.usf:1463-1478,1772-1808,1961-1990,2278: responsive history for incomplete motion.
const char* traaResolveWgsl() {
    static constexpr std::string_view source = R"WGSL(
struct Params {
    depthNumerator: vec4<f32>, depthDenominator: vec4<f32>,
    size: vec2<f32>, depthThreshold: f32, edgeDepthDiff: f32,
    maxVelocityLength: f32, subpixel: f32, count: f32, historyValid: f32,
    jitter: vec2<f32>, previousJitter: vec2<f32>,
}
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var beauty: texture_2d<f32>;
@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var velocity: texture_2d<f32>;
@group(0) @binding(4) var history: texture_2d<f32>;
@group(0) @binding(5) var previousDepth: texture_depth_2d;
@group(0) @binding(6) var linearSampler: sampler;
@group(0) @binding(7) var<storage, read_write> stats: array<atomic<u32>, 2>;
@group(0) @binding(8) var previousDynamic: texture_2d<f32>;
// RG11B10 keeps 6, 6 and 5 mantissa bits. History feeds itself, so a plain round drifts dark (or stalls a slow fade):
// add a random part of one step, then drop the bits the format has no room for, whatever way the adapter rounds.
// UE 5.8.3 Quantization.ush:13-44 and TemporalAA.usf:2388-2396 dither the same write by the same step sizes.
const narrowStep = vec3<f32>(0.015625, 0.015625, 0.03125);
fn quantizeHistory(color: vec3<f32>, pixel: vec2<f32>) -> vec3<f32> {
    let noise = fract(52.9829189 * fract(dot(pixel + 64.0 * u.jitter, vec2(0.06711056, 0.00583715))));
    let bounded = clamp(color, vec3(0.0), vec3(63488.0));
    let exponent = bitcast<vec3<f32>>(bitcast<vec3<u32>>(bounded) & vec3(0x7f800000u));
    let dithered = bounded + exponent * narrowStep * noise;
    return bitcast<vec3<f32>>(bitcast<vec3<u32>>(dithered) & vec3(0xfffe0000u, 0xfffe0000u, 0xfffc0000u));
}
struct Vertex { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn vs(@builtin(vertex_index) index: u32) -> Vertex {
    var positions = array<vec2<f32>, 3>(vec2(-1, -1), vec2(3, -1), vec2(-1, 3));
    let p = positions[index];
    return Vertex(vec4(p, 0, 1), p * vec2(0.5, -0.5) + 0.5);
}
fn clipAABB(current: vec4<f32>, old: vec4<f32>, low: vec4<f32>, high: vec4<f32>, slack: vec3<f32>) -> vec4<f32> {
    let center = (high.rgb + low.rgb) * 0.5;
    let extent = (high.rgb - low.rgb) * 0.5 + 1e-7 + slack;
    let delta = old - vec4(center, current.a);
    let unit = abs(delta.rgb / extent);
    let largest = max(max(unit.x, unit.y), unit.z);
    var bounded = old;
    if (largest > 1) { bounded = vec4(center, current.a) + delta / largest; }
    if (narrowHistory) { bounded = vec4(clamp(bounded.rgb, low.rgb, high.rgb), bounded.a); }
    return bounded;
}
const rgbToNeighborhood = mat3x3<f32>(vec3<f32>(1,2,-1), vec3<f32>(2,0,2), vec3<f32>(1,-2,-1));
const neighborhoodToRgb = mat3x3<f32>(vec3<f32>(.25), vec3<f32>(.25,0,-.25), vec3<f32>(-.25,.25,-.25));
struct Resolved { @location(0) color: vec4<f32>, @location(1) dynamic: vec2<f32>, @location(2) history: vec4<f32> }
// UE 5.8.3's five-tap Catmull-Rom history fetch (TextureSampling.ush:120-157, TemporalAA.usf:1868-1877): a bilinear fetch
// blurs the history at every fractional offset, so a fast pan softens it until the raw input wins.
fn catmullRomHistory(uv: vec2<f32>, size: vec2<f32>) -> vec4<f32> {
    let pixel = uv * size;
    let iuv = floor(pixel - 0.5) + 1.0;
    let f = pixel - iuv;
    let f2 = f * f;
    let s = (1.25 - f2) * f + 0.5;
    let t0 = (0.25 * f2 - 0.0625) * (1.125 - 0.5 * f2.yx);
    let w0 = t0 - 2.0 * f * t0;
    let w3 = t0 + 2.0 * f * t0;
    let inv = 1.0 / size;
    let c = (iuv - 0.5) * inv;
    let o = s * inv;
    return textureSampleLevel(history, linearSampler, c + vec2(-inv.x, o.y), 0.0) * w0.x +
           textureSampleLevel(history, linearSampler, c + vec2(2.0 * inv.x, o.y), 0.0) * w3.x +
           textureSampleLevel(history, linearSampler, c + o, 0.0) * (1.0 - w0.x - w3.x - w0.y - w3.y) +
           textureSampleLevel(history, linearSampler, c + vec2(o.x, -inv.y), 0.0) * w0.y +
           textureSampleLevel(history, linearSampler, c + vec2(o.x, 2.0 * inv.y), 0.0) * w3.y;
}
@fragment fn fs(input: Vertex) -> Resolved {
    let outputSize = vec2<f32>(textureDimensions(history));
    let upsampling = any(outputSize != u.size);
    let currentUV = input.uv - select(vec2<f32>(0), u.jitter / u.size, upsampling);
    let texel = clamp(vec2<i32>(floor(currentUV * u.size)), vec2<i32>(0), vec2<i32>(u.size) - 1);
    var closest = 2.0;
    var farthest = -1.0;
    var closestPosition = vec2<f32>(0);
    for (var x = -1; x <= 1; x++) {
        for (var y = -1; y <= 1; y++) {
            let neighbor = currentUV * u.size + vec2<f32>(f32(x), f32(y));
            let d = textureLoad(depth, vec2<i32>(neighbor), 0);
            if (d < closest) { closest = d; closestPosition = neighbor; }
            if (d > farthest) { farthest = d; }
        }
    }
    let motionSample = textureLoad(velocity, vec2<i32>(closestPosition), 0);
    let offset = motionSample.xy * vec2(0.5, -0.5);
    let historyUV = input.uv - offset;
    let previousDepthUV = historyUV - select(vec2<f32>(0), u.previousJitter / u.size, upsampling);
    let previousTexel = clamp(vec2<i32>(floor(previousDepthUV * u.size)), vec2<i32>(0), vec2<i32>(u.size) - 1);
    let d = textureLoad(previousDepth, previousTexel, 0);
    let previousClip = vec4(previousDepthUV * vec2(2, -2) + vec2(-1, 1), d, 1);
    let oldDepth = dot(u.depthNumerator, previousClip) / dot(u.depthDenominator, previousClip);
    let validUV = all(historyUV >= vec2(0)) && all(historyUV <= vec2(1));
    let edge = farthest - closest > u.edgeDepthDiff;
    // The depth test reprojects the previous depth through the camera only, so a mover driving away reads as disoccluded on
    // every pixel. Upsampled, a pixel with its own complete motion keeps its history and the neighbourhood clip rejects a
    // wrong one (UE 5.8.3 TemporalAA.usf:1715-1770 has no depth test).
    let disocclusion = closest - oldDepth > u.depthThreshold && !(upsampling && motionSample.z == 3);
    let dynamic = motionSample.z != 1;
    var dynamicNeighborhood = dynamic;
    var completeMotion = motionSample.z > 0.5;
    var transparentRim = false;
    var motionLow = vec2(1e30);
    var motionHigh = vec2(-1e30);
    if (upsampling) {
        // A gather at integer + .25 covers integer - 1 through integer. The four
        // overlapping quads cover the same clamped 3x3 footprint as the loads.
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let sampleVelocity = textureLoad(velocity, clamp(vec2<i32>(floor(currentUV * u.size)) + vec2<i32>(x, y), vec2<i32>(0), vec2<i32>(u.size) - 1), 0);
                completeMotion = completeMotion && sampleVelocity.z > 0.5;
                transparentRim = transparentRim || sampleVelocity.w < 0.5;
                motionLow = min(motionLow, sampleVelocity.xy); motionHigh = max(motionHigh, sampleVelocity.xy);
            }
        }
        if (!dynamicNeighborhood) {
            let nearestOrigin = vec2<f32>(vec2<i32>(closestPosition)) + 0.25;
            let nearest00 = textureGather(2, velocity, linearSampler, nearestOrigin / u.size);
            let nearest11 = textureGather(2, velocity, linearSampler, (nearestOrigin + vec2(1,1)) / u.size);
            // Gather x/z are left/up in the first quad and down/right in the second.
            dynamicNeighborhood = dynamicNeighborhood || any(nearest00.xz != vec2(1)) ||
                                  any(nearest11.xz != vec2(1));
        }
    }
    let highClamp = upsampling;
    // UE 5.8.3 Responsive AA (TemporalAA.usf:2277-2278), FSR2's reactive mask: a transparent draw has no motion of its
    // own and marks the motion alpha instead. Under it the resolve takes a quarter of the new frame. Its glow stays in
    // the history after it moves on, and the static clamp, wide on textured ground, keeps it: the mark decays in the
    // history mask over eight frames, and marked pixels clip like pixels near a mover.
    var responsive = false;
    var overlay = 0.0;
    var previousFlags = vec2<f32>(0);
    if (upsampling) { previousFlags = textureSampleLevel(previousDynamic, linearSampler, historyUV, 0).rg; }
    if (upsampling) {
        // The 3x3 footprint, as the complete-motion test reads it: a transparent rim spans the closest texel's neighbours.
        responsive = transparentRim;
        overlay = select(max(previousFlags.g - 0.125, 0.0), 1.0, responsive);
        dynamicNeighborhood = dynamicNeighborhood || overlay > 0;
    }
    let oldDynamic = previousFlags.r > 0;
    let departed = !dynamicNeighborhood && oldDynamic && disocclusion;
    let valid = u.historyValid != 0 && validUV && (edge || !disocclusion) && !departed;
    let counting = u.count != 0;
    if (counting && !valid) { atomicAdd(&stats[0], 1u); }
    var current: vec4<f32>;
    var moment1 = vec4<f32>(0);
    var moment2 = vec4<f32>(0);
    var low = vec4(1e30);
    var high = vec4(-1e30);
    var rgbLow = vec4(1e30);
    var rgbHigh = vec4(-1e30);
    var pixelWeight = 1.0;
    if (upsampling) {
        let centre = floor(currentUV * u.size);
        let upscale = outputSize / u.size;
        let radius = 1.51 - 0.21 * (max(upscale.x, upscale.y) - 1);
        // UE 5.8.3 adaptive filtering (TemporalAA.usf:2203-2224, 1463-1478): the current frame's kernel widens to a whole
        // input pixel where history is ignored and as the pixel moves, so a rejected or fast pixel shows the jittered
        // input averaged, not its raw noise (grass behind a walking enemy speckled).
        var filterScale = select(0.0, 1.0, valid) - length((input.uv - historyUV) * outputSize) * max(upscale.x, upscale.y) * 0.1;
        filterScale = max(filterScale, 1 / max(upscale.x, upscale.y));
        // UE 5.8.3 ComputePixelWeigth (TemporalAA.usf:1492-1523, 1687-1688, 2255): the output pixel takes the new frame in
        // proportion to its nearest input sample's kernel weight, u^2 r(u^2 |dKO|^2), so it accumulates the samples that land
        // on it, as full resolution does. A fixed weight blends the interpolated frame into every pixel: a purple enemy over
        // green grass smeared into a grey, speckled rim two pixels wide.
        let dKO = currentUV * u.size - (centre + 0.5);
        let u2 = max(upscale.x, upscale.y) * max(upscale.x, upscale.y) * filterScale * filterScale;
        let k2 = clamp(u2 * dot(dKO, dKO), 0.0, 1.0);
        pixelWeight = u2 * ((0.905 * k2 - 1.9) * k2 + 1.0);
        var sum = vec4<f32>(0);
        var weights = 0.0;
        var spread1 = vec4<f32>(0);
        var spread2 = vec4<f32>(0);
        var hueLow = vec2(1e30);
        var hueHigh = vec2(-1e30);
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let samplePosition = centre + vec2<f32>(f32(x), f32(y));
                let distance = samplePosition + 0.5 - currentUV * u.size;
                let delta = distance * upscale * filterScale;
                let x2 = clamp(dot(delta, delta), 0.0, 1.0);
                let weight = (0.905 * x2 - 1.9) * x2 + 1.0;
                let sourcePixel = vec2<i32>(samplePosition);
                let pixel = clamp(sourcePixel, vec2<i32>(0), vec2<i32>(u.size) - 1);
                let color = textureLoad(beauty, pixel, 0);
                sum += color * weight;
                weights += weight;
                let neighborhood = vec4(rgbToNeighborhood * color.rgb, color.a);
                spread1 += neighborhood; spread2 += neighborhood * neighborhood;
                let hue = neighborhood.yz / max(neighborhood.x, 0.02);
                hueLow = min(hueLow, hue); hueHigh = max(hueHigh, hue);
                if (highClamp && ((x == 0 && y == 0) || dot(distance, distance) < radius * radius)) {
                    low = min(low, neighborhood);
                    rgbLow = min(rgbLow, color); rgbHigh = max(rgbHigh, color);
                    high = max(high, neighborhood);
                }
            }
        }
        current = sum / weights;
        // UE 5.8.3 TemporalAA.usf:1715-1770 variance box (mean +/- 1.25 sigma, widened to the filtered sample) on a
        // still pixel that takes a mover's dilated motion: the sample-distance box spans both sides of the moving rim
        // and keeps the colour it uncovered. A moving surface itself (wind grass, a coin face) keeps the
        // sample-distance box, so its 0.72 detail is rebuilt from history.
        if (dynamicNeighborhood && textureLoad(velocity, texel, 0).z == 1) {
            let mean = spread1 / 9;
            let sigma = sqrt(abs(spread2 / 9 - mean * mean)) * 1.25;
            let filtered = vec4(rgbToNeighborhood * current.rgb, current.a);
            low = min(mean - sigma, filtered);
            high = max(mean + sigma, filtered);
        }
        // Where surfaces moving apart meet (a grass blade across a walking enemy, the enemy's rim), the box holds the
        // colours the input shows within half an output pixel: bilinear taps at the pixel's corners. Taps blend across
        // a real edge, so its antialiased mix stays inside; a pixel whose taps all land on the body clips the grey that
        // history diffused from a crossing blade. Nearest samples within one output pixel are too few at 0.72 and
        // stair-step edges; grass swaying as one keeps the sample-distance box and the detail it rebuilds.
        let motionEdge = length((motionHigh - motionLow) * vec2(0.5, -0.5) * outputSize) > 0.5 && length(hueHigh - hueLow) > 0.8;
        if (dynamicNeighborhood && motionEdge) {
            let filtered = vec4(rgbToNeighborhood * current.rgb, current.a);
            low = filtered; high = filtered; rgbLow = current; rgbHigh = current;
            for (var k = 0; k < 4; k++) {
                let corner = vec2(f32(k & 1) - 0.5, f32(k >> 1) - 0.5) / outputSize;
                let color = textureSampleLevel(beauty, linearSampler, currentUV + corner, 0.0);
                let neighborhood = vec4(rgbToNeighborhood * color.rgb, color.a);
                low = min(low, neighborhood); high = max(high, neighborhood);
                rgbLow = min(rgbLow, color); rgbHigh = max(rgbHigh, color);
            }
        }
    } else {
        current = textureSampleLevel(beauty, linearSampler, input.uv, 0.0);
    }
    var old = textureSampleLevel(history, linearSampler, historyUV, 0.0);
    if (upsampling) { old = max(catmullRomHistory(historyUV, outputSize), vec4(0)); }
    let motion = clamp(length((input.uv - historyUV) * u.size) / u.maxVelocityLength, 0.0, 1.0);
    var currentWeight = 0.05;
    if (u.subpixel != 0) {
        let phase = abs(fract(offset * u.size));
        let weight = max(phase, 1 - phase);
        currentWeight += (1 - weight.x * weight.y) / 0.75 * 0.25;
    }
    if (upsampling) { currentWeight *= pixelWeight; }
    if (upsampling && !completeMotion) { currentWeight = max(currentWeight, 0.25); }
    if (responsive) { currentWeight = max(currentWeight, 0.25); }
    currentWeight = select(1.0, clamp(currentWeight + motion, 0.0, 1.0), valid);
    let gamma = mix(0.5, 1.0, (1 - motion) * (1 - motion));
    var offsets = array<vec2<i32>, 8>(vec2(-1,-1), vec2(-1,1), vec2(1,-1), vec2(1,1),
        vec2(1,0), vec2(0,-1), vec2(0,1), vec2(-1,0));
    if (!highClamp) {
        let centreSample = select(current, textureLoad(beauty, texel, 0), upsampling);
        moment1 = centreSample;
        moment2 = centreSample * centreSample;
        for (var i = 0u; i < 8u; i++) {
            let neighbor = max(select(vec4(0.0, 0.0, 0.0, 1.0), textureLoad(beauty, texel + offsets[i], 0), all(texel + offsets[i] >= vec2<i32>(0)) && all(texel + offsets[i] < vec2<i32>(u.size))), vec4(0.0));
            moment1 += neighbor; moment2 += neighbor * neighbor;
        }
    }
    var clipped = old;
    // A channel the neighbourhood holds flat (the chroma of grey) has no extent, so one rounding step of a narrow history
    // there would shrink the whole history to the box centre: a silhouette lost its antialiasing. The shrink
    // allows that step, and the clip then clamps each channel to the true box, so no stale colour outlives it.
    let historyStep = select(vec3(0.0), old.rgb * narrowStep, narrowHistory);
    if (highClamp) {
        let historyColor = vec4(rgbToNeighborhood * old.rgb, old.a);
        // Near a mover, clip toward the box centre so history keeps its hue; elsewhere UE's per-channel clamp, which
        // leaves in-range channels alone and so keeps static edges resolved.
        let bounded = clipAABB(vec4(0, 0, 0, clamp(old.a, low.a, high.a)), historyColor, low, high,
                               vec3(historyStep.r + 2 * historyStep.g + historyStep.b, 2 * (historyStep.r + historyStep.b),
                                    historyStep.r + 2 * historyStep.g + historyStep.b));
        if (dynamicNeighborhood && any(bounded != historyColor)) { clipped = vec4(neighborhoodToRgb * bounded.rgb, bounded.a); }
        // Static history: UE's per-channel clamp (in-range channels stay, so static edges stay resolved), first in RGB,
        // then in YCoCg. YCoCg alone turns a white rim over red and dark grey or orange (the kart start lamps); RGB alone
        // keeps purple history over a grey wall, whose luma range spans every RGB channel.
        if (!dynamicNeighborhood) {
            let rgbBounded = clamp(old, rgbLow, rgbHigh);
            let rgbColor = vec4(rgbToNeighborhood * rgbBounded.rgb, rgbBounded.a);
            let both = clamp(rgbColor, low, high);
            clipped = select(rgbBounded, vec4(neighborhoodToRgb * both.rgb, both.a), any(both != rgbColor));
        }
    } else {
        let mean = moment1 / 9;
        let variance = sqrt(max(moment2 / 9 - mean * mean, vec4(0.0))) * gamma;
        low = mean - variance;
        high = mean + variance;
        clipped = clipAABB(clamp(mean, low, high), old, low, high, historyStep);
    }
    if (counting && valid && any(clipped.rgb != old.rgb)) { atomicAdd(&stats[1], 1u); }
    let compressedCurrent = current / (max(max(current.r, current.g), current.b) + 1);
    let compressedHistory = clipped / (max(max(clipped.r, clipped.g), clipped.b) + 1);
    let luminance = vec3(0.2126, 0.7152, 0.0722);
    let historyWeight = (1 - currentWeight) / (dot(compressedHistory.rgb, luminance) + 1);
    currentWeight /= dot(compressedCurrent.rgb, luminance) + 1;
    let resolved = (current * currentWeight + clipped * historyWeight) / max(currentWeight + historyWeight, 0.00001);
    // The same resolved colour becomes the next frame's history, written beside it rather than copied after the pass.
    var stored = resolved;
    if (narrowHistory) { stored = vec4(quantizeHistory(resolved.rgb, input.position.xy), 1.0); }
    return Resolved(resolved, vec2(select(0.f, 1.f, dynamic || (valid && oldDynamic)), overlay), stored);
}
)WGSL";
    static constexpr auto stripped = wgslStrip<wgslStripLength(source)>(source);
    return stripped.text;
}

// The camera's motion at each pixel: the point the depth buffer holds, in the jittered frame it was rasterised in, seen
// through the unjittered current and previous cameras. The same NDC difference the rigid velocity pass writes, so a
// rigid draw overwriting this target changes nothing but its own pixels. Alpha 1 marks a written velocity.
const char* traaFillWgsl() {
    static constexpr std::string_view source = R"WGSL(
struct Fill {
    inverseProjection: mat4x4<f32>, world: mat4x4<f32>, projection: mat4x4<f32>, view: mat4x4<f32>,
    previousView: mat4x4<f32>, previousProjection: mat4x4<f32>, size: vec2<f32>,
}
@group(0) @binding(0) var<uniform> u: Fill;
@group(0) @binding(1) var depth: texture_depth_2d;
struct Vertex { @builtin(position) position: vec4<f32> }
@vertex fn vs(@builtin(vertex_index) index: u32) -> Vertex {
    var positions = array<vec2<f32>, 3>(vec2(-1, -1), vec2(3, -1), vec2(-1, 3));
    return Vertex(vec4(positions[index], 0, 1));
}
@fragment fn fs(input: Vertex) -> @location(0) vec4<f32> {
    let uv = input.position.xy / u.size;
    let clip = vec4(uv.x * 2 - 1, 1 - uv.y * 2, textureLoad(depth, vec2<i32>(input.position.xy), 0), 1);
    let viewPoint = u.inverseProjection * clip;
    let worldPoint = u.world * vec4(viewPoint.xyz / viewPoint.w, 1);
    let current = u.projection * (u.view * worldPoint);
    let previous = u.previousProjection * (u.previousView * worldPoint);
    return vec4(current.xy / current.w - previous.xy / previous.w, 1.f, 1);
}
)WGSL";
    static constexpr auto stripped = wgslStrip<wgslStripLength(source)>(source);
    return stripped.text;
}

TraaPass::TraaPass(WGPUDevice device, WGPUQueue queue, TraaOptions options)
    : device_(device), queue_(queue), options_(options) {
    if (!(options.maxVelocityLength > 0) || !std::isfinite(options.maxVelocityLength) ||
        !std::isfinite(options.depthThreshold) || !std::isfinite(options.edgeDepthDiff))
        throw std::runtime_error("TN_TRAA_OPTIONS_INVALID");
    WGPUBufferDescriptor buffer{};
    buffer.size = 80; buffer.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    uniforms_ = wgpuDeviceCreateBuffer(device_, &buffer);
    // The counts of a counted frame. A pass whose owner reads them takes `setStatsBuffer`; the rest keep this one.
    buffer.size = 8; buffer.usage = WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc;
    ownStats_ = stats_ = wgpuDeviceCreateBuffer(device_, &buffer);
    buffer.size = 352; buffer.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    WGPUSamplerDescriptor sampler{};
    sampler.maxAnisotropy = 1;
    sampler.magFilter = sampler.minFilter = WGPUFilterMode_Linear;
    sampler.addressModeU = sampler.addressModeV = sampler.addressModeW = WGPUAddressMode_ClampToEdge;
    sampler_ = wgpuDeviceCreateSampler(device_, &sampler);
    narrowHistory_ = narrowSupported();
    buildResolvePipeline();
    WGPUColorTargetState color{}; color.format = WGPUTextureFormat_RGBA16Float; color.writeMask = WGPUColorWriteMask_All;
    buffer.size = 384 + 16;  // six matrices and the frame size, padded to the next 16 bytes
    fillUniforms_ = wgpuDeviceCreateBuffer(device_, &buffer);
    WGPUShaderModuleWGSLDescriptor_Compat fillWgsl{};
    WGPUShaderModuleDescriptor fillDesc{};
    setupShaderModuleWGSL(&fillDesc, &fillWgsl, traaFillWgsl());
    auto fillModule = wgpuDeviceCreateShaderModule(device_, &fillDesc);
    WGPUFragmentState fillFragment{}; fillFragment.module = fillModule; WGPU_SET_ENTRY_POINT(fillFragment, "fs");
    fillFragment.targetCount = 1; fillFragment.targets = &color;
    WGPURenderPipelineDescriptor fillPipeline{};
    fillPipeline.vertex.module = fillModule; WGPU_SET_ENTRY_POINT(fillPipeline.vertex, "vs");
    fillPipeline.fragment = &fillFragment; fillPipeline.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    fillPipeline.multisample.count = 1; fillPipeline.multisample.mask = 0xffffffffu;
    fillPipeline_ = wgpuDeviceCreateRenderPipeline(device_, &fillPipeline);
    wgpuShaderModuleRelease(fillModule);
    if (!fillPipeline_) throw std::runtime_error("TN_TRAA_PIPELINE_REFUSED: camera velocity");
}
bool TraaPass::narrowSupported() const {
    return wgpuDeviceHasFeature(device_, WGPUFeatureName_RG11B10UfloatRenderable);
}
void TraaPass::setHistoryAlpha(bool keep) {
    const bool narrow = !keep && narrowSupported();
    if (narrow == narrowHistory_) return;
    narrowHistory_ = narrow;
    if (layout_) wgpuBindGroupLayoutRelease(layout_);
    layout_ = nullptr;
    wgpuRenderPipelineRelease(pipeline_);
    buildResolvePipeline();
    if (!width_) return;
    const uint32_t width = width_, height = height_;
    width_ = 0;  // resize returns early at the same extent
    resize(width, height, outputWidth_, outputHeight_);
}
void TraaPass::buildResolvePipeline() {
    const std::string source = std::string("const narrowHistory = ") + (narrowHistory_ ? "true" : "false") + ";\n" +
                               traaResolveWgsl();
    WGPUShaderModuleWGSLDescriptor_Compat wgsl{};
    WGPUShaderModuleDescriptor moduleDesc{};
    setupShaderModuleWGSL(&moduleDesc, &wgsl, source.c_str());
    auto module = wgpuDeviceCreateShaderModule(device_, &moduleDesc);
    WGPUColorTargetState color{}; color.format = WGPUTextureFormat_RGBA16Float; color.writeMask = WGPUColorWriteMask_All;
    // Resolved colour, the motion mask, and the next frame's history beside the resolved colour: the pass writes the
    // history it will read, so neither it nor the mask is copied (PRD-755).
    WGPUColorTargetState colors[3] = {color, color, color}; colors[1].format = WGPUTextureFormat_RG8Unorm;
    colors[2].format = historyFormat();
    WGPUFragmentState fragment{}; fragment.module = module; WGPU_SET_ENTRY_POINT(fragment, "fs");
    fragment.targetCount = 3; fragment.targets = colors;
    WGPURenderPipelineDescriptor pipeline{};
    pipeline.vertex.module = module; WGPU_SET_ENTRY_POINT(pipeline.vertex, "vs");
    pipeline.fragment = &fragment; pipeline.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    pipeline.multisample.count = 1; pipeline.multisample.mask = 0xffffffffu;
    pipeline_ = wgpuDeviceCreateRenderPipeline(device_, &pipeline);
    wgpuShaderModuleRelease(module);
    if (!pipeline_) throw std::runtime_error("TN_TRAA_PIPELINE_REFUSED");
}
TraaPass::~TraaPass() {
    releaseTargets();
    if (layout_) wgpuBindGroupLayoutRelease(layout_);
    if (fillLayout_) wgpuBindGroupLayoutRelease(fillLayout_);
    wgpuRenderPipelineRelease(pipeline_); wgpuRenderPipelineRelease(fillPipeline_);
    wgpuBufferRelease(uniforms_); wgpuBufferRelease(fillUniforms_); wgpuBufferRelease(ownStats_);
    wgpuSamplerRelease(sampler_);
}
void TraaPass::releaseTargets() {
    fillGroups_.clear(); resolveGroups_.clear();  // they hold the views released here
    for (auto v : {historyView_[0], historyView_[1], historyDepthView_, resolveView_, velocityView_, dynamicView_[0],
                   dynamicView_[1]}) if (v) wgpuTextureViewRelease(v);
    for (auto t : {historyColor_[0], historyColor_[1], historyDepth_, resolve_, velocity_, dynamic_[0], dynamic_[1]})
        if (t) wgpuTextureRelease(t);
    for (auto& v : historyView_) v = nullptr;
    for (auto& v : dynamicView_) v = nullptr;
    for (auto& t : historyColor_) t = nullptr;
    for (auto& t : dynamic_) t = nullptr;
    historyDepthView_ = resolveView_ = velocityView_ = nullptr;
    historyDepth_ = resolve_ = velocity_ = nullptr;
    historySlot_ = 0;
}
void TraaPass::resize(uint32_t width, uint32_t height) {
    resize(width, height, width, height);
}
void TraaPass::resize(uint32_t width, uint32_t height, uint32_t outputWidth, uint32_t outputHeight) {
    if (!width || !height || !outputWidth || !outputHeight || width > outputWidth || height > outputHeight ||
        uint64_t(width) * 4 < outputWidth || uint64_t(height) * 4 < outputHeight)
        throw std::runtime_error("TN_TRAA_SIZE_INVALID: expected input/output fractions in [0.25, 1]");
    if (width == width_ && height == height_ && outputWidth == outputWidth_ && outputHeight == outputHeight_) return;
    releaseTargets(); width_ = width; height_ = height;
    outputWidth_ = outputWidth; outputHeight_ = outputHeight;
    history_.resize(0, width, height);
    history_.cameraCut(0); // an output-only resize invalidates colour history too
    // UE 5.8.3 SceneVisibility.cpp:5268-5295; r187 TRAANode.js:596 `computeHaltonOffsets(32)` fixes the count, so full
    // resolution jitters over all 32 offsets as three does; an upscaled pass keeps r185's denser prime count until
    // density needs more.
    const double upscale = std::max(double(outputWidth) / width, double(outputHeight) / height);
    jitterLength_ = upscale > 1.0 ? std::max(32u, uint32_t(std::ceil(8.0 * upscale * upscale))) : 32u;
    for (; upscale > 1.0; ++jitterLength_) {
        bool prime = true;
        for (uint32_t divisor = 2; divisor * divisor <= jitterLength_; ++divisor)
            if (jitterLength_ % divisor == 0) { prime = false; break; }
        if (prime) break;
    }
    auto texture = [&](WGPUTextureFormat format, bool output) {
        WGPUTextureDescriptor desc{}; desc.dimension = WGPUTextureDimension_2D;
        desc.size = {output ? outputWidth : width, output ? outputHeight : height, 1};
        desc.format = format; desc.mipLevelCount = desc.sampleCount = 1;
        desc.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding |
                     WGPUTextureUsage_CopySrc | WGPUTextureUsage_CopyDst;
        return wgpuDeviceCreateTexture(device_, &desc);
    };
    dynamic_[0] = texture(WGPUTextureFormat_RG8Unorm, true); dynamicView_[0] = view(dynamic_[0]);
    dynamic_[1] = texture(WGPUTextureFormat_RG8Unorm, true); dynamicView_[1] = view(dynamic_[1]);
    historyColor_[0] = texture(historyFormat(), true); historyView_[0] = view(historyColor_[0]);
    historyColor_[1] = texture(historyFormat(), true); historyView_[1] = view(historyColor_[1]);
    resolve_ = texture(WGPUTextureFormat_RGBA16Float, true); resolveView_ = view(resolve_);
    velocity_ = texture(WGPUTextureFormat_RGBA16Float, false); velocityView_ = view(velocity_);
    historyDepth_ = texture(WGPUTextureFormat_Depth32Float, false); historyDepthView_ = view(historyDepth_);
    graph_ = {};
    const graph::TextureDesc hdr{width, height, WGPUTextureFormat_RGBA16Float, WGPUTextureUsage_TextureBinding};
    const graph::TextureDesc outputHdr{outputWidth, outputHeight, WGPUTextureFormat_RGBA16Float, WGPUTextureUsage_TextureBinding};
    const graph::TextureDesc historyHdr{outputWidth, outputHeight, historyFormat(), WGPUTextureUsage_TextureBinding};
    const graph::TextureDesc depth{width, height, WGPUTextureFormat_Depth32Float, WGPUTextureUsage_TextureBinding};
    const auto beauty = graph_.external("beauty", hdr), z = graph_.external("depth", depth);
    const auto motion = graph_.external("velocity", hdr), old = graph_.external("traa-history", historyHdr);
    const auto oldZ = graph_.external("traa-previous-depth", depth), result = graph_.external("traa-resolve", outputHdr);
    const graph::TextureDesc mask{outputWidth, outputHeight, WGPUTextureFormat_RG8Unorm, WGPUTextureUsage_TextureBinding};
    const auto oldMask = graph_.external("traa-history-dynamic", mask), currentMask = graph_.external("traa-dynamic", mask);
    graph_.pass("traa-velocity", graph::PassKind::Render, {{z}}, {motion});
    graph_.pass("traa-resolve", graph::PassKind::Render, {{beauty}, {z}, {motion}, {old}, {oldZ}, {oldMask}}, {result, currentMask});
    const auto next = graph_.external("traa-next-history", historyHdr), nextZ = graph_.external("traa-next-depth", depth);
    const auto nextMask = graph_.external("traa-next-dynamic", mask);
    graph_.pass("traa-store-history", graph::PassKind::Render, {{result}, {z}, {currentMask}}, {next, nextZ, nextMask});
    if (!graph_.compile().ok()) throw std::runtime_error("TN_GRAPH_INVALID: TRAA");
}
TraaPass::Matrix TraaPass::begin(const Matrix& projection, const Matrix& world, const Matrix& view,
                                 const Matrix* viewProjection) {
    history_.beginRender(0, true);
    // Callers using raw Renderer::render (including test helpers) sometimes populate only matrixWorldInverse;
    // fillVelocity and historyDepthRows require a non-singular camera world matrix.
    const Matrix resolvedWorld = world[15] == 0 && view[15] != 0 ? inverse(view) : world;
    previousProjection_ = started_ ? projection_ : projection;
    previousWorld_ = started_ ? world_ : resolvedWorld;
    previousView_ = started_ ? view_ : view;
    previousInverseProjection_ = started_ ? inverseProjection_ : inverse(projection);
    projection_ = projection; world_ = resolvedWorld; view_ = view; started_ = true;
    Matrix jittered = projection;
    const auto jitter = traaJitter(history_.frame(), jitterLength_);
    previousJitter_ = jitter_;
    jitter_ = jitter;
    // Perspective setViewOffset changes column 2; orthographic changes the translation column.
    if (projection[11] == -1) { jittered[8] += 2 * jitter[0] / width_; jittered[9] -= 2 * jitter[1] / height_; }
    else { jittered[12] -= 2 * jitter[0] / width_; jittered[13] += 2 * jitter[1] / height_; }
    if (viewProjection) {
        // The game jittered its own camera (three's TRAANode setViewOffset): it drew with its sample offset, so the
        // resolve places its kernel with that one, read back from the projection, not with this pass's sequence.
        jittered = *viewProjection;
        if (projection[11] == -1)
            jitter_ = {(jittered[8] - projection[8]) * width_ / 2, (projection[9] - jittered[9]) * height_ / 2};
        else jitter_ = {(projection[12] - jittered[12]) * width_ / 2, (jittered[13] - projection[13]) * height_ / 2};
    }
    inverseProjection_ = inverse(jittered);
    if (debugDump_) {
        debugDump_->frame = history_.frame();
        debugDump_->width = width_; debugDump_->height = height_;
        std::ostringstream json; json << std::setprecision(17);
        json << "{\"frame\":" << history_.frame() << ",\"frameCount\":" << history_.frame() + 1
             << ",\"indexBase\":0,\"jitterIndex\":" << history_.frame() % jitterLength_
             << ",\"jitterPixels\":[" << jitter_[0] << ',' << jitter_[1] << "],\"projectionMatrix\":[";
        for (size_t i = 0; i < jittered.size(); ++i) json << (i ? "," : "") << jittered[i];
        json << "]}\n"; debugDump_->metadata = json.str();
    }
    return jittered;
}
TraaPass::Matrix TraaPass::previousModel(uint64_t object, const Matrix& world) {
    return history_.objectFrame(object, world, 0, 0);
}
void TraaPass::fillVelocity(WGPUCommandEncoder encoder, WGPUTextureView depthView) {
    std::array<float, 100> data{};
    const Matrix* matrices[] = {&inverseProjection_, &world_, &projection_, &view_, &previousView_, &previousProjection_};
    for (size_t i = 0; i < 6; ++i) for (size_t j = 0; j < 16; ++j) data[i * 16 + j] = float((*matrices[i])[j]);
    data[96] = float(width_); data[97] = float(height_);
    wgpuQueueWriteBuffer(queue_, fillUniforms_, 0, data.data(), sizeof data);
    if (!fillLayout_) fillLayout_ = wgpuRenderPipelineGetBindGroupLayout(fillPipeline_, 0);
    std::vector<WGPUBindGroupEntry> entries(2);
    entries[0].binding = 0; entries[0].buffer = fillUniforms_; entries[0].size = sizeof data;
    entries[1].binding = 1; entries[1].textureView = depthView;
    auto group = fillGroups_.get(device_, fillLayout_, entries);  // the same views each frame: no new group
    WGPURenderPassColorAttachment color{}; color.view = velocityView_;
    color.loadOp = WGPULoadOp_Clear; color.storeOp = WGPUStoreOp_Store;
#if defined(MYSTRAL_WEBGPU_DAWN)
    color.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
#endif
    WGPURenderPassDescriptor desc{}; desc.colorAttachmentCount = 1; desc.colorAttachments = &color;
    auto pass = beginTimedRenderPass(encoder, &desc, 2, {"traaVelocity", width_, height_});
    wgpuRenderPassEncoderSetPipeline(pass, fillPipeline_); wgpuRenderPassEncoderSetBindGroup(pass, 0, group, 0, nullptr);
    wgpuRenderPassEncoderDraw(pass, 3, 1, 0, 0); wgpuRenderPassEncoderEnd(pass); wgpuRenderPassEncoderRelease(pass);
}
void TraaPass::resolve(WGPUCommandEncoder encoder, WGPUTexture beauty, WGPUTextureView beautyView,
                        WGPUTexture depth, WGPUTextureView depthView, WGPUTexture output, WGPUTextureView outputView) {
    copiesLastFrame_ = {};
    const WGPUTexture resolved = output ? output : resolve_;
    // The resolve reads the history slot and writes the other, then the two swap: the frame it resolved is the next
    // frame's history with no copy.
    const uint32_t next = historySlot_ ^ 1;
    auto copy = [&](WGPUTexture from, WGPUTexture to, bool isDepth, uint32_t& count) {
        WGPUImageCopyTexture_Compat src{}, dst{};
        src.texture = from; dst.texture = to;
        src.aspect = dst.aspect = isDepth ? WGPUTextureAspect_DepthOnly : WGPUTextureAspect_All;
        const WGPUExtent3D extent{isDepth ? width_ : outputWidth_, isDepth ? height_ : outputHeight_, 1};
        wgpuCommandEncoderCopyTextureToTexture(encoder, &src, &dst, &extent);
        ++count;
    };
    // r187 TRAANode.js:390-400 resets the history with the beauty buffer of the frame it is about to resolve, so a
    // first, cut or resized frame blends the current frame with itself instead of fading from an older one. A narrow
    // history is another format, so nothing copies into it: that frame has no valid history and shows itself.
    if (needsSeed() && !narrowHistory_ && width_ == outputWidth_ && height_ == outputHeight_)
        copy(beauty, historyColor_[historySlot_], false, copiesLastFrame_.color);
    // On the initial render/resize there is no previous depth allocation to sample.
    if (history_.frame() == 0 || history_.generation(0) > depthGeneration_) {
        copy(depth, historyDepth_, true, copiesLastFrame_.depth);
        previousWorld_ = world_; previousInverseProjection_ = inverseProjection_;
    }
    depthGeneration_ = history_.generation(0);
    if (debugDump_) {
        stageDebugTexture(encoder, beauty, "beauty");
        stageDebugTexture(encoder, velocity_, "velocity");
        stageDebugTexture(encoder, historyColor_[historySlot_], "history");
    }
    std::array<float, 20> data{};
    const auto rows = historyDepthRows(projection_, view_, previousWorld_, previousInverseProjection_);
    for (size_t i = 0; i < rows.size(); ++i) data[i] = rows[i];
    data[8] = float(width_); data[9] = float(height_); data[10] = options_.depthThreshold;
    data[11] = options_.edgeDepthDiff; data[12] = options_.maxVelocityLength; data[13] = options_.useSubpixelCorrection;
    // One frame in kMeasureEvery counts. The first frame has no history to judge, so it never counts.
    measured_ = history_.historyValid(0) && history_.frame() % kMeasureEvery == 0;
    data[14] = measured_ ? 1.f : 0.f;
    data[15] = (!narrowHistory_ && width_ == outputWidth_ && height_ == outputHeight_) || history_.historyValid(0) ? 1.f : 0.f;
    data[16] = float(jitter_[0]); data[17] = float(jitter_[1]);
    data[18] = float(previousJitter_[0]); data[19] = float(previousJitter_[1]);
    if (measured_) {
        const uint32_t zero[2] = {0, 0};
        wgpuQueueWriteBuffer(queue_, stats_, 0, zero, sizeof zero);
        measuredFrame_ = history_.frame();
    }
    wgpuQueueWriteBuffer(queue_, uniforms_, 0, data.data(), sizeof data);
    if (!layout_) layout_ = wgpuRenderPipelineGetBindGroupLayout(pipeline_, 0);
    std::vector<WGPUBindGroupEntry> entries(9);
    for (uint32_t i = 0; i < 9; ++i) entries[i].binding = i;
    entries[0].buffer = uniforms_; entries[0].size = sizeof data;
    entries[1].textureView = beautyView; entries[2].textureView = depthView;
    entries[3].textureView = velocityView_; entries[4].textureView = historyView_[historySlot_];
    entries[5].textureView = historyDepthView_;
    entries[6].sampler = sampler_;
    entries[7].buffer = stats_; entries[7].size = 8;
    entries[8].textureView = dynamicView_[historySlot_];
    auto group = resolveGroups_.get(device_, layout_, entries);
    WGPURenderPassColorAttachment color{}; color.view = outputView ? outputView : resolveView_;
    color.loadOp = WGPULoadOp_Clear; color.storeOp = WGPUStoreOp_Store;
#if defined(MYSTRAL_WEBGPU_DAWN)
    color.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
#endif
    WGPURenderPassColorAttachment colors[3] = {color, color, color};
    colors[1].view = dynamicView_[next]; colors[2].view = historyView_[next];
    WGPURenderPassDescriptor desc{}; desc.colorAttachmentCount = 3; desc.colorAttachments = colors;
    auto pass = beginTimedRenderPass(encoder, &desc, 2, {"traaResolve", outputWidth_, outputHeight_});
    wgpuRenderPassEncoderSetPipeline(pass, pipeline_); wgpuRenderPassEncoderSetBindGroup(pass, 0, group, 0, nullptr);
    wgpuRenderPassEncoderDraw(pass, 3, 1, 0, 0); wgpuRenderPassEncoderEnd(pass); wgpuRenderPassEncoderRelease(pass);
    if (debugDump_) stageDebugTexture(encoder, resolved, "resolved");
    copy(depth, historyDepth_, true, copiesLastFrame_.depth);
    // Fixture only: the copied history path, which the swap replaced.
    if (copyHistoryForTest_) {
        copy(historyColor_[next], historyColor_[historySlot_], false, copiesLastFrame_.color);
        copy(dynamic_[next], dynamic_[historySlot_], false, copiesLastFrame_.mask);
    } else historySlot_ = next;
    history_.endFrame();
}
} // namespace tn::engine
