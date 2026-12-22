#include "engine/shader/wgsl_strip.h"
#include "post_effects.h"
#include "engine/scene/material.h"
#include "render_texture_pass.h"
#include "engine/shader/output.h"
#include "engine/shader/tsl/tsl.h"
#include <cctype>
#include <cmath>
#include <unordered_set>
#include <stdexcept>
#include <charconv>
#include <limits>
#include <atomic>
#include <numbers>
#include "smaa_tables.h"

namespace tn::engine::shader::graph {
namespace {
std::string literal(float value) {
    char buffer[64];
    auto [end, error] = std::to_chars(buffer, buffer + sizeof(buffer), value, std::chars_format::scientific,
                                      std::numeric_limits<float>::max_digits10);
    if (error != std::errc())
        throw std::runtime_error("TN_POST_FLOAT_FORMAT");
    return std::string(buffer, end);
}
const json::Value empty;
const json::Value& get(const json::Value& v, const char* key) {
    const auto* x = v.find(key);
    return x ? *x : empty;
}
// The texture a post input reads, through swizzles and conversions; null when it reads none.
Node textureSource(Node n) {
    if (n && (n->kind == Kind::Texture || n->kind == Kind::PostEffect || n->kind == Kind::RenderTexture)) return n;
    if (n && (n->kind == Kind::Swizzle || n->kind == Kind::Convert) && !n->args.empty()) return textureSource(n->args[0]);
    return nullptr;
}
std::string textureName(Node n) {
    if (const Node source = textureSource(n)) return source->name;
    throw std::runtime_error("TN_TSL_POST_INPUT: expected a depth/normal texture");
}
/**
 * True when a denoise filters a one-channel field: GTAO's occlusion, directly or through the copy target
 * `convertToTexture` materialises for it (`toTexture`, tsl_call.cpp — three's DenoiseNode converts its own input).
 * The filter then writes (occlusion, 0, 0, 1) and one lane holds the value, so its fp32 target keeps one lane too.
 */
bool denoiseOfOneField(const PostEffect& effect) {
    if (effect.kind != "DenoiseNode" || effect.inputs.empty()) return false;
    Node source = effect.inputs[0];
    while (source) {
        if (source->kind == Kind::Texture && !source->otherwise.empty()) {
            source = source->otherwise[0];
        } else if (!source->args.empty() &&
                   (source->kind == Kind::RenderTexture || source->kind == Kind::Swizzle || source->kind == Kind::Convert)) {
            source = source->args[0];
        } else {
            break;
        }
    }
    return source && source->kind == Kind::PostEffect && source->post && source->post->kind == "GTAONode";
}

// Resolve scalar swizzles before binding: the scene's material outputs splat packed r/g to RGBA.
// Other scalar graphs keep their own UVs/uniforms through the existing RTT materializer.
std::string scalarSampler(Node input, const std::string& name, const std::string& output,
                          std::map<std::string, std::string>& reads, std::vector<PostPass>& passes) {
    Node source = input;
    size_t lane = 0;
    while (source && (source->kind == Kind::Swizzle || source->kind == Kind::Convert)) {
        if (source->kind == Kind::Swizzle) lane = std::string_view("xyzw").find(source->lanes.at(lane));
        source = source->args.at(0);
    }
    if (source && (source->kind == Kind::Texture || source->kind == Kind::PostEffect || source->kind == Kind::RenderTexture) &&
        (source->kind != Kind::Texture || (source->args.at(0) && source->args[0]->kind == Kind::Attribute && source->args[0]->name == "uv"))) {
        reads[name] = source->name;
        if (source->name == "metalness") lane = 0;
        if (source->name == "roughness") lane = 1;
    } else {
        auto target = std::make_shared<NodeData>();
        target->kind = Kind::RenderTexture;
        target->name = output + "_" + name;
        target->args = {vec4({float_(input)}), uv()};
        auto pass = renderTexturePass(target);
        if (!pass.package.errors.empty()) throw std::runtime_error("TN_NATIVE_SSR_INPUT: " + name + ": " + pass.package.errors.front());
        reads[name] = target->name;
        passes.push_back(std::move(pass));
        lane = 0;
    }
    return "fn sample" + std::string(name == "metalness" ? "Metalness" : "Roughness") +
           "(coord: vec2<f32>) -> f32 { return textureSampleLevel(t_" + name + ",smp_" + name +
           ",coord,0.0)." + std::string(1, "xyzw"[lane]) + "; }\n";
}

// r185 PostProcessingUtils.getViewPosition/getScreenPosition/getNormalFromDepth. The nine
// integer depth loads and second-order discontinuity choice are preserved (no derivative proxy).
TN_WGSL_STRIPPED(kGeometry, R"WGSL(
fn viewPosition(coord: vec2<f32>, depth: f32) -> vec3<f32> {
    let clip = vec4<f32>(vec2<f32>(coord.x, 1.0-coord.y)*2.0-1.0, depth, 1.0);
    let view = u._cameraProjectionMatrixInverse * clip;
    return view.xyz/view.w;
}
fn normalFromDepth(coord: vec2<f32>) -> vec3<f32> {
    let size = vec2<f32>(textureDimensions(t_depth));
    let p = vec2<i32>(coord*size);
    let c0 = loadDepth(p);
    let l2 = loadDepth(p-vec2<i32>(2,0)); let l1 = loadDepth(p-vec2<i32>(1,0));
    let r1 = loadDepth(p+vec2<i32>(1,0)); let r2 = loadDepth(p+vec2<i32>(2,0));
    let b2 = loadDepth(p+vec2<i32>(0,2)); let b1 = loadDepth(p+vec2<i32>(0,1));
    let t1 = loadDepth(p-vec2<i32>(0,1)); let t2 = loadDepth(p-vec2<i32>(0,2));
    let dl = abs(2.0*l1-l2-c0); let dr = abs(2.0*r1-r2-c0);
    let db = abs(2.0*b1-b2-c0); let dt = abs(2.0*t1-t2-c0);
    let ce = viewPosition(coord,c0);
    let dx = select(-ce+viewPosition(coord+vec2<f32>(1.0/size.x,0),r1),
        ce-viewPosition(coord-vec2<f32>(1.0/size.x,0),l1),dl<dr);
    let dy = select(-ce+viewPosition(coord-vec2<f32>(0,1.0/size.y),t1),
        ce-viewPosition(coord+vec2<f32>(0,1.0/size.y),b1),db<dt);
    return normalize(cross(dx,dy));
}
)WGSL");

// SSRNode r185's non-stochastic march. RGB is already weighted reflected radiance; alpha is
// hit distance (not coverage). The game adds this texture to beauty, without another alpha blend.
TN_WGSL_STRIPPED(kSsr, R"WGSL(
fn screenPosition(view: vec3<f32>) -> vec2<f32> {
    let clip = u._cameraProjectionMatrix*vec4<f32>(view,1.0);
    let coord = clip.xy/clip.w*0.5+0.5;
    return vec2<f32>(coord.x,1.0-coord.y);
}
fn rayZ(s: f32, start: f32, end: f32, perspective: bool) -> f32 {
    if (perspective) { return 1.0/mix(1.0/start,1.0/end,s); }
    return mix(start,end,s);
}
@fragment fn main(@location(0) coord: vec2<f32>) -> @location(0) vec4<f32> {
    let depth = sampleDepth(coord);
    if (depth>=1.0) { return vec4<f32>(0.0); }
    let metalness = sampleMetalness(coord);
    if (u.reflectNonMetals==0.0 && metalness<=0.0) { return vec4<f32>(0.0); }
    let position = viewPosition(coord,depth);
    let normal = sampleNormal(coord);
    let perspective = u._cameraProjectionMatrix[3][3]==0.0;
    var incident = vec3<f32>(0,0,-1);
    if (perspective) { incident=normalize(position); }
    let direction = normalize(reflect(incident,normal));
    let facing = dot(-incident,normal);
    if (facing<=0.0) { return vec4<f32>(0.0); }
    var end = position+direction*(u.maxDistance/facing);
    if (perspective && end.z > -u.cameraNear) {
        end=position+direction*((-u.cameraNear-position.z)/direction.z);
    }
    let span = (screenPosition(end)-coord)*u.resolution;
    let steps = max(1,i32(min(trunc(max(abs(span.x),abs(span.y))*clamp(u.quality,0.0,1.0)),u.maxSteps)));
    let ray = end-position;
    let rayLength = length(ray);
    if (rayLength==0.0) { return vec4<f32>(0.0); }
    let M = u._cameraProjectionMatrixInverse;
    let c0 = 2.0*M[0]; let c1 = -2.0*M[1]; let c2 = M[2]; let c3 = M[3]-M[0]+M[1];
    let uvSpan = span/u.resolution;
    let vBase = c0*coord.x+c1*coord.y+c3;
    let vStep = c0*uvSpan.x+c1*uvSpan.y;
    let depthSizeI = vec2<i32>(textureDimensions(t_depth));
    let depthSizeF = vec2<f32>(depthSizeI);
    let depthMax = depthSizeI-vec2<i32>(1);
    let invSteps = 1.0/f32(steps);
    let invStartZ = 1.0/position.z;
    let invEndZ = 1.0/end.z;
    let invResX = 1.0/u.resolution.x;
    var found = false;
    var hitUV = vec2<f32>(0.0);
    var hitDepth = 1.0;
    var lo = 0.0; var hi = 0.0;
    for (var i=1; i<steps; i++) {
        let s = f32(i)*invSteps;
        let uvS = coord+uvSpan*s;
        if (any(uvS<vec2<f32>(0.0)) || any(uvS>vec2<f32>(1.0))) { break; }
        let d = loadDepth(clamp(vec2<i32>(uvS*depthSizeF),vec2<i32>(0),depthMax));
        let vz = vBase.z+vStep.z*s+c2.z*d;
        let vw = vBase.w+vStep.w*s+c2.w*d;
        var rz = mix(position.z,end.z,s);
        if (perspective) { rz = 1.0/mix(invStartZ,invEndZ,s); }
        if (rz<=vz/vw) {
            let point = (vBase.xyz+vStep.xyz*s+c2.xyz*d)/vw;
            let away = length(cross(point-position,point-end))/rayLength;
            let nVx = c0*(uvS.x+invResX)+c1*uvS.y+c2*d+c3;
            let neighborX = nVx.x/nVx.w;
            let thickness = max((neighborX-point.x)*3.0,u.thickness);
            if (away<=thickness) {
                if (dot(direction,sampleNormal(uvS))>=0.0) { continue; }
                if (dot(point-position,normal)>u.maxDistance) { break; }
                found=true; hitUV=uvS; hitDepth=d;
                lo=f32(i-1)*invSteps; hi=s;
                break;
            }
        }
    }
    if (!found) { return vec4<f32>(0.0); }
    if (u.binaryRefine!=0.0) {
        for (var i=0; i<8; i++) {
            let s = (lo+hi)*0.5;
            let uvS = coord+uvSpan*s;
            let d = loadDepth(clamp(vec2<i32>(uvS*depthSizeF),vec2<i32>(0),depthMax));
            let vz = vBase.z+vStep.z*s+c2.z*d;
            let vw = vBase.w+vStep.w*s+c2.w*d;
            var rz = mix(position.z,end.z,s);
            if (perspective) { rz = 1.0/mix(invStartZ,invEndZ,s); }
            if (rz<=vz/vw) { hi=s; }
            else { lo=s; }
        }
        hitUV=coord+uvSpan*hi; hitDepth=loadDepth(clamp(vec2<i32>(hitUV*depthSizeF),vec2<i32>(0),depthMax));
    }
    let hitV = vBase+vStep*hi+c2*hitDepth;
    let point = hitV.xyz/hitV.w;
    let distanceToPlane = dot(point-position,normal);
    if (distanceToPlane>u.maxDistance) { return vec4<f32>(0.0); }
    let ratio = 1.0-distanceToPlane/u.maxDistance;
    let fresnel = (dot(incident,direction)+1.0)*0.5;
    // Match the screen-space trace's Schlick term for polished dielectrics. Metalness alone erased every non-metal hit.
    let dielectric = (0.04+0.96*pow(1.0-clamp(facing,0.0,1.0),5.0))*u.reflectNonMetals;
    let weight = mix(dielectric,fresnel,metalness);
    var color = textureSampleLevel(t_input,smp_input,hitUV,0.0).rgb*weight*ratio*ratio;
    let lum = max(dot(color,vec3<f32>(0.2126,0.7152,0.0722)),0.0001);
    color *= min(u.maxLuminance/lum,1.0)*u.intensity*u.opacity;
    let worldDelta = (u._cameraWorldMatrix*vec4<f32>(point-position,0.0)).xyz;
    return max(vec4<f32>(color,length(worldDelta)),vec4<f32>(0.0));
}
)WGSL");

// Every blur level samples the original reflection, with spread=level; level zero is unblurred.
const char* kSsrBlur = R"WGSL(
@fragment fn main(@location(0) coord: vec2<f32>) -> @location(0) vec4<f32> {
    if (u._blurSpread==0.0) { return textureSampleLevel(t_input,smp_input,coord,0.0); }
    let pixel = max(u._blurSpread,1.0)/vec2<f32>(textureDimensions(t_input));
    let size = i32(u.blurQuality);
    var result = vec4<f32>(0.0);
    for (var x = -size; x<=size; x++) {
        for (var y = -size; y<=size; y++) {
            result += textureSampleLevel(t_input,smp_input,coord+vec2<f32>(f32(x),f32(y))*pixel,0.0);
        }
    }
    return result/f32((size*2+1)*(size*2+1));
}
)WGSL";
const char* kSsrResolve = R"WGSL(
fn sampleMip(coord: vec2<f32>, level: i32) -> vec4<f32> {
    switch level {
        case 0: { return textureSampleLevel(t_mip0,smp_mip0,coord,0.0); }
        case 1: { return textureSampleLevel(t_mip1,smp_mip1,coord,0.0); }
        case 2: { return textureSampleLevel(t_mip2,smp_mip2,coord,0.0); }
        case 3: { return textureSampleLevel(t_mip3,smp_mip3,coord,0.0); }
        default: { return textureSampleLevel(t_mip4,smp_mip4,coord,0.0); }
    }
}
@fragment fn main(@location(0) coord: vec2<f32>) -> @location(0) vec4<f32> {
    let roughness = sampleRoughness(coord);
    let lod = clamp(roughness*roughness*4.0,0.0,4.0);
    return mix(sampleMip(coord,i32(floor(lod))),sampleMip(coord,i32(ceil(lod))),fract(lod));
}
)WGSL";

