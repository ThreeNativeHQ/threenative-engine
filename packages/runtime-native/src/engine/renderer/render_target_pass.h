#pragma once

// A game's RenderTarget (scene/render_target.h) drawn and read by the renderer: the target keeps its
// own renderer on the main renderer's device (Renderer::sibling) and its own render database, as a
// reflector pass does. A render into it draws the linear HDR scene colour, before post and the output
// transform (no tone mapping, no colour-space conversion), which is what three r185 writes into a
// render target, and that colour is what a material sampling `target.texture` reads.

#include "engine/renderer/renderer.h"
#include "engine/scene/render_target.h"

#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace tn::engine {

/** Last submitted draw on this target, borrowed until it is drawn or released again. */
const Renderer::FrameStats* renderTargetFrameStats(const RenderTarget& target);

/** A pending environment bake skipped this target's draw. Pump it before sampling a synchronous frame. */
bool renderTargetEnvironmentPending(const RenderTarget& target);

class Camera;
class Object3D;

/**
 * Draws `root` (a Scene or any Object3D) through `camera` into `target`, clearing to `clear`, with
 * shadow maps when `shadowMap` (three's renderer.shadowMap.enabled). Returns what the target's render
 * refused or skipped by name (empty when it drew).
 *
 * `deferred` plans the draw now and hands its recording to `main` (Renderer::deferTarget): it happens in the next frame,
 * after the post render-to-texture passes when the post graph samples the target, else ahead of the scene pass. A deferred
 * target has no depth texture to copy (refused by name): the copy would read the depth of the previous draw.
 *
 * A target with MRT textures (`target.more`) draws once per texture, each with the material mrtNode output of that
 * texture's name; `primary` is false for those attachment draws (their unnamed outputs write zero).
 *
 * `autoClear` false (three's renderer.autoClear) draws over the target's colour and depth instead of clearing them first.
 *
 * An array target (`target.layers` > 1) draws now, never deferred, and its colour is copied into `layer` of the array a
 * material samples. When the texture's `generateMipmaps` is on, every layer's mip chain is built after that copy, as
 * three's finishRender does once the last layer is drawn. A plain target with `generateMipmaps` is sampled from such a
 * copy too: one image and its mip chain.
 */
std::vector<std::string> renderToTarget(Renderer& main, RenderTarget& target, Object3D& root, Camera& camera,
                                        std::array<double, 4> clear, bool shadowMap, bool deferred = false,
                                        bool primary = true, bool autoClear = true, uint32_t layer = 0);

/** three's renderer.clear(color, depth) while `target` is set: clears its colour to `clear` and/or its depth, every MRT texture. */
void clearRenderTarget(Renderer& main, RenderTarget& target, std::array<double, 4> clear, bool color, bool depth);

/** The colour view a material samples for `target`, drawing an empty frame first if it never rendered. */
WGPUTextureView renderTargetView(Renderer& main, RenderTarget& target);
/** The colour texture behind `renderTargetView` (its last render), which a texture copy reads. */
WGPUTexture renderTargetTexture(Renderer& main, RenderTarget& target);

/**
 * The region [x, y, width, height] of the target's last render, as tightly packed rows (top row first)
 * in the target's own format: RGBA32Float (16 bytes a pixel) for a FloatType target, else RGBA16Float
 * (8 bytes), delivered from poll(). OutOfRange for a region outside the
 * target, InvalidHandle for a target that never rendered. An array target reads mip `level` of `layer` (three's
 * readRenderTargetPixelsAsync faceIndex); a plain target has layer and level 0 only.
 */
GpuStatus readRenderTarget(RenderTarget& target, uint32_t x, uint32_t y, uint32_t width, uint32_t height,
                           ReadbackCallback done, uint32_t layer = 0, uint32_t level = 0);

}  // namespace tn::engine
