#include "engine/scene/material.h"
#include "engine/scene/render_target.h"
#include <stdexcept>

#include "engine/foundation/operation_trace.h"

#include <atomic>

namespace tn::engine {

namespace {
std::atomic<uint32_t> nextMaterialId{0};  // three's `_materialId`; atomic for the glTF loader thread (PRD-860)
}

Material::Material(MaterialType t, bool node) : type(t), nodeMaterial(node), id(nextMaterialId++) {
    specular.setHex(0x111111);  // MeshPhongMaterial's default, through ColorManagement as setHex does
}

void Material::dispose() {
    TN_TRACE_OPERATION();
    Event event{"dispose"};
    events.dispatchEvent(event);
}

uint32_t Material::changedSwitches(const Material* previous) const {
    uint32_t changes = 0;
    for (const auto field : switches_) {
        if (field != &Material::alphaTest && type != MaterialType::Physical) continue;
        changes += (this->*field > 0) != (previous && previous->*field > 0);
    }
    return changes;
}

std::shared_ptr<Material> Material::clone() const {
    TN_TRACE_OPERATION();
    auto copy = std::make_shared<Material>(*this);
    copy->id = nextMaterialId++;
    copy->uuid = generateUuid();
    copy->version_ = 0;
    copy->publicVersion_ = changedSwitches(nullptr);
    return copy;
}

Material& Material::copy(const Material& source) {
    TN_TRACE_OPERATION();
    if (&source == this) return *this;
    const MaterialType keptType = type;
    const bool keptRaw = rawNodeMaterial, keptNode = nodeMaterial, keptSprite = spriteMaterial, keptLine = lineMaterial,
              keptPoints = pointsMaterial;
    const uint32_t keptId = id, keptVersion = version_;
    // NodeMaterial.copy skips setters unavailable on the source.
    const bool keepPhysical = nodeMaterial && type == MaterialType::Physical && source.type != MaterialType::Physical;
    double retained[std::size(switches_)];
    if (keepPhysical) {
        for (size_t i = 0; i < std::size(switches_); ++i) retained[i] = this->*switches_[i];
    }
    const uint32_t nextPublic = publicVersion_ +
        (keepPhysical ? uint32_t((alphaTest > 0) != (source.alphaTest > 0)) : changedSwitches(&source));
    // NodeMaterial.copy leaves a field alone when the source does not define it.
    std::optional<Stroke> keptStroke;
    if (nodeMaterial && typeName().starts_with("Mesh") && !source.typeName().starts_with("Mesh"))
        keptStroke = stroke;
    const std::string keptUuid = uuid;
    *this = source;
    if (keptStroke) stroke = std::move(*keptStroke);
    if (keepPhysical) {
        for (size_t i = 0; i < std::size(switches_); ++i)
            if (switches_[i] != &Material::alphaTest) this->*switches_[i] = retained[i];
    }
    type = keptType;
    nodeMaterial = keptNode;
    rawNodeMaterial = keptRaw;
    spriteMaterial = keptSprite;
    lineMaterial = keptLine;
    pointsMaterial = keptPoints;
    id = keptId;
    uuid = keptUuid;
    version_ = keptVersion;
    publicVersion_ = nextPublic;
    needsUpdate();
    return *this;
}

std::string_view Material::typeName() const {
    if (rawNodeMaterial)
        return "NodeMaterial";
    if (spriteMaterial) return nodeMaterial ? "SpriteNodeMaterial" : "SpriteMaterial";
    if (pointsMaterial) return nodeMaterial ? "PointsNodeMaterial" : "PointsMaterial";
    if (lineMaterial) return "LineBasicMaterial";
    if (nodeMaterial)
        return type == MaterialType::Basic ? "MeshBasicNodeMaterial"
               : type == MaterialType::Physical ? "MeshPhysicalNodeMaterial" : "MeshStandardNodeMaterial";
    switch (type) {
        case MaterialType::Basic: return "MeshBasicMaterial";
        case MaterialType::Lambert: return "MeshLambertMaterial";
        case MaterialType::Phong: return "MeshPhongMaterial";
        case MaterialType::Standard: return "MeshStandardMaterial";
        case MaterialType::Physical: return "MeshPhysicalMaterial";
    }
    return "Material";
}

std::shared_ptr<Texture> Texture::clone() const {
    TN_TRACE_OPERATION();
    if (depthTexture) {
        // DepthTexture.copy in r188 replaces the shared source after Texture.copy marks it dirty.
        // Start with fresh storage so every reference member binds to this clone's source.
        auto copy = std::make_shared<Texture>();
        copy->compareFunction = compareFunction;
        copy->initDepth(width, height, depthType(), imageSource->omittedWidth, imageSource->omittedHeight);
        copy->depth = depth;
        copy->name = name;
        copy->source = source;
        copy->mapping = mapping;
        copy->wrapS = wrapS;
        copy->wrapT = wrapT;
        copy->wrapR = wrapR;
        copy->magFilter = magFilter;
        copy->minFilter = minFilter;
        copy->format = format;
        copy->type = type;
        copy->channel = channel;
        copy->internalFormat = internalFormat;
        copy->matrixAutoUpdate = matrixAutoUpdate;
        copy->normalized = normalized;
        copy->unpackAlignment = unpackAlignment;
        copy->flipY = flipY;
        copy->generateMipmaps = generateMipmaps;
        copy->mipmapsAutoUpdate = mipmapsAutoUpdate;
        copy->anisotropy = anisotropy;
        copy->colorSpace = colorSpace;
        copy->repeat = repeat;
        copy->offset = offset;
        copy->rotation = rotation;
        copy->center = center;
        copy->matrix = matrix;
        copy->renderTarget = renderTarget;
        copy->setVersion(1);
        ++imageSource->version;
        return copy;
    }
    std::shared_ptr<Texture> copy;
    if (const auto* data = dynamic_cast<const DataTexture*>(this))
        copy = std::make_shared<DataTexture>(*data);
    else
        copy = std::make_shared<Texture>(*this);
    copy->pmremVersion_ = copy->pmremRevision_ = 0;
    copy->setVersion(0);  // Start a new upload history over the shared source.
    copy->needsUpdate();
    return copy;
}

void Texture::needsUpdate(bool dirty) {
    TN_TRACE_OPERATION();
    if (!dirty) return;
    ++version_;
    ++revision_;
    ++imageSource->version;
}

void Texture::needsPMREMUpdate(bool dirty) {
    TN_TRACE_OPERATION();
    if (dirty) setPmremVersion(pmremVersion_ + 1);
}

void Texture::initDepth(uint32_t w, uint32_t h, double publicType, bool omitWidth, bool omitHeight) {
    TN_TRACE_OPERATION();
    depthTexture = true;
    imageSource->storageDimensions = 3;
    imageSource->omittedWidth = omitWidth;
    imageSource->omittedHeight = omitHeight;
    width = w;
    height = h;
    otherDepthType = publicType;
    type = publicType == 1014 || publicType == 1015 ? uint16_t(publicType) : 0;
    format = 1026;
    flipY = generateMipmaps = false;
    minFilter = magFilter = uint16_t(TextureFilter::Nearest);
}

void Texture::initStorage(uint32_t w, uint32_t h, uint32_t d, bool isVolume) {
    TN_TRACE_OPERATION();
    storageTexture = true;
    volume = isVolume;
    imageSource->storageDimensions = volume ? 3 : 2;
    width = w;
    height = h;
    depth = d;
    minFilter = magFilter = uint16_t(TextureFilter::Linear);
    mipmapsAutoUpdate = !volume;
}

void Texture::setSize(uint32_t w, uint32_t h, uint32_t d) {
    TN_TRACE_OPERATION();
    if (width == w && height == h && depth == d) return;
    width = w;
    height = h;
    depth = d;
    retireView(true);
}

void Texture::dispose() {
    TN_TRACE_OPERATION();
    retireView(false);
}

void RenderTarget::releaseGpuState() {
    gpu.reset();
    if (texture) texture->retireView(false, false);
    if (layerTexture) layerTexture->retireView(false, false);
    // The extra targets are private MRT attachments, not independent public disposals.
    for (const auto& attachment : more) attachment->releaseGpuState();
}

void RenderTarget::dispose() {
    TN_TRACE_OPERATION();
    releaseGpuState();
    Event event{"dispose"};
    dispatchEvent(event);
}

bool RenderTarget::setSize(uint32_t w, uint32_t h, uint32_t d) {
    TN_TRACE_OPERATION();
    if (!layerTexture) throw std::logic_error("expected a layered render target");
    auto& output = *layerTexture;
    if (output.width == w && output.height == h && imageDepth == d) return false;
    // The private 2D pass keeps its minimum allocation. Only the public image may be empty.
    setSize(w, h);
    gpu.reset();
    output.width = w;
    output.height = h;
    imageDepth = d;
    if (!output.cube) output.depth = d;
    // RenderTarget.dispose notifies the target, not the attached texture (r188 RenderTarget.js:405).
    output.retireView(true, false);
    return true;
}

void Texture::retireView(bool resized, bool notify) {
    // All clones observe a resize. Explicit disposal retires only the receiver.
    if (resized) ++imageSource->storageRevision;
    // RenderTarget owns its attachments. Standalone textures can be uploaded again on next use.
    if (renderTarget.expired()) ident.renew();
    // Retained draws must rebind attachments after their target releases its GPU state.
    if (!resized) ++revision_;
    if (!notify) return;
    Event event{"dispose"};
    dispatchEvent(event);
}

void Texture::updateMatrix() {
    TN_TRACE_OPERATION();
    matrix.setUvTransform(offset.x, offset.y, repeat.x, repeat.y, rotation, center.x, center.y);
}

void Texture::addUpdateRange(uint64_t start, uint64_t count) {
    TN_TRACE_OPERATION();
    pending_.ranges.push_back({start, count});
}

void Texture::clearUpdateRanges() const {
    TN_TRACE_OPERATION();
    if (!pending_.ranges.empty()) ++pending_.generation;
    pending_.ranges.clear();
}

}  // namespace tn::engine