// GTAO. `reachPx` > 0 replaces the world radius with a screen reach: the radius at a pixel is the pixel's view
// depth times 2 reachPx / (height * P11), so a sample lands `reachPx` pixels of the occlusion target away at any
// depth, as Unreal's short-range AO does (UE 5.8.3:
// Engine/Source/Runtime/Renderer/Private/Lumen/LumenScreenProbeGather.cpp:2665). The same switch takes Unreal's
// step jitter (LumenScreenSpaceBentNormal.usf:355) and foreground reject, fraction .3 and power 1
// (LumenScreenSpaceBentNormal.cpp:121-129, usf:271), in place of the metre `thickness` cutoff. That path is
// engine-owned: the r188 port sits below it and does not touch it.
TN_WGSL_STRIPPED(kGtao, R"WGSL(
fn screenPosition(view: vec3<f32>) -> vec2<f32> {
    let clip = u._cameraProjectionMatrix*vec4<f32>(view,1.0);
    let coord = clip.xy/clip.w*0.5+0.5;
    return vec2<f32>(coord.x,1.0-coord.y);
}
// r187 PostProcessingUtils.js:80 getScreenPositionFromClip.
fn clipScreenPosition(clip: vec4<f32>) -> vec2<f32> {
    let screen = clip.xy/clip.w*0.5+0.5;
    return vec2<f32>(screen.x,1.0-screen.y);
}
// r187 PostProcessingUtils.js:143 interleavedGradientNoise.
fn interleavedGradientNoise(position: vec2<f32>) -> f32 {
    return fract(52.9829189*fract(dot(position,vec2<f32>(0.06711056,0.00583715))));
}
// r187 MathNode.js:1137 rand: fract(sin(tsl_mod_float(dot(uv,vec2(12.9898,78.233)),PI))*43758.5453).
fn randNoise(uv: vec2<f32>) -> f32 {
    let dt = dot(uv,vec2<f32>(12.9898,78.233));
    let sn = dt-3.141592653589793*floor(dt/3.141592653589793);
    return fract(sin(sn)*43758.5453);
}
// r188 GTAONode.js isValidSample: an off-image tap and the centre texel are both rejected.
fn isValidSample(uv: vec2<f32>, centerTexel: vec2<f32>, size: vec2<f32>) -> bool {
    let texel = floor(uv*size);
    return uv.x>0.0 && uv.x<1.0 && uv.y>0.0 && uv.y<1.0 && (texel.x!=centerTexel.x || texel.y!=centerTexel.y);
}
// Unreal fades ambient occlusion out in the distance: "at what distance the AO effect disappears in
// the distance (avoiding artifacts and AO effects on huge object)" (UE 5.8.3:
// Engine/Source/Runtime/Engine/Classes/Engine/Scene.h:2239-2244). Its defaults are
// AmbientOcclusionFadeDistance 8000 uu and AmbientOcclusionFadeRadius 5000 uu
// (Engine/Source/Runtime/Engine/Private/Scene.cpp:572-573), 80 m and 50 m here, where one world unit
// is one metre. Without it the reach path darkens geometry it cannot reconstruct: a sky dome 7 km out
// arrives through the depth buffer in metre steps and its occlusion reads as a lattice along the
// mesh's own triangle edges.
const kAoFadeDistance = 80.0;
const kAoFadeRadius = 50.0;
const kAoInvFadeRadius = 0.02;
// r188 GTAONode.setup below full resolution: the nearest depth of the 2x2 gather (x) and that texel's uv (yz), tested in
// upstream's gather order w, z, y, x.
fn gatherMinDepth(coord: vec2<f32>) -> vec3<f32> {
    let size = vec2<i32>(textureDimensions(t_depth));
    let last = size-vec2<i32>(1);
    let base = vec2<i32>(floor(coord*vec2<f32>(size)-vec2<f32>(0.5)));
    let w = loadDepth(clamp(base,vec2<i32>(0),last)); let z = loadDepth(clamp(base+vec2<i32>(1,0),vec2<i32>(0),last));
    let y = loadDepth(clamp(base+vec2<i32>(1,1),vec2<i32>(0),last)); let x = loadDepth(clamp(base+vec2<i32>(0,1),vec2<i32>(0),last));
    let d = min(min(x,y),min(z,w));
    let offset = select(select(select(vec2<f32>(0.5,1.5),vec2<f32>(1.5,1.5),y==d),vec2<f32>(1.5,0.5),z==d),vec2<f32>(0.5,0.5),w==d);
    return vec3<f32>(d,(vec2<f32>(base)+offset)/vec2<f32>(size));
}
@fragment fn main(@location(0) coord: vec2<f32>, @builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
    // The engine-owned extension: `reachPx` > 0 is Unreal's short-range search, not a three port. Every
    // expression below is r185's march verbatim, with the extension's switch on `useReach`.
    if (u.reachPx>0.0) {
    let depth = sampleDepth(coord);
    if (depth>=1.0) { discard; }
    let position = viewPosition(coord,depth);
    // Unreal clears the occlusion past FadeDistance before it traces anything (UE 5.8.3:
    // Renderer/Private/CompositionLighting/PostProcessAmbientOcclusion.cpp:1043-1048, the clear quad
    // over the depth range from AmbientOcclusionFadeDistance to the far plane).
    let viewDepth = -position.z;
    if (viewDepth>=kAoFadeDistance) { return vec4<f32>(1.0,0,0,1); }
    let normal = sampleNormal(coord);
    let noiseUv = vec2<f32>(coord.x,1.0-coord.y)*u.resolution/vec2<f32>(textureDimensions(t_noise));
    let noise = textureSampleLevel(t_noise,smp_noise,noiseUv,0.0);
    let randomVec = noise.xyz*2.0-1.0;
    let tangent = normalize(vec3<f32>(randomVec.xy,0.0));
    let bitangent = vec3<f32>(-tangent.y,tangent.x,0.0);
    let kernel = mat3x3<f32>(tangent,bitangent,vec3<f32>(0,0,1));
    let radius = u.reachPx*2.0*viewDepth/(u.resolution.y*u._cameraProjectionMatrix[1][1]);
    let directions = select(5,3,u.samples<30.0);
    // STEPS stays floating, including the non-integral loop bound in r185.
    let steps = (u.samples+f32(directions-1))/f32(directions);
    let invSteps = 1.0/steps;
    let viewDir = normalize(-position);
    let clipPos = u._cameraProjectionMatrix*vec4<f32>(position,1.0);
    let invDepthRange = 1.0/(0.3*viewDepth);
    let unitFalloff = u.distanceFallOff==0.0;
    let fullFalloff = u.distanceFallOff==1.0;
    let exp1 = u.distanceExponent==1.0;
    let exp2 = u.distanceExponent==2.0;
    let M = u._cameraProjectionMatrixInverse;
    let c0 = 2.0*M[0]; let c1 = -2.0*M[1]; let c2 = M[2]; let c3 = M[3]-M[0]+M[1];
    let baseScreen = clipScreenPosition(clipPos);
    let invClipW = 1.0/clipPos.w;
    let vBase = c0*baseScreen.x+c1*baseScreen.y+c3;
    let depthSizeI = vec2<i32>(textureDimensions(t_depth));
    let depthSizeF = vec2<f32>(depthSizeI);
    let depthMax = depthSizeI-vec2<i32>(1);
    var ao = 0.0;
    for (var i=0; i<directions; i++) {
        let angle = f32(i)/f32(directions)*3.141592653589793+u._temporalDirection;
        let sampleDir = normalize(kernel*vec3<f32>(cos(angle),sin(angle),0.0));
        let sliceBitangent = normalize(cross(sampleDir,viewDir));
        let sliceTangent = cross(sliceBitangent,viewDir);
        let projNRaw = normal-sliceBitangent*dot(normal,sliceBitangent);
        let projNLen = length(projNRaw);
        let projN = projNRaw/max(projNLen,0.0001);
        let nSin = dot(projN,sliceTangent);
        let nCos = clamp(dot(projN,viewDir),0.0,1.0);
        let angleN = select(-1.0,1.0,nSin>=0.0)*acos(nCos);
        let tangentN = cross(projN,sliceBitangent);
        var horizons = vec2<f32>(dot(viewDir,tangentN),dot(viewDir,-tangentN));
        // `reachPx` > 0 takes Unreal's search: steps at the squared fraction of the reach with the jitter inside the
        // step, and a sample's occlusion fades out over 0.3 of the pixel's depth.
        let low = horizons;
        let clipDir = u._cameraProjectionMatrix*vec4<f32>(sampleDir*radius,0.0);
        let affineClip = abs(clipDir.w)<1e-7;
        let screenStep = vec2<f32>(clipDir.x,-clipDir.y)*(0.5*invClipW);
        let vStep = c0*screenStep.x+c1*screenStep.y;
        for (var j=0; f32(j)<steps; j++) {
            let fraction = (f32(j)+noise.w)*invSteps;
            var fracPow = fraction;
            if (exp2) { fracPow = fraction*fraction; }
            else if (!exp1) { fracPow = pow(fraction,u.distanceExponent); }
            var falloff = 1.0;
            if (fullFalloff) { falloff = 2.0/(f32(j)+2.0); }
            else if (!unitFalloff) { falloff = mix(1.0,2.0/(f32(j)+2.0),u.distanceFallOff); }
            var dx = vec3<f32>(0.0);
            var dy = vec3<f32>(0.0);
            if (affineClip) {
                let sOff = screenStep*fracPow;
                let vOff = vStep*fracPow;
                let sx = baseScreen+sOff;
                let vx = vBase+vOff+c2*loadDepth(clamp(vec2<i32>(sx*depthSizeF),vec2<i32>(0),depthMax));
                dx = vx.xyz/vx.w-position;
                let sy = baseScreen-sOff;
                let vy = vBase-vOff+c2*loadDepth(clamp(vec2<i32>(sy*depthSizeF),vec2<i32>(0),depthMax));
                dy = vy.xyz/vy.w-position;
            } else {
                let clipOffset = clipDir*fracPow;
                let sx = clipScreenPosition(clipPos+clipOffset);
                dx = viewPosition(sx,loadDepth(clamp(vec2<i32>(sx*depthSizeF),vec2<i32>(0),depthMax)))-position;
                let sy = clipScreenPosition(clipPos-clipOffset);
                dy = viewPosition(sy,loadDepth(clamp(vec2<i32>(sy*depthSizeF),vec2<i32>(0),depthMax)))-position;
            }
            let hx = mix(dot(viewDir,dx)*inverseSqrt(max(dot(dx,dx),1e-30)),low.x,clamp(abs(dx.z)*invDepthRange,0.0,1.0));
            horizons.x += max(0.0,(hx-horizons.x)*falloff);
            let hy = mix(dot(viewDir,dy)*inverseSqrt(max(dot(dy,dy),1e-30)),low.y,clamp(abs(dy.z)*invDepthRange,0.0,1.0));
            horizons.y += max(0.0,(hy-horizons.y)*falloff);
        }
        let hPos = acos(horizons.y); let hNeg = -acos(horizons.x);
        let termPos = -cos(2.0*hPos-angleN)+nCos+2.0*hPos*nSin;
        let termNeg = -cos(2.0*hNeg-angleN)+nCos+2.0*hNeg*nSin;
        ao += projNLen*((termPos+termNeg)*0.25);
    }
    // Unreal's soft fade, before AmbientOcclusionPower: PostProcessAmbientOcclusion.usf:431-441
    // `lerp(OutColor.r, 1, saturate(SceneDepth * Mul + Add))` with Mul = 1/FadeRadius and
    // Add = -(FadeDistance - FadeRadius)/FadeRadius (PostProcessAmbientOcclusion.cpp:393-412).
    ao = mix(ao/f32(directions),1.0,saturate((viewDepth-kAoFadeDistance+kAoFadeRadius)*kAoInvFadeRadius));
    ao = pow(clamp(ao,0.0,1.0),u.scale);
    // GTAO's RedFormat render target samples as (r,0,0,1).
    return vec4<f32>(ao,0,0,1);
    }
    // r188 GTAONode.setup (examples/jsm/tsl/display/GTAONode.js), same order and constants.
    let depthSize = vec2<f32>(textureDimensions(t_depth));
    let centerTexel = floor(coord*depthSize);
    // A scaled effect takes the nearest texel of the 2x2 depth gather, and the normal from that same texel: a normal
    // blended across two surfaces belongs to neither.
    let nearest = gatherMinDepth(coord);
    let scaled = any(u.resolution!=depthSize);
    let depth = select(sampleDepth(coord),nearest.x,scaled);
    // isBackgroundDepth(depth).discard() — the near-1 test is the non-reversed-depth branch.
    if (depth>=1.0) { discard; }
    let position = viewPosition(coord,depth);
    let normal = sampleNormal(select(coord,nearest.yz,scaled));
    let radius = u.radius;
    let invRadius = 1.0/radius;
    let viewDir = normalize(-position);
    // Toward the camera by a depth-proportional nudge, so depth and normal quantization do not make coplanar
    // neighbours occlude a grazing surface (XeGTAO).
    let biased = position+viewDir*(abs(position.z)*0.0005);
    let clipPosition = u._cameraProjectionMatrix*vec4<f32>(position,1.0);
    let noiseUv = vec2<f32>(coord.x,1.0-coord.y)*u.resolution/vec2<f32>(textureDimensions(t_noise));
    let noise = textureSampleLevel(t_noise,smp_noise,noiseUv,0.0);
    let randomVec = noise.xyz*2.0-1.0;
    let tangent = normalize(vec3<f32>(randomVec.xy,0.0));
    let bitangent = vec3<f32>(-tangent.y,tangent.x,0.0);
    let kernel = mat3x3<f32>(tangent,bitangent,vec3<f32>(0,0,1));
    // The sample count is baked into the shader so the loops unroll: STEPS = ceil(SAMPLES/DIRECTIONS).
    let directions = i32(select(3.0,5.0,u.samples>=30.0));
    let steps = i32(ceil(u.samples/f32(directions)));
    let invSteps = 1.0/f32(steps);
    var ao = 0.0;
    // r187's step phase, as the engine's three patch keeps it: r188 starts the march in the first step, next to the
    // surface, and darkens every crease. IGN at the fragment coordinate plus rand() of the uv. Temporal filtering is off, so _temporalOffset is 1 and the direction 0.
    let noiseJitterIdx = u._temporalDirection*0.02;
    // WGSLNodeBuilder.getFragCoord is the position builtin and isFlipY() is false, so screenCoordinate is
    // the framebuffer coordinate itself.
    let stepJitter = interleavedGradientNoise(fragCoord.xy+vec2<f32>(1.0))
        +randNoise((coord+vec2<f32>(noiseJitterIdx))*2.0-vec2<f32>(1.0));
    let M = u._cameraProjectionMatrixInverse;
    let c0 = 2.0*M[0]; let c1 = -2.0*M[1]; let c2 = M[2]; let c3 = M[3]-M[0]+M[1];
    let baseScreen = clipScreenPosition(clipPosition);
    let invClipW = 1.0/clipPosition.w;
    let vBase = c0*baseScreen.x+c1*baseScreen.y+c3;
    let depthSizeI = vec2<i32>(textureDimensions(t_depth));
    let depthMax = depthSizeI-vec2<i32>(1);
    for (var i=0; i<directions; i++) {
        // The temporal rotation is a fraction of the slice spacing.
        let angle = (f32(i)+u._temporalDirection)/f32(directions)*3.141592653589793;
        let sampleDir = kernel*vec3<f32>(cos(angle),sin(angle),0.0);
        let clipDirRadius = u._cameraProjectionMatrix*vec4<f32>(sampleDir,0.0)*radius;
        let affineClip = abs(clipDirRadius.w)<1e-7;
        let screenStep = vec2<f32>(clipDirRadius.x,-clipDirRadius.y)*(0.5*invClipW);
        let vStep = c0*screenStep.x+c1*screenStep.y;
        let sliceBitangent = normalize(cross(sampleDir,viewDir));
        let sliceTangent = cross(sliceBitangent,viewDir);
        let projNRaw = normal-sliceBitangent*dot(normal,sliceBitangent);
        let projNLen = length(projNRaw);
        let projN = projNRaw/max(projNLen,0.0001);
        let nSin = dot(projN,sliceTangent);
        let nCos = clamp(dot(projN,viewDir),0.0,1.0);
        let angleN = select(-1.0,1.0,nSin>=0.0)*acos(nCos);
        let cosHorizon = dot(viewDir,cross(projN,sliceBitangent));
        var cosHorizons = vec2<f32>(cosHorizon,-cosHorizon);
        // The march is quadratic in clip space: t = (j + 1 + stepJitter)/STEPS, sampleDist = t*t.
        for (var j=0; j<steps; j++) {
            let t = (f32(j)+1.0+stepJitter)*invSteps;
            let tt = t*t;
            var sx = vec2<f32>(0.0); var sy = vec2<f32>(0.0);
            var dx = vec3<f32>(0.0); var dy = vec3<f32>(0.0);
            if (affineClip) {
                let sOff = screenStep*tt;
                let vOff = vStep*tt;
                sx = baseScreen+sOff;
                let vx = vBase+vOff+c2*loadDepth(clamp(vec2<i32>(sx*depthSize),vec2<i32>(0),depthMax));
                dx = vx.xyz/vx.w-biased;
                sy = baseScreen-sOff;
                let vy = vBase-vOff+c2*loadDepth(clamp(vec2<i32>(sy*depthSize),vec2<i32>(0),depthMax));
                dy = vy.xyz/vy.w-biased;
            } else {
                let clipOffset = clipDirRadius*tt;
                sx = clipScreenPosition(clipPosition+clipOffset);
                dx = viewPosition(sx,loadDepth(clamp(vec2<i32>(sx*depthSize),vec2<i32>(0),depthMax)))-biased;
                sy = clipScreenPosition(clipPosition-clipOffset);
                dy = viewPosition(sy,loadDepth(clamp(vec2<i32>(sy*depthSize),vec2<i32>(0),depthMax)))-biased;
            }
            let lenX = length(dx);
            let sHX = dot(viewDir,dx)/max(lenX,0.0001);
            let distFacX = min(lenX*invRadius,1.0);
            // Is the tap on screen and not in the centre texel? The mix fades the horizon back as the
            // sample nears the radius boundary (Section 4.3's squared near-field attenuation).
            if (isValidSample(sx,centerTexel,depthSize) && abs(dx.z)<u.thickness) {
                cosHorizons.x = mix(max(cosHorizons.x,sHX),cosHorizons.x,distFacX*distFacX);
            }
            let lenY = length(dy);
            let sHY = dot(viewDir,dy)/max(lenY,0.0001);
            let distFacY = min(lenY*invRadius,1.0);
            if (isValidSample(sy,centerTexel,depthSize) && abs(dy.z)<u.thickness) {
                cosHorizons.y = mix(max(cosHorizons.y,sHY),cosHorizons.y,distFacY*distFacY);
            }
        }
        // Cosine-weighted inner integral (Eq. 7); the gamma sign reads hPos from cosHorizons.y.
        let hPos = acos(clamp(cosHorizons.y,-1.0,1.0)); let hNeg = -acos(clamp(cosHorizons.x,-1.0,1.0));
        let termPos = -cos(2.0*hPos-angleN)+nCos+2.0*hPos*nSin;
        let termNeg = -cos(2.0*hNeg-angleN)+nCos+2.0*hNeg*nSin;
        ao += projNLen*((termPos+termNeg)*0.25);
    }
    ao = pow(clamp(ao/f32(directions),0.0,1.0),u.scale);
    return vec4<f32>(ao,0,0,1);
}
)WGSL");

