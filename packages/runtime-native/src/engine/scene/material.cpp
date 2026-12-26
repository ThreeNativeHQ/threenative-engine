#include "engine/scene/material.h"
#include "engine/foundation/math/Primitives.h"
#include "engine/scene/render_target.h"
#include <stdexcept>

#include "engine/foundation/operation_trace.h"

#include <atomic>
#include <cmath>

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

static void cloneClippingPlanes(Material& material) {
    if (material.clippingPlanes)
        for (auto& plane : *material.clippingPlanes)
            plane = std::make_shared<Plane>(*plane);
}

std::shared_ptr<Material> Material::clone() const {
    TN_TRACE_OPERATION();
    auto copy = std::make_shared<Material>(*this);
    cloneClippingPlanes(*copy);
    copy->id = nextMaterialId++;
    copy->uuid = generateUuid();
    copy->version_ = 0;
    copy->publicVersion_ = changedSwitches(nullptr);
    return copy;
}

Material& Material::copy(const Material& source) {
    TN_TRACE_OPERATION();
    if (&source == this) {
        cloneClippingPlanes(*this);
        return *this;
    }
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
    if (nodeMaterial && ((lineMaterial && !source.lineMaterial) ||
                         (typeName().starts_with("Mesh") && !source.typeName().starts_with("Mesh"))))
        keptStroke = stroke;
    const std::string keptUuid = uuid;
    // A classic material has no node slots. NodeMaterial.copy leaves those on the receiver.
    const bool litNode = nodeMaterial && (type == MaterialType::Lambert || type == MaterialType::Phong);
    const bool keepNodes = !nodeMaterial || ((litNode || lineMaterial) && !source.nodeMaterial);
    const bool keptLights = lights;
    std::optional<shader::MaterialNodes> keptNodes;
    // Other node classes lack the two Phong-specific slots. Preserve those
    // on a Phong receiver and keep them out of other materials' graph walks.
    const bool copyPhong = nodeMaterial && type == MaterialType::Phong &&
                           source.nodeMaterial && source.type == MaterialType::Phong;
    const bool retainPhong = nodeMaterial && type == MaterialType::Phong && !copyPhong && !keepNodes;
    auto shininessSlot = retainPhong ? std::move(nodes.shininessNode) : shader::graph::Node{};
    auto specularSlot = retainPhong ? std::move(nodes.specularNode) : shader::graph::Node{};
    auto retainedGraphs = keepNodes ? std::move(unsupportedGraphs) : decltype(unsupportedGraphs){};
    if (keepNodes) keptNodes = std::move(nodes);
    *this = source;
    cloneClippingPlanes(*this);
    if (keepNodes) {
        unsupportedGraphs = std::move(retainedGraphs);
        nodes = std::move(*keptNodes);
        lights = keptLights;
    } else if (!copyPhong) {
        nodes.shininessNode = std::move(shininessSlot);
        nodes.specularNode = std::move(specularSlot);
    }
    // r188 NodeMaterial.copy enumerates the destination. A line lacks the mesh
    // and sprite overrides, including the emissive term buildBasic would add.
    if (keptNode && keptLine) {
        nodes.emissiveNode.reset();
        nodes.roughnessNode.reset();
        nodes.metalnessNode.reset();
        nodes.irradianceNode.reset();
        nodes.scaleNode.reset();
        nodes.rotationNode.reset();
    }
    if (!litNode && !(keptNode && keptLine)) unsupportedGraphs.clear();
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

const char* Material::unsupportedGraph() const {
    if (!unsupportedGraphs.empty()) return unsupportedGraphs.begin()->first.c_str();
    if (!lineMaterial || !nodeMaterial) return nullptr;
    // Retain inherited state across copies, but refuse a draw that would silently omit it.
    if (nodes.lightMapNode) return "lightMapNode";
    if (nodes.backdropNode) return "backdropNode";
    if (nodes.backdropAlphaNode) return "backdropAlphaNode";
    if (nodes.outputNode) return "outputNode";
    if (nodes.receivedShadowPositionNode) return "receivedShadowPositionNode";
    if (nodes.normalNode) return "normalNode";
    if (nodes.aoNode) return "aoNode";
    if (nodes.envNode) return "envNode";
    if (nodes.maskShadowNode) return "maskShadowNode";
    if (nodes.castShadowPositionNode) return "castShadowPositionNode";
    return nullptr;
}

std::string_view Material::typeName() const {
    if (rawNodeMaterial)
        return "NodeMaterial";
    if (spriteMaterial) return nodeMaterial ? "SpriteNodeMaterial" : "SpriteMaterial";
    if (pointsMaterial) return nodeMaterial ? "PointsNodeMaterial" : "PointsMaterial";
    if (lineMaterial) return nodeMaterial ? "LineBasicNodeMaterial" : "LineBasicMaterial";
    if (nodeMaterial) {
        switch (type) {
            case MaterialType::Basic: return "MeshBasicNodeMaterial";
            case MaterialType::Lambert: return "MeshLambertNodeMaterial";
            case MaterialType::Phong: return "MeshPhongNodeMaterial";
            case MaterialType::Standard: return "MeshStandardNodeMaterial";
            case MaterialType::Physical: return "MeshPhysicalNodeMaterial";
        }
    }
    switch (type) {
        case MaterialType::Basic: return "MeshBasicMaterial";
        case MaterialType::Lambert: return "MeshLambertMaterial";
        case MaterialType::Phong: return "MeshPhongMaterial";
        case MaterialType::Standard: return "MeshStandardMaterial";
        case MaterialType::Physical: return "MeshPhysicalMaterial";
    }
    return "Material";
}

void Texture::copyOptions(const Texture& other) {
    name = other.name;
    source = other.source;
    mapping = other.mapping;
    wrapS = other.wrapS;
    wrapT = other.wrapT;
    wrapR = other.wrapR;
    magFilter = other.magFilter;
    minFilter = other.minFilter;
    format = other.format;
    type = other.type;
    if (framebufferTexture) {
        const auto& from = other.framebufferTexture;
        framebufferTexture->type = from ? from->type : other.type;
        framebufferTexture->format = from ? from->format : other.format;
        if (from) framebufferTexture->mipmapRefs = from->mipmapRefs;
        else framebufferTexture->mipmapRefs.clear();
        // onUpdate belongs to the receiver. Texture.copy preserves it.
    }
    channel = other.channel;
    internalFormat = other.internalFormat;
    matrixAutoUpdate = other.matrixAutoUpdate;
    normalized = other.normalized;
    isArrayTexture = other.isArrayTexture;
    isPMREMTexture = other.isPMREMTexture;
    unpackAlignment = other.unpackAlignment;
    premultiplyAlpha = other.premultiplyAlpha;
    flipY = other.flipY;
    generateMipmaps = other.generateMipmaps;
    mipmapsAutoUpdate = other.mipmapsAutoUpdate;
    anisotropy = other.anisotropy;
    colorSpace = other.colorSpace;
    repeat = other.repeat;
    offset = other.offset;
    rotation = other.rotation;
    center = other.center;
    matrix = other.matrix;
    renderTarget = other.renderTarget;
    publicTarget = other.publicTarget;
    isRenderTargetTexture = other.isRenderTargetTexture;
}

// Both full uploads and budgeted slices stage transformed rows. Clones can request different
// alpha handling over the same Source, so keep its original bytes intact.
const uint8_t* Texture::uploadRows(uint32_t first, uint32_t count, std::vector<uint8_t>& staging) const {
    const auto stride = size_t(width()) * bytesPerTexel();
    if (width() > SIZE_MAX / bytesPerTexel() || !stride || !count || first > height() || count > height() - first || data().size() / stride < height())
        throw std::runtime_error("TN_NATIVE_TEXTURE_INVALID: image upload rows");
    const bool multiply = premultiplyAlpha && imagePixels && type == kTextureUnsignedByteType && !compressed();
    const auto* pixels = data().data() + size_t(first) * stride;
    if (!flipY && !multiply) return pixels;
    staging.resize(size_t(count) * stride);
    if (flipY) {
        for (uint32_t y = 0; y < count; ++y)
            std::memcpy(staging.data() + size_t(y) * stride, data().data() + size_t(height() - 1 - first - y) * stride, stride);
    } else {
        std::memcpy(staging.data(), pixels, staging.size());
    }
    if (multiply) {
        for (size_t i = 0; i < staging.size(); i += 4)
            for (size_t c = i; c < i + 3; ++c)
                staging[c] = static_cast<uint8_t>((staging[c] * staging[i + 3] + 127) / 255);
    }
    return staging.data();
}

Texture& Texture::copy(const Texture& other, bool deferUpload) {
    TN_TRACE_OPERATION();
    // Preserve this texture's history, listeners, pending updates and member aliases.
    const auto uploads = uploadVersion(), revision = version();
    imageSource = other.imageSource;
    version_ = uploads - imageSource->streamedMipVersion;
    revision_ = revision - imageSource->streamedMipVersion - imageSource->storageRevision;
    copyOptions(other);
    missingWrapR = other.missingWrapR || (!other.array && !other.volume);
    missingCompareFunction = other.missingCompareFunction || !other.depthTexture;
    if (auto* data = dynamic_cast<DataTexture*>(this))
        if (const auto* input = dynamic_cast<const DataTexture*>(&other)) data->sourceLanes = input->sourceLanes;
    // The facade copies JSON metadata before setting needsUpdate. A cycle aborts the upload.
    if (!deferUpload || framebufferTexture) needsUpdate();
    if (depthTexture || framebufferTexture) {
        // Both classes mark the incoming source, then keep a private image.
        auto fresh = std::make_shared<TextureSource>();
        fresh->framebufferImage = bool(framebufferTexture);
        fresh->storageDimensions = framebufferTexture ? 2 : 3;
        fresh->omittedWidth = imageSource->omittedWidth;
        fresh->omittedHeight = imageSource->omittedHeight;
        fresh->width = width();
        fresh->height = height();
        fresh->depth = depth();
        imageSource = std::move(fresh);
        if (depthTexture) {
            compareFunction = other.compareFunction;
            otherDepthType = other.otherDepthType;
        }
        version_ = uploads + 1;
        revision_ = revision + 1;
    }
    return *this;
}

std::shared_ptr<Texture> Texture::clone() const {
    TN_TRACE_OPERATION();
    if (framebufferTexture) {
        auto next = std::make_shared<Texture>();
        next->initFramebuffer(0, 0, true, true);
        next->copy(*this);
        return next;
    }
    if (depthTexture) {
        // DepthTexture.copy in r188 replaces the shared source after Texture.copy marks it dirty.
        auto copy = std::make_shared<Texture>();
        copy->compareFunction = compareFunction;
        copy->missingCompareFunction = missingCompareFunction;
        copy->initDepth(width(), height(), depthType(), imageSource->omittedWidth, imageSource->omittedHeight);
        copy->depth() = depth();
        copy->copyOptions(*this);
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

void Texture::setFramebufferFormat(bool isType, double value) {
    TN_TRACE_OPERATION();
    (isType ? framebufferTexture->type : framebufferTexture->format) = value;
    // Only an exact enum can be used by internal consumers. Assigning metadata
    // does not schedule an upload or change either version.
    (isType ? type : format) = value >= 0 && value <= UINT16_MAX && value == std::floor(value)
        ? uint16_t(value) : 0;
}

void Texture::initFramebuffer(uint32_t w, uint32_t h, bool omitWidth, bool omitHeight) {
    TN_TRACE_OPERATION();
    framebufferTexture = std::make_shared<Framebuffer>();
    imageSource->framebufferImage = true;
    imageSource->storageDimensions = 2;
    imageSource->omittedWidth = omitWidth;
    imageSource->omittedHeight = omitHeight;
    width() = w;
    height() = h;
    minFilter = magFilter = uint16_t(TextureFilter::Nearest);
    generateMipmaps = false;
    needsUpdate();
}

void Texture::initDepth(uint32_t w, uint32_t h, double publicType, bool omitWidth, bool omitHeight) {
    TN_TRACE_OPERATION();
    depthTexture = true;
    imageSource->storageDimensions = 3;
    imageSource->omittedWidth = omitWidth;
    imageSource->omittedHeight = omitHeight;
    width() = w;
    height() = h;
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
    width() = w;
    height() = h;
    depth() = d;
    minFilter = magFilter = uint16_t(TextureFilter::Linear);
    mipmapsAutoUpdate = !volume;
}

void Texture::setSize(uint32_t w, uint32_t h, uint32_t d) {
    TN_TRACE_OPERATION();
    if (width() == w && height() == h && depth() == d) return;
    width() = w;
    height() = h;
    depth() = d;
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

// Copy into the fresh private pass of a layered clone. Keep its GPU identity,
// texture sources and event listeners independent of the original.
void RenderTarget::attachLayerTextures(const RenderTarget* source) {
    const auto owner = weak_from_this();
    layerTexture->layerOwner = owner;
    layerTexture->publicTarget = owner;
    layerTexture->isRenderTargetTexture = true;
    // Constructing an empty layer registers its image without a public upload.
    // Cloning also starts a fresh Source, with only the texture itself marked dirty.
    layerTexture->imageSource->version = 0;
    if (!source) layerTexture->setVersion(0);
    for (size_t i = 0; i < more.size(); ++i) {
        auto& attachment = *more[i];
        // CubeRenderTarget replaces only texture[0]. RenderTarget3D replaces every attachment.
        if (layerTexture->volume) {
            const auto& model = source ? *source->more[i]->layerTexture : *layerTexture;
            auto output = std::make_shared<DataTexture>();
            output->volume = true;
            output->copyOptions(model);
            output->width() = model.width();
            output->height() = model.height();
            output->depth() = attachment.imageDepth = model.depth();
            attachment.layerTexture = std::move(output);
        }
        auto& texture = attachment.layerTexture ? *attachment.layerTexture : *attachment.texture;
        texture.layerOwner = owner;
        texture.publicTarget = owner;
        texture.isRenderTargetTexture = true;
        if (source) {
            const auto& original = *source->more[i];
            ++(original.layerTexture ? original.layerTexture : original.texture)->imageSource->version;
            texture.setVersion(1);
        }
    }
}

void RenderTarget::copyLayer(const RenderTarget& src) {
    TN_TRACE_OPERATION();
    if (this == &src || !layerTexture || !src.layerTexture || layerTexture == src.layerTexture ||
        layerTexture->cube != src.layerTexture->cube || layerTexture->imageSource == src.layerTexture->imageSource ||
        gpu || !layerTexture->data().empty() || !src.layerTexture->data().empty())
        throw std::invalid_argument("expected independent empty layered render targets");
    layerSettings = src.layerSettings;
    layers = src.layers;
    imageDepth = src.imageDepth;
    setSize(src.width, src.height);
    texture->copyOptions(*src.texture);
    texture->renderTarget = shared_from_this();
    texture->depth() = layers;
    texture->array = src.texture->array;
    layerTexture->copyOptions(*src.layerTexture);
    layerTexture->width() = src.layerTexture->width();
    layerTexture->height() = src.layerTexture->height();
    layerTexture->depth() = src.layerTexture->depth();
    // Texture.clone marks its source dirty before r188 RenderTarget.copy detaches it.
    ++src.layerTexture->imageSource->version;
    layerTexture->setVersion(1);
    more.clear();
    for (const auto& extra : src.more) {
        auto attachment = make(width, height, extra->texture->type);
        attachment->layers = extra->layers;
        attachment->texture->copyOptions(*extra->texture);
        attachment->texture->renderTarget = attachment;
        attachment->texture->array = extra->texture->array;
        attachment->texture->depth() = extra->texture->depth();
        more.push_back(std::move(attachment));
    }
    attachLayerTextures(&src);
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
    if (output.width() == w && output.height() == h && imageDepth == d) return false;
    // The private 2D pass keeps its minimum allocation. Only the public image may be empty.
    setSize(w, h);
    gpu.reset();
    output.width() = w;
    output.height() = h;
    imageDepth = d;
    if (!output.cube) output.depth() = d;
    for (const auto& attachment : more)
        if (attachment->layerTexture) attachment->setSize(w, h, d);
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

void Texture::addLayerUpdate(double index) {
    TN_TRACE_OPERATION();
    // JS Set preserves insertion order, coalesces NaNs and stores positive zero.
    for (double value : pending_.layers)
        if (value == index || (std::isnan(value) && std::isnan(index))) return;
    pending_.layers.push_back(index == 0 ? 0 : index);
}

void Texture::clearLayerUpdates() {
    TN_TRACE_OPERATION();
    pending_.layers.clear();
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
