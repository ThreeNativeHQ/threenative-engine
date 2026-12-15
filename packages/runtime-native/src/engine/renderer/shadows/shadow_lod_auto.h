#pragma once

#include "engine/renderer/shadows/virtual/atlas.h"

namespace tn::engine {
class BufferAttribute;
class BufferGeometry;
}  // namespace tn::engine

namespace tn::engine::shadows {

/**
 * Builds an automatic multi-rung index-only shadow LOD chain for dense indexed triangle meshes
 * (static or skinned) using vertex clustering, preserving skinning seams by dominant bone weight.
 * Returns an empty chain when the geometry is ineligible or does not simplify enough.
 */
ShadowLodChain buildAutoShadowLodChain(const BufferGeometry& geometry,
                                       const BufferAttribute* skinIndex = nullptr,
                                       const BufferAttribute* skinWeight = nullptr);

}  // namespace tn::engine::shadows