// r185 DenoiseNode.setup, including its exact noise channel expression and rotation matrix.
TN_WGSL_STRIPPED(kDenoise, R"WGSL(
fn luma(color: vec3<f32>) -> f32 { return dot(color,vec3<f32>(0.2126,0.7152,0.0722)); }
fn denoiseTexel(coord: vec2<f32>) -> vec4<f32> {
    var texel = textureSampleLevel(t_input,smp_input,coord,0.0);
    if (aoFromHitShare) { texel.a = clamp(1.0-texel.a,0.0,1.0); }
    return texel;
}
struct DenoiseTap { weighted: vec4<f32>, weight: vec2<f32> }
fn denoiseSample(center: vec2<f32>, normal: vec3<f32>, clipPlane: vec4<f32>, clipW: vec4<f32>,
                 invLumaPhi: f32, invDepthPhi: f32, coord: vec2<f32>, neighborNormal: vec3<f32>) -> DenoiseTap {
    let texel = denoiseTexel(coord);
    let depth = sampleDepth(coord);
    let facing = max(dot(normal,neighborNormal),0.0);
    // Evaluate the view-space plane directly in clip space so both packedSSGI and GTAO skip
    // per-tap viewPosition mat4*vec4 reconstruction and divide.
    let clip = vec4<f32>(vec2<f32>(coord.x,1.0-coord.y)*2.0-1.0,depth,1.0);
    let facing2 = facing*facing;
    var normalSimilarity = facing2*facing2*facing;
    if (u.normalPhi != 5.0) { normalSimilarity = pow(facing,u.normalPhi); }
    let depthSimilarity = max(1.0-abs(dot(clipPlane,clip)/dot(clipW,clip))*invDepthPhi,0.0);
    if (packedSsgi) {
        let tapLuma = vec2<f32>(luma(texel.rgb),luma(vec3<f32>(texel.a)));
        let w = max(vec2<f32>(1.0)-abs(tapLuma-center)*invLumaPhi,vec2<f32>(0.0))*depthSimilarity*normalSimilarity;
        return DenoiseTap(texel*vec4<f32>(w.x,w.x,w.x,w.y),w);
    }
    let lumaSimilarity = max(1.0-abs(luma(texel.rgb)-center.x)*invLumaPhi,0.0);
    let w = lumaSimilarity*depthSimilarity*normalSimilarity;
    return DenoiseTap(vec4<f32>(texel.rgb*w,0.0),vec2<f32>(w,0.0));
}
@fragment fn main(@location(0) coord: vec2<f32>) -> @location(0) vec4<f32> {
    // sampleNormal's depth-derived fallback (nine depth loads) cost the filter about half its time by register
    // pressure alone, taken or not. A pixel whose draw wrote no normal takes its face's from the derivatives of its
    // position instead (no read), and a tap that read none takes the centre's: the depth term still parts surfaces.
    // A denoise given no normal input keeps the depth-derived normal on every tap.
    let depth = sampleDepth(coord);
    let position = viewPosition(coord,depth);
    // WGSL's dpdy grows down the framebuffer, view y up: the face faces the camera as -dpdy (three's dFdy).
    let face = cross(dpdx(position),-dpdy(position));
    let own = sampleNormalRaw(coord);
    let n = select(face,own,dot(own,own)>0.0);
    let texel = denoiseTexel(coord);
    if (depth>=1.0 || dot(n,n)==0.0) { return texel; }
    let normal = normalize(n);
    let inverse = u._cameraProjectionMatrixInverse;
    let clipW = vec4<f32>(inverse[0].w,inverse[1].w,inverse[2].w,inverse[3].w);
    let clipPlane = vec4<f32>(normal,-dot(normal,position))*inverse;
    let center = vec2<f32>(luma(texel.rgb),luma(vec3<f32>(texel.a)));
    let dims = vec2<f32>(textureDimensions(t_input));
    let invDims = 1.0/dims;
    let invLumaPhi = 1.0/u.lumaPhi;
    let invDepthPhi = 1.0/u.depthPhi;
    let radiusScale = u.radius-1.0;
    let noiseUv = vec2<f32>(coord.x,1.0-coord.y)*dims/vec2<f32>(textureDimensions(t_noise));
    let noise = textureSampleLevel(t_noise,smp_noise,noiseUv,0.0);
    let channel = i32((u.index-floor(u.index/4.0)*4.0)*2.0*3.141592653589793);
    let x = sin(noise[channel]); let y = cos(noise[channel]);
    let rotation = mat2x2<f32>(x,-y,x,y);
    var totalWeight = vec2<f32>(1.0); var denoised = texel;
    for (var i=0; i<16; i++) {
        let dir = samples[i];
        let offset = rotation*(dir.xy*(1.0+dir.z*radiusScale))*invDims;
        let sampleCoord = coord+offset;
        let tap = sampleNormalRaw(sampleCoord);
        let tapLenSq = dot(tap,tap);
        let nTap = select(normal,tap*inverseSqrt(max(tapLenSq,1e-20)),tapLenSq>0.0);
        let result = denoiseSample(center,normal,clipPlane,clipW,invLumaPhi,invDepthPhi,sampleCoord,nTap);
        denoised += result.weighted; totalWeight += result.weight;
    }
    if (packedSsgi) { return denoised/vec4<f32>(totalWeight.x,totalWeight.x,totalWeight.x,totalWeight.y); }
    if (totalWeight.x>0.0) { return vec4<f32>(denoised.rgb/totalWeight.x,texel.a); }
    return vec4<f32>(denoised.rgb,texel.a);
}
)WGSL");

TN_WGSL_STRIPPED(kSmaaEdges, R"WGSL(
fn colorDelta(a: vec3<f32>, b: vec3<f32>) -> f32 { let t=abs(a-b); return max(max(t.r,t.g),t.b); }
@fragment fn main(@location(0) coord: vec2<f32>) -> @location(0) vec4<f32> {
    let inv = 1.0/vec2<f32>(textureDimensions(t_input));
    let c = textureSampleLevel(t_input,smp_input,coord,0.0).rgb;
    var delta = vec4<f32>(0.0);
    delta.x = colorDelta(c,textureSampleLevel(t_input,smp_input,coord+inv*vec2<f32>(-1,0),0.0).rgb);
    delta.y = colorDelta(c,textureSampleLevel(t_input,smp_input,coord+inv*vec2<f32>(0,-1),0.0).rgb);
    var edges = step(vec2<f32>(0.1),delta.xy);
    if (dot(edges,vec2<f32>(1.0))==0.0) { discard; }
    delta.z = colorDelta(c,textureSampleLevel(t_input,smp_input,coord+inv*vec2<f32>(1,0),0.0).rgb);
    delta.w = colorDelta(c,textureSampleLevel(t_input,smp_input,coord+inv*vec2<f32>(0,1),0.0).rgb);
    var maxDelta = max(max(delta.x,delta.y),max(delta.z,delta.w));
    delta.z = colorDelta(c,textureSampleLevel(t_input,smp_input,coord+inv*vec2<f32>(-2,0),0.0).rgb);
    delta.w = colorDelta(c,textureSampleLevel(t_input,smp_input,coord+inv*vec2<f32>(0,-2),0.0).rgb);
    maxDelta = max(maxDelta,max(delta.z,delta.w));
    edges *= step(vec2<f32>(0.5*maxDelta),delta.xy);
    return vec4<f32>(edges,0,0);
}
)WGSL");

// r185 SMAA searches preserve pseudo gather offsets, 8 two-pixel steps, search correction,
// crossing edges, quadratic area compression and zero subsample indices (SMAA 1x).
TN_WGSL_STRIPPED(kSmaaWeights, R"WGSL(
fn searchLength(e: vec2<f32>, bias: f32) -> f32 {
    return 255.0*textureSampleLevel(t_search,smp_search,vec2<f32>(bias+e.r*0.5,e.g),0.0).r;
}
fn area(dist: vec2<f32>, e1: f32, e2: f32) -> vec2<f32> {
    let pixel = vec2<f32>(1.0/160.0,1.0/560.0);
    let coord = pixel*(16.0*round(4.0*vec2<f32>(e1,e2))+dist)+0.5*pixel;
    return textureSampleLevel(t_area,smp_area,coord,0.0).rg;
}
fn searchX(start: vec2<f32>, end: f32, direction: f32, inv: vec2<f32>) -> f32 {
    var e = vec2<f32>(0,1); var coord = start;
    for (var i=0; i<8; i++) {
        e = textureSampleLevel(t_edges,smp_edges,coord,0.0).rg;
        coord += vec2<f32>(2.0*direction,0)*inv;
        if ((direction<0.0 && coord.x<=end) || (direction>0.0 && coord.x>=end) || e.g<=0.8281 || e.r!=0.0) { break; }
    }
    let bias = select(0.0,0.5,direction>0.0);
    if (direction<0.0) {
        coord.x += 0.25*inv.x; coord.x += inv.x; coord.x += 2.0*inv.x;
        coord.x -= inv.x*searchLength(e,bias);
    } else {
        coord.x -= 0.25*inv.x; coord.x -= inv.x; coord.x -= 2.0*inv.x;
        coord.x += inv.x*searchLength(e,bias);
    }
    return coord.x;
}
fn searchY(start: vec2<f32>, end: f32, direction: f32, inv: vec2<f32>) -> f32 {
    var e = vec2<f32>(1,0); var coord = start;
    for (var i=0; i<8; i++) {
        e = textureSampleLevel(t_edges,smp_edges,coord,0.0).rg;
        coord += vec2<f32>(0,2.0*direction)*inv;
        if ((direction<0.0 && coord.y<=end) || (direction>0.0 && coord.y>=end) || e.r<=0.8281 || e.g!=0.0) { break; }
    }
    let bias = select(0.0,0.5,direction>0.0);
    if (direction<0.0) {
        coord.y += 0.25*inv.y; coord.y += inv.y; coord.y += 2.0*inv.y;
        coord.y -= inv.y*searchLength(e.gr,bias);
    } else {
        coord.y -= 0.25*inv.y; coord.y -= inv.y; coord.y -= 2.0*inv.y;
        coord.y += inv.y*searchLength(e.gr,bias);
    }
    return coord.y;
}
@fragment fn main(@location(0) coord: vec2<f32>) -> @location(0) vec4<f32> {
    let inv = 1.0/vec2<f32>(textureDimensions(t_edges));
    let pixcoord = coord/inv;
    let o0 = coord.xyxy+inv.xyxy*vec4<f32>(-0.25,-0.125,1.25,-0.125);
    let o1 = coord.xyxy+inv.xyxy*vec4<f32>(-0.125,-0.25,-0.125,1.25);
    let o2 = vec4<f32>(o0.xz,o1.yw)+vec4<f32>(-2,2,-2,2)*vec4<f32>(inv.xx,inv.yy)*8.0;
    var weights = vec4<f32>(0.0);
    let e = textureSampleLevel(t_edges,smp_edges,coord,0.0).rg;
    if (e.g>0.0) {
        let left = vec2<f32>(searchX(o0.xy,o2.x,-1.0,inv),o1.y);
        let e1 = textureSampleLevel(t_edges,smp_edges,left,0.0).r;
        let right = vec2<f32>(searchX(o0.zw,o2.y,1.0,inv),o1.y);
        let d = vec2<f32>(left.x,right.x)/inv.x-pixcoord.x;
        let e2 = textureSampleLevel(t_edges,smp_edges,right+vec2<f32>(1,0)*inv,0.0).r;
        let a = area(sqrt(abs(d)),e1,e2); weights.r=a.x; weights.g=a.y;
    }
    if (e.r>0.0) {
        let up = vec2<f32>(o0.x,searchY(o1.xy,o2.z,-1.0,inv));
        let e1 = textureSampleLevel(t_edges,smp_edges,up,0.0).g;
        let down = vec2<f32>(o0.x,searchY(o1.zw,o2.w,1.0,inv));
        let d = vec2<f32>(up.y,down.y)/inv.y-pixcoord.y;
        let e2 = textureSampleLevel(t_edges,smp_edges,down+vec2<f32>(0,1)*inv,0.0).g;
        let a = area(sqrt(abs(d)),e1,e2); weights.b=a.x; weights.a=a.y;
    }
    return weights;
}
)WGSL");
TN_WGSL_STRIPPED(kSmaaBlend, R"WGSL(
@fragment fn main(@location(0) coord: vec2<f32>) -> @location(0) vec4<f32> {
    let inv = 1.0/vec2<f32>(textureDimensions(t_weights));
    let current = textureSampleLevel(t_weights,smp_weights,coord,0.0);
    let a = vec4<f32>(current.x,textureSampleLevel(t_weights,smp_weights,coord+inv*vec2<f32>(0,1),0.0).g,
        current.z,textureSampleLevel(t_weights,smp_weights,coord+inv*vec2<f32>(1,0),0.0).a);
    let c = textureSampleLevel(t_input,smp_input,coord,0.0);
    if (dot(a,vec4<f32>(1.0))<0.00001) { return c; }
    var offset = vec2<f32>(select(-a.b,a.a,a.a>a.b),select(-a.r,a.g,a.g>a.r));
    if (abs(offset.x)>abs(offset.y)) { offset.y=0.0; } else { offset.x=0.0; }
    let opposite = textureSampleLevel(t_input,smp_input,coord+sign(offset)*inv,0.0);
    let s = select(abs(offset.y),abs(offset.x),abs(offset.x)>abs(offset.y));
    return mix(c,opposite,s);
}
)WGSL");

StageModule vertex() { return buildStage(buildOutput(std::nullopt, false).vertex); }
PostPass rawPass(const PostEffect& effect, std::string output, const char* body,
                 std::map<std::string, std::string> reads, bool geometry = false, bool parameters = false) {
    PostPass pass;
    pass.output = std::move(output);
    pass.reads = std::move(reads);
    pass.package.name = pass.output;
    pass.resolutionScale = effect.resolutionScale;
    pass.uniforms = effect.parameters;
    pass.temporal = effect.temporal;
    pass.redFormat = effect.kind == "GTAONode" || denoiseOfOneField(effect);
    // Keep 32-bit float only when redFormat avoids 8-bit quantization; 4-channel Denoise (SSGI) fits in RGBA16Float.
    pass.float32 = pass.redFormat && effect.kind == "DenoiseNode";
    pass.stage = effect.stage;
    StageModule fragment{Stage::Fragment};
    std::string code;
    uint32_t binding = 0, offset = 0;
    if (geometry || parameters) {
        code += "struct Uniforms {\n";
        // Sorted names also determine native byte offsets: WGSL layout and metadata agree.
        auto params = effect.parameters;
        params.erase("sampleVectors");
        params["resolution"] = {1, 1};
        for (const auto& [name, values] : params) {
            const Type t = values.size() == 16 ? Type::mat(4, 4) : values.size() == 2 ? Type::vec(2) : Type::f32();
            const auto layout = uniformLayout(t);
            offset = (offset + layout.align - 1) / layout.align * layout.align;
            fragment.uniforms.push_back({name, t, offset, layout.size,
                                         name.find("Matrix") != std::string::npos ? UpdateSchedule::Camera
                                         : name == "resolution"                   ? UpdateSchedule::Render
                                                                                  : UpdateSchedule::Material});
            code += "  " + name + ": " + t.name() + ",\n";
            offset += layout.size;
        }
        fragment.uniformBlockSize = (offset + 15) / 16 * 16;
        code += "};\n@group(0) @binding(0) var<uniform> u: Uniforms;\n";
        fragment.bindings.push_back({0, binding++, BindingKind::Uniform, "u", fragment.uniformBlockSize});
    }
    for (const auto& [name, resource] : pass.reads) {
        const bool depth = name == "depth" && resource == "depth";
        code += "@group(0) @binding(" + std::to_string(binding) + ") var t_" + name + ": " +
                (depth ? "texture_depth_2d" : "texture_2d<f32>") + ";\n";
        fragment.bindings.push_back({0, binding++, BindingKind::Texture, "t_" + name, 0, depth});
        if (!depth) {
            code += "@group(0) @binding(" + std::to_string(binding) + ") var smp_" + name + ": sampler;\n";
            fragment.bindings.push_back({0, binding++, BindingKind::Sampler, "smp_" + name});
        }
    }
    if (geometry) {
        const bool depth = pass.reads.at("depth") == "depth";
        const std::string channel = depth ? "" : ".r";
        code += "fn loadDepth(p: vec2<i32>) -> f32 { return textureLoad(t_depth,p,0)" + channel + "; }\n";
        code += "fn sampleDepth(coord: vec2<f32>) -> f32 { let size=vec2<i32>(textureDimensions(t_depth)); return "
                "loadDepth(clamp(vec2<i32>(coord*vec2<f32>(size)),vec2<i32>(0),size-1)); }\n";
        code += kGeometry;
        // A pixel whose draw wrote no normal (an unlit material, the sky's edge) reads zero; normalize(0)
        // is NaN, which three leaves to the driver. The depth-derived normal is the defined answer.
        code += effect.normal ? "fn sampleNormal(coord: vec2<f32>) -> vec3<f32> { let n = "
                                "textureSampleLevel(t_normal,smp_normal,coord,0.0).rgb; "
                                "if (dot(n,n)==0.0) { return normalFromDepth(coord); } return normalize(n); }\n"
                                "fn sampleNormalRaw(coord: vec2<f32>) -> vec3<f32> { return "
                                "textureSampleLevel(t_normal,smp_normal,coord,0.0).rgb; }\n"
                              : "fn sampleNormal(coord: vec2<f32>) -> vec3<f32> { return normalFromDepth(coord); }\n"
                                "fn sampleNormalRaw(coord: vec2<f32>) -> vec3<f32> { return normalFromDepth(coord); }\n";
    }
    if (effect.kind == "DenoiseNode") {
        const auto& samples = effect.parameters.at("sampleVectors");
        code += effect.denoiseInput != DenoiseInput::Colour ? "const packedSsgi = true;\n" : "const packedSsgi = false;\n";
        code += effect.denoiseInput == DenoiseInput::IrradianceHitShare
            ? "const aoFromHitShare = true;\n" : "const aoFromHitShare = false;\n";
        code += "const samples = array<vec3<f32>,16>(\n";
        for (size_t i = 0; i < 16; i++)
            code += "vec3<f32>(" + literal(samples[i * 3]) + "," + literal(samples[i * 3 + 1]) + "," +
                    literal(samples[i * 3 + 2]) + "),\n";
        code += ");\n";
    }
    fragment.wgsl.code = code + body;
    fragment.wgsl.id = 0;  // edited text: keyed by the text itself
    pass.package.variants.push_back({0, {vertex(), std::move(fragment)}});
    return pass;
}
} // namespace

Node importPostEffect(const json::Value& record, const std::vector<Node>& args, std::vector<std::string>& errors) {
    const auto invalid = [&](const std::string& reason) -> Node {
        errors.push_back("TN_TSL_POST_INVALID: " + get(record, "kind").string() + ": " + reason);
        return {};
    };
    auto effect = std::make_shared<PostEffect>();
    effect->kind = get(record, "kind").string();
    effect->output = get(record, "name").string();
    effect->inputs = args;
    const auto& post = get(record, "post");
    if (effect->output.empty() || !post.isObject() || !get(post, "normal").isBool() || !get(post, "temporal").isBool())
        return invalid("descriptor");
    effect->normal = get(post, "normal").boolean();
    effect->temporal = get(post, "temporal").boolean();
    const auto& scale = get(post, "resolutionScale");
    if (!scale.isNumber() || !std::isfinite(scale.number()) || scale.number() <= 0 || scale.number() > 8)
        return invalid("resolutionScale");
    effect->resolutionScale = static_cast<float>(scale.number());
    const size_t expected =
        effect->kind == "SMAANode" ? 1 : (effect->kind == "DenoiseNode" ? 2 : 1) + (effect->normal ? 1 : 0);
    if (args.size() != expected)
        return invalid("input count");
    const auto& parameters = get(post, "parameters");
    if (!parameters.isObject())
        return invalid("parameters");
    const std::vector<std::string> required =
        effect->kind == "GTAONode" ? std::vector<std::string>{"radius",
                                                              "thickness",
                                                              "distanceExponent",
                                                              "distanceFallOff",
                                                              "scale",
                                                              "samples",
                                                              "_cameraProjectionMatrix",
                                                              "_cameraProjectionMatrixInverse",
                                                              "_temporalDirection"}
        : effect->kind == "DenoiseNode"
            ? std::vector<std::string>{"lumaPhi",      "depthPhi", "normalPhi",
                                       "radius",       "index",    "_cameraProjectionMatrixInverse",
                                       "sampleVectors"}
            : std::vector<std::string>{};
    for (const auto& name : required) {
        const auto* v = parameters.find(name);
        const size_t count = name == "sampleVectors" ? 48 : name.find("Matrix") != std::string::npos ? 16 : 1;
        if (!v || !v->isArray() || v->items().size() != count)
            return invalid("parameter " + name);
        for (const auto& x : v->items()) {
            if (!x.isNumber() || !std::isfinite(x.number()) || !std::isfinite(static_cast<float>(x.number())))
                return invalid("finite parameter " + name);
            effect->parameters[name].push_back(static_cast<float>(x.number()));
        }
    }
    if (effect->kind == "GTAONode" &&
        (effect->parameters.at("samples")[0] < 1 || effect->parameters.at("samples")[0] > 256))
        return invalid("samples 1..256");
    if (effect->kind == "GTAONode") {
        // Exports from before the screen reach carry no `reachPx`: they keep the world radius.
        const auto* reach = parameters.find("reachPx");
        const double px = reach && reach->isArray() && reach->items().size() == 1 && reach->items()[0].isNumber()
                              ? reach->items()[0].number()
                              : 0;
        if (!std::isfinite(static_cast<float>(px)) || px < 0)
            return invalid("finite parameter reachPx");
        effect->parameters["reachPx"] = {static_cast<float>(px)};
    }
    const auto& images = get(post, "images");
    const size_t imageCount = effect->kind == "SMAANode" ? 2 : 1;
    if (!images.isArray() || images.items().size() != imageCount)
        return invalid("images");
    for (const auto& image : images.items()) {
        PostImage out;
        out.name = get(image, "name").string();
        const auto& w = get(image, "width");
        const auto& h = get(image, "height");
        const auto& bytes = get(image, "bytes");
        if (out.name.empty() || !w.isNumber() || !h.isNumber() || w.number() < 1 || h.number() < 1 ||
            w.number() > 4096 || h.number() > 4096 || w.number() != std::floor(w.number()) ||
            h.number() != std::floor(h.number()))
            return invalid("image dimensions");
        out.width = static_cast<uint32_t>(w.number());
        out.height = static_cast<uint32_t>(h.number());
        if (!bytes.isArray() || bytes.items().size() != size_t(out.width) * out.height * 4 ||
            !get(image, "nearest").isBool() || !get(image, "repeat").isBool() || !get(image, "flipY").isBool())
            return invalid("RGBA image");
        out.nearest = get(image, "nearest").boolean();
        out.repeat = get(image, "repeat").boolean();
        for (const auto& b : bytes.items()) {
            if (!b.isNumber() || b.number() < 0 || b.number() > 255 || b.number() != std::floor(b.number()))
                return invalid("image byte");
            out.bytes.push_back(static_cast<uint8_t>(b.number()));
        }
        if (get(image, "flipY").boolean())
            for (uint32_t y = 0; y < out.height / 2; y++)
                for (uint32_t x = 0; x < out.width * 4; x++)
                    std::swap(out.bytes[y * out.width * 4 + x], out.bytes[(out.height - 1 - y) * out.width * 4 + x]);
        effect->images.push_back(std::move(out));
    }
    if (effect->kind == "SMAANode" &&
        (effect->images[0].width != 160 || effect->images[0].height != 560 || effect->images[1].width != 66 ||
         effect->images[1].height != 33 || effect->images[0].nearest || !effect->images[1].nearest ||
         effect->images[0].repeat || effect->images[1].repeat))
        return invalid("r185 SMAA tables/samplers");
    try {
        if (effect->kind != "SMAANode")
            for (size_t i = effect->kind == "DenoiseNode" ? 1 : 0; i < args.size(); i++)
                textureName(args[i]);
    } catch (const std::exception& e) {
        return invalid(e.what());
    }
    auto n = std::make_shared<NodeData>();
    n->kind = Kind::PostEffect;
    n->type = effect->kind == "GTAONode" ? Type::f32() : Type::vec(4);
    n->name = effect->output;
    n->args = args;
    n->post = effect;
    return n;
}

bool traaResolvesLate(const PostEffect& effect) {
    const auto& beauty = effect.inputs.at(0);
    return !(beauty && beauty->kind == Kind::Texture && beauty->name == "scene");
}

std::shared_ptr<const PostEffect> traaEffect(Node root) {
    std::shared_ptr<const PostEffect> result;
    std::unordered_set<const NodeData*> seen;
    const std::function<void(Node)> visit = [&](Node node) {
        if (!node || !seen.insert(node.get()).second) return;
        if (node->post && node->post->kind == "TRAANode") {
            if (result && result != node->post)
                throw std::runtime_error("TN_NATIVE_TRAA_MULTIPLE: one scene resolve is supported");
            result = node->post;
        }
        for (const auto* list : {&node->args, &node->body, &node->otherwise})
            for (const auto& child : *list) visit(child);
    };
    visit(root);
    return result;
}

std::vector<PostPass> postPasses(Node root, std::optional<ToneMapping> toneMapping, bool srgb, Node custom) {
    std::vector<PostPass> passes;
    std::unordered_set<const NodeData*> seen;
    // A target is rendered once however it is sampled: a sample at another coordinate is a copy of
    // the target node (sampleAt), the same name over the same source, so targets count by name.
    std::unordered_set<std::string> targets;
    const std::function<void(Node)> visit = [&](Node n) {
        if (!n || !seen.insert(n.get()).second)
            return;
        for (const auto* list : {&n->args, &n->body, &n->otherwise})
            for (const auto& child : *list)
                visit(child);
        if (n->rtt && n->rtt->material)
            for (const auto& graph : n->rtt->material->nodes.graphs())
                visit(graph);
        if (n->kind == Kind::RenderTexture && targets.insert(n->name).second)
            passes.push_back(renderTexturePass(n, toneMapping, srgb, custom));
        if (!n->post)
            return;
        const auto& effect = *n->post;
        if (effect.kind == "TRAANode") {
            // Over the scene's own colour the renderer resolves right after the scene pass. Over a texture the graph
            // drew, the resolve is a pass of the graph, and the renderer draws it once that texture is ready.
            if (traaResolvesLate(effect)) {
                PostPass resolve;
                resolve.host = "traa";
                resolve.output = effect.output;
                resolve.package.name = effect.output;
                resolve.reads = {{"beauty", textureName(effect.inputs[0])}, {"depth", "depth"}};
                passes.push_back(std::move(resolve));
            }
            return;
        }
        if (effect.kind == "SSRNode") {
            std::map<std::string, std::string> reads{{"input", textureName(effect.inputs[0])},
                {"depth", textureName(effect.inputs[1])}, {"normal", textureName(effect.inputs[2])}};
            const auto metal = scalarSampler(effect.inputs[3], "metalness", effect.output, reads, passes);
            const auto ray = effect.roughness ? effect.output + "_ray" : effect.output;
            auto march = rawPass(effect, ray, (metal + kSsr).c_str(), std::move(reads), true);
            march.effect = n->post;
            passes.push_back(std::move(march));
            if (effect.roughness) {
                std::map<std::string, std::string> levels{{"mip0", ray}};
                for (uint32_t level = 1; level < 5; ++level) {
                    const auto name = "mip" + std::to_string(level);
                    levels[name] = effect.output + "_" + name;
                    auto blurEffect = effect;
                    blurEffect.parameters["_blurSpread"] = {double(level)};
                    auto blur = rawPass(blurEffect, levels[name], kSsrBlur, {{"input", ray}}, false, true);
                    blur.effect = n->post;
                    blur.mipLevel = level;
                    passes.push_back(std::move(blur));
                }
                const auto rough = scalarSampler(effect.inputs[4], "roughness", effect.output, levels, passes);
                auto resolve = rawPass(effect, effect.output, (rough + kSsrResolve).c_str(), std::move(levels));
                // r185 selects roughness LOD at the consumer pixel, after the scaled march/blur.
                resolve.resolutionScale = 1;
                passes.push_back(std::move(resolve));
            }
        } else if (effect.kind == "SMAANode") {
            const std::string edges = effect.output + "_edges", weights = effect.output + "_weights";
            const Node& tex = effect.inputs[0];
            const bool directTexture = tex && !tex->name.empty() && !tex->sampleBias && !tex->textureBinding &&
                tex->bits != 1 &&
                ((tex->kind == Kind::Texture && tex->args.size() == 1 && tex->args[0]->kind == Kind::Attribute &&
                  tex->args[0]->name == "uv") ||
                 (tex->kind == Kind::RenderTexture && tex->args.size() == 2 && tex->args[1]->kind == Kind::Attribute &&
                  tex->args[1]->name == "uv"));
            const std::string input = directTexture ? tex->name : effect.output + "_input";
            if (!directTexture) {
                const PostNode post{key(effect.inputs[0]), [&](Program& p, uint32_t, ExprId coordinate) {
                                        tsl::Build scope(p);
                                        return lower(effect.inputs[0], p, {{"uv", coordinate}, {"screenUV", coordinate}}, toneMapping, srgb, custom);
                                    }};
                auto programs = buildOutput(std::nullopt, false, &post, false);
                PostPass material;
                material.output = input;
                material.package.name = input;
                for (const Program* p : {&programs.vertex, &programs.fragment})
                    for (const auto& d : p->diagnostics())
                        material.package.errors.push_back(d.code + ": " + d.node + ": " + d.reason);
                auto fragment = buildStage(programs.fragment);
                for (const auto& binding : fragment.bindings)
                    if (binding.kind == BindingKind::Texture)
                        material.reads[binding.name.substr(2)] = binding.name.substr(2);
                material.uniforms = uniforms(effect.inputs[0]);
                material.live = uniformNodes(effect.inputs[0]);
                const auto customUniforms = uniforms(custom);
                material.uniforms.insert(customUniforms.begin(), customUniforms.end());
                const auto customLive = uniformNodes(custom);
                material.live.insert(material.live.end(), customLive.begin(), customLive.end());
                material.package.variants.push_back({0, {buildStage(programs.vertex), std::move(fragment)}});
                passes.push_back(std::move(material));
            }
            auto edgesPass = rawPass(effect, edges, kSmaaEdges, {{"input", input}});
            edgesPass.targetFormat = PostTargetFormat::RG8Unorm;
            passes.push_back(std::move(edgesPass));
            auto weight =
                rawPass(effect, weights, kSmaaWeights,
                        {{"edges", edges}, {"area", effect.images[0].name}, {"search", effect.images[1].name}});
            weight.images = effect.images;
            weight.targetFormat = PostTargetFormat::RGBA8Unorm;
            passes.push_back(std::move(weight));
            passes.push_back(rawPass(effect, effect.output, kSmaaBlend, {{"input", input}, {"weights", weights}}));
        } else {
            const bool denoise = effect.kind == "DenoiseNode";
            const size_t depth = denoise ? 1 : 0;
            std::map<std::string, std::string> reads{{"depth", textureName(effect.inputs[depth])},
                                                     {"noise", effect.images[0].name}};
            if (effect.normal)
                reads["normal"] = textureName(effect.inputs[depth + 1]);
            if (denoise)
                reads["input"] = textureName(effect.inputs[0]);
            auto pass = rawPass(effect, effect.output, denoise ? kDenoise : kGtao, std::move(reads), true);
            pass.images = effect.images;
            pass.effect = n->post;  // its uniforms are read again every frame: `ao.radius.value = r` after install
            pass.clear = denoise ? 0 : 1;
            passes.push_back(std::move(pass));
        }
    };
    visit(root);
    return passes;
}

namespace {
std::atomic<uint64_t> nextLiveEffect{0};

std::string liveName() { return "native_live_post_" + std::to_string(++nextLiveEffect); }

std::vector<double> identity16() {
    return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
}

/** A JS `Uint8Array` store: ToUint8 truncates toward zero and wraps; NaN stores 0. */
uint8_t uint8Of(double value) {
    if (!std::isfinite(value)) return 0;
    return static_cast<uint8_t>(static_cast<int64_t>(std::trunc(value)) & 255);
}

/** GTAONode.js generateMagicSquare / generateMagicSquareNoise(5), verbatim. */
PostImage magicSquareNoise(const std::string& name) {
    const int noiseSize = 5;
    const int count = noiseSize * noiseSize;
    std::vector<int> square(count, 0);
    int i = noiseSize / 2, j = noiseSize - 1;
    for (int num = 1; num <= count;) {
        if (i == -1 && j == noiseSize) { j = noiseSize - 2; i = 0; }
        else { if (j == noiseSize) j = 0; if (i < 0) i = noiseSize - 1; }
        if (square[i * noiseSize + j] != 0) { j -= 2; i++; continue; }
        square[i * noiseSize + j] = num++;
        j++; i--;
    }
    PostImage image{name, uint32_t(noiseSize), uint32_t(noiseSize), std::vector<uint8_t>(count * 4), true, true};
    for (int index = 0; index < count; ++index) {
        const double angle = (2 * std::numbers::pi * square[index]) / count;
        double x = std::cos(angle), y = std::sin(angle);
        const double length = std::sqrt(x * x + y * y);  // Vector3.normalize
        x /= length; y /= length;
        image.bytes[index * 4] = uint8Of((x * 0.5 + 0.5) * 255);
        image.bytes[index * 4 + 1] = uint8Of((y * 0.5 + 0.5) * 255);
        image.bytes[index * 4 + 2] = 127;
        image.bytes[index * 4 + 3] = 255;
    }
    return image;
}

/** examples/jsm/math/SimplexNoise.js: the 2D noise over a permutation drawn from `random`. */
class SimplexNoise {
  public:
    explicit SimplexNoise(uint32_t seed) {
        int p[256];
        for (int& value : p) value = static_cast<int>(std::floor(mulberry32(seed) * 256));
        for (int i = 0; i < 512; ++i) perm_[i] = p[i & 255];
    }
    double noise(double xin, double yin) const {
        static const int grad3[12][2] = {{1, 1}, {-1, 1}, {1, -1}, {-1, -1}, {1, 0}, {-1, 0},
                                         {1, 0}, {-1, 0}, {0, 1}, {0, -1}, {0, 1}, {0, -1}};
        const double F2 = 0.5 * (std::sqrt(3.0) - 1.0);
        const double s = (xin + yin) * F2;
        const double i = std::floor(xin + s), j = std::floor(yin + s);
        const double G2 = (3.0 - std::sqrt(3.0)) / 6.0;
        const double t = (i + j) * G2;
        const double x0 = xin - (i - t), y0 = yin - (j - t);
        const int i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
        const double x1 = x0 - i1 + G2, y1 = y0 - j1 + G2;
        const double x2 = x0 - 1.0 + 2.0 * G2, y2 = y0 - 1.0 + 2.0 * G2;
        const int ii = static_cast<int>(i) & 255, jj = static_cast<int>(j) & 255;
        const int gi[3] = {perm_[ii + perm_[jj]] % 12, perm_[ii + i1 + perm_[jj + j1]] % 12,
                           perm_[ii + 1 + perm_[jj + 1]] % 12};
        const double xs[3] = {x0, x1, x2}, ys[3] = {y0, y1, y2};
        double n = 0;
        for (int c = 0; c < 3; ++c) {
            double tc = 0.5 - xs[c] * xs[c] - ys[c] * ys[c];
            if (tc < 0) continue;
            tc *= tc;
            n += tc * tc * (grad3[gi[c]][0] * xs[c] + grad3[gi[c]][1] * ys[c]);
        }
        return 70.0 * n;
    }

  private:
    int perm_[512];
};

/** DenoiseNode.js generateDefaultNoise(64). */
PostImage simplexNoise(const std::string& name, uint32_t seed) {
    constexpr int size = 64;
    const SimplexNoise simplex(seed);
    PostImage image{name, uint32_t(size), uint32_t(size), std::vector<uint8_t>(size * size * 4), true, true};
    for (int i = 0; i < size; ++i)
        for (int j = 0; j < size; ++j) {
            const double x = i, y = j;
            uint8_t* at = &image.bytes[(i * size + j) * 4];
            at[0] = uint8Of((simplex.noise(x, y) * 0.5 + 0.5) * 255);
            at[1] = uint8Of((simplex.noise(x + size, y) * 0.5 + 0.5) * 255);
            at[2] = uint8Of((simplex.noise(x, y + size) * 0.5 + 0.5) * 255);
            at[3] = uint8Of((simplex.noise(x + size, y + size) * 0.5 + 0.5) * 255);
        }
    return image;
}

PostImage decodedTable(const std::string& name, bool area) {
    PostImage image{name, 0, 0, {}, !area, false};
    image.bytes = smaaTable(area, image.width, image.height);
    return image;
}

void requireTexture(const Node& node, const char* what) {
    // A check, not a catch: the Wasm build compiles the engine without exception handling.
    if (!textureSource(node)) throw std::runtime_error(std::string("TN_TSL_POST_INPUT: ") + what + " must be a texture node");
}
}  // namespace

double mulberry32(uint32_t& state) {
    state += 0x6D2B79F5u;
    uint32_t t = state;
    t = (t ^ (t >> 15)) * (t | 1u);
    t ^= t + (t ^ (t >> 7)) * (t | 61u);
    return static_cast<double>(t ^ (t >> 14)) / 4294967296.0;
}

std::shared_ptr<PostEffect> gtaoEffect(Node depth, Node normal) {
    requireTexture(depth, "GTAO depth");
    if (normal) requireTexture(normal, "GTAO normal");
    auto effect = std::make_shared<PostEffect>();
    effect->kind = "GTAONode";
    effect->output = liveName();
    effect->inputs = normal ? std::vector<Node>{depth, normal} : std::vector<Node>{depth};
    effect->normal = normal != nullptr;
    effect->parameters = {{"radius", {0.25f}}, {"reachPx", {0}}, {"thickness", {1}}, {"distanceExponent", {1}},
                          {"distanceFallOff", {1}}, {"scale", {1}}, {"samples", {16}},
                          {"_cameraProjectionMatrix", identity16()}, {"_cameraProjectionMatrixInverse", identity16()},
                          {"_temporalDirection", {0}}};
    effect->images = {magicSquareNoise(effect->output + "_noise")};
    return effect;
}

std::shared_ptr<PostEffect> ssrEffect(Node color, Node depth, Node normal, Node metalness, Node roughness) {
    requireTexture(color, "SSR color");
    requireTexture(depth, "SSR depth");
    requireTexture(normal, "SSR normal");
    auto effect = std::make_shared<PostEffect>();
    effect->kind = "SSRNode";
    effect->output = liveName();
    effect->normal = true;
    effect->roughness = roughness != nullptr;
    effect->inputs = {color, depth, normal, metalness ? metalness : float_(0), roughness ? roughness : float_(0)};
    effect->parameters = {{"maxDistance", {1}}, {"thickness", {0.1f}}, {"opacity", {1}},
        {"quality", {0.5f}}, {"maxSteps", {1e6f}}, {"blurQuality", {2}}, {"reflectNonMetals", {0}}, {"binaryRefine", {0}},
        {"intensity", {1}}, {"maxLuminance", {10}}, {"cameraNear", {0.1f}},
        {"_cameraProjectionMatrix", identity16()}, {"_cameraProjectionMatrixInverse", identity16()},
        {"_cameraWorldMatrix", identity16()}};
    return effect;
}

std::shared_ptr<PostEffect> denoiseEffect(Node input, Node depth, Node normal, uint32_t seed, DenoiseInput layout) {
    requireTexture(input, "denoise input");
    requireTexture(depth, "denoise depth");
    if (normal) requireTexture(normal, "denoise normal");
    auto effect = std::make_shared<PostEffect>();
    effect->kind = "DenoiseNode";
    effect->output = liveName();
    effect->inputs = normal ? std::vector<Node>{input, depth, normal} : std::vector<Node>{input, depth};
    effect->normal = normal != nullptr;
    effect->denoiseInput = layout;
    if (layout != DenoiseInput::Colour && denoiseOfOneField(*effect))
        throw std::runtime_error("packed SSGI denoise requires an RGBA input");
    // generateDenoiseSamples(16, 2, 1): float32, as the uniform array stores them.
    std::vector<double> samples;
    for (int i = 0; i < 16; ++i) {
        const double angle = 2 * std::numbers::pi * 2 * i / 16;
        samples.insert(samples.end(), {float(std::cos(angle)), float(std::sin(angle)), float(std::pow(i / 15.0, 1))});
    }
    effect->parameters = {{"lumaPhi", {5}}, {"depthPhi", {5}}, {"normalPhi", {5}}, {"radius", {5}}, {"index", {0}},
                          {"_cameraProjectionMatrixInverse", identity16()}, {"sampleVectors", samples}};
    effect->images = {simplexNoise(effect->output + "_noise", seed)};
    return effect;
}

std::shared_ptr<PostEffect> smaaEffect(Node input) {
    auto effect = std::make_shared<PostEffect>();
    effect->kind = "SMAANode";
    effect->output = liveName();
    effect->inputs = {std::move(input)};
    // SMAANode: the area table filters linearly, the search table is nearest; neither repeats nor flips.
    effect->images = {decodedTable(effect->output + "_area", true), decodedTable(effect->output + "_search", false)};
    return effect;
}

Node effectNode(const std::shared_ptr<PostEffect>& effect) {
    auto n = std::make_shared<NodeData>();
    n->kind = Kind::PostEffect;
    n->type = Type::vec(4);
    n->name = effect->output;
    n->args = effect->inputs;
    n->post = effect;
    return n;
}

namespace {
Node renderTexture(Node source, double scale) {
    auto target = std::make_shared<NodeData>();
    target->kind = Kind::RenderTexture;
    target->name = liveName();
    target->type = Type::vec(4);
    target->args = {std::move(source), uv()};
    target->scale = scale;
    return target;
}
Node sampleAt(const Node& target, Node coordinate) {
    auto sampled = std::make_shared<NodeData>(*target);
    sampled->args[1] = std::move(coordinate);
    return sampled;
}
/** `Fn(() => { ...statements; return value; })()`: the body with its return value. */
Node functionCall(const Block& block, Node value) {
    auto body = std::make_shared<NodeData>(*block.node());
    body->type = value->type;
    body->args = {std::move(value)};
    return body;
}
}  // namespace

Node bloom(Node input, double strength, double radius, double threshold) {
    const std::string id = std::to_string(++nextLiveEffect);
    const Node strengthU = uniform("bloomStrength" + id, Type::f32(), {float(strength)});
    const Node radiusU = uniform("bloomRadius" + id, Type::f32(), {float(radius)});
    const Node thresholdU = uniform("bloomThreshold" + id, Type::f32(), {float(threshold)});
    const Node smoothWidthU = uniform("bloomSmoothWidth" + id, Type::f32(), {0.01f});
    constexpr double resolutionScale = 0.5;
    // luminosityHighPass: luminance by the Rec. 709 coefficients of the linear working space.
    const Node luma = dot(swizzle(input, "xyz"), vec3({float_(0.2126), float_(0.7152), float_(0.0722)}));
    const Node alpha = smoothstep(thresholdU, add(thresholdU, smoothWidthU), luma);
    Node current = renderTexture(mix(vec4({float_(0)}), input, alpha), resolutionScale);
    std::vector<Node> mips;
    const int kernels[5] = {6, 10, 14, 18, 22};
    for (int mip = 0; mip < 5; ++mip) {
        const int kernel = kernels[mip];
        const double sigma = kernel / 3.0;
        std::vector<double> coefficients(kernel);
        for (int i = 0; i < kernel; ++i)
            coefficients[i] = (0.39894 * std::exp((-0.5 * i * i) / (sigma * sigma))) / sigma;
        // r187 BloomNode.js:519-531 merges adjacent taps into one bilinear fetch: the pair's weights sum to
        // `weight` and land at `offset`, which a linear read of the target interpolates exactly.
        std::vector<double> offsets, weights;
        for (int i = 1; i < kernel; i += 2) {
            const double wa = coefficients[i];
            const double wb = (i + 1) < kernel ? coefficients[i + 1] : 0.0;
            const double weight = wa + wb;
            offsets.push_back((i * wa + (i + 1) * wb) / weight);
            weights.push_back(weight);
        }
        for (const auto& direction : {vec2({float_(1), float_(0)}), vec2({float_(0), float_(1)})}) {
            const Node source = current;
            const Node invSize = div(vec2({float_(1)}), uniform("postTargetSize", Type::vec(2), {1, 1}));
            Block block;
            const Var sum = block.var(mul(swizzle(sampleAt(source, uv()), "xyz"), float_(coefficients[0])));
            for (size_t i = 0; i < offsets.size(); ++i) {
                const Node offset = mul(mul(direction, invSize), float_(offsets[i]));
                const Node pair = add(swizzle(sampleAt(source, add(uv(), offset)), "xyz"),
                                      swizzle(sampleAt(source, sub(uv(), offset)), "xyz"));
                block.assign(sum, add(sum.read(), mul(pair, float_(weights[i]))));
            }
            current = renderTexture(functionCall(block, vec4({sum.read(), float_(1)})), resolutionScale / std::pow(2, mip));
        }
        mips.push_back(current);
    }
    Node sum = vec4({float_(0)});
    for (int i = 0; i < 5; ++i) {
        const Node factor = float_(1 - i * 0.2);
        sum = add(sum, mul(mul(mips[i], mix(factor, sub(float_(1.2), factor), radiusU)),
                           vec4({vec3({float_(1)}), float_(1)})));
    }
    // Named after the bloom, so bloomParameter finds its strength, radius, threshold and smoothWidth.
    auto output = std::make_shared<NodeData>(*renderTexture(mul(sum, strengthU), resolutionScale));
    output->name = "native_bloom_" + id;
    return output;
}

Node bloomParameter(const Node& bloomNode, std::string_view name) {
    constexpr std::string_view prefix = "native_bloom_";
    if (!bloomNode || bloomNode->kind != Kind::RenderTexture || !bloomNode->name.starts_with(prefix)) return {};
    if (name != "strength" && name != "radius" && name != "threshold" && name != "smoothWidth") return {};
    const std::string uniformName = "bloom" + std::string(1, char(std::toupper(name.front()))) +
                                    std::string(name.substr(1)) + bloomNode->name.substr(prefix.size());
    for (const Node& node : uniformNodes(bloomNode))
        if (node->name == uniformName) return node;
    return {};
}

} // namespace tn::engine::shader::graph
