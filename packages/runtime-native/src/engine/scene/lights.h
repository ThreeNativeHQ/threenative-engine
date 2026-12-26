#pragma once

// three@0.185.1's lights the native renderer draws (PRD-514): Light, AmbientLight, DirectionalLight,
// HemisphereLight, PointLight and SpotLight, and their shadows. RectAreaLight and LightProbe have CPU state only.
// Skipped: projected and IES map shading, VSM and basic shadow types, toJSON.

#include <memory>
#include <optional>
#include <string>

#include "engine/foundation/math/Color.h"
#include "engine/foundation/math/Primitives.h"
#include "engine/foundation/math/Vector.h"
#include "engine/scene/camera.h"
#include "engine/scene/object3d.h"
#include "engine/renderer/shadows/virtual/atlas.h"

namespace tn::engine {

class Texture;
class RenderTarget;

class Light : public Object3D {
public:
    explicit Light(Color color = Color(1, 1, 1), double intensity = 1) : color(color), intensity(intensity) {}
    [[nodiscard]] std::string_view type() const override { return "Light"; }
    [[nodiscard]] bool isLight() const override { return true; }
    Color color;
    double intensity;
};

/** three r188 RectAreaLight scene state. The renderer has no area-light shading path. */
class RectAreaLight : public Light {
public:
    explicit RectAreaLight(Color color = Color(1, 1, 1), double intensity = 1, double width = 10, double height = 10)
        : Light(color, intensity), width(width), height(height) {}
    [[nodiscard]] std::string_view type() const override { return "RectAreaLight"; }
    double width, height;
    [[nodiscard]] double power() const;
    void setPower(double lumens);
};

/** three r188 retains the caller's harmonics but no longer evaluates probes in the renderer. */
class LightProbe : public Light {
public:
    explicit LightProbe(std::shared_ptr<SphericalHarmonics3> harmonics = std::make_shared<SphericalHarmonics3>(),
                        double intensity = 1)
        : Light(Color(1, 1, 1), intensity), sh(std::move(harmonics)) {}
    [[nodiscard]] std::string_view type() const override { return "LightProbe"; }
    std::shared_ptr<SphericalHarmonics3> sh;
};

class AmbientLight : public Light {
public:
    using Light::Light;
    [[nodiscard]] std::string_view type() const override { return "AmbientLight"; }
};

/**
 * three's LightShadow with its defaults: the camera the shadow map is drawn from, the map's size in
 * texels, and the receiver-side bias, normal offset, filter radius and darkness.
 */
class LightShadow {
public:
    // A listener can release the shadow itself while changing the remaining disposal work.
    struct Targets { std::shared_ptr<RenderTarget> map, mapPass; };
    std::shared_ptr<Targets> targets;
    void dispose(bool (*listenerFailed)() = nullptr);
    explicit LightShadow(std::shared_ptr<Camera> camera) : camera(std::move(camera)) {}
    /** Shared like any Object3D: a scene, a LOD or a Raycaster that holds it keeps it alive past the light. */
    std::shared_ptr<Camera> camera;
    std::shared_ptr<const shadows::AtlasOptions> virtualShadow;
    // sourceAngleShadowFilter on a sun: {sourceAngleRad, blockerSamples, filterSamples, minPenumbraPixels,
    // samplesPerRay, rayLengthScale}.
    std::optional<std::array<double, 6>> sourceAngleFilter;
    // sourceRadiusShadowFilter on a lamp: {sourceRadius m, blockerSamples, filterSamples, penumbraScale}.
    std::optional<std::array<double, 4>> sourceRadiusFilter;
    double intensity = 1;
    double bias = 0;
    double normalBias = 0;
    double radius = 1;
    Vector2 mapSize{512, 512};
    double focus = 1;  // SpotLightShadow: the share of the cone the shadow camera's fov covers
    double aspect = 1; // SpotLightShadow: a factor on the map's aspect
    bool autoUpdate = true;
    bool needsUpdate = false;
    /** three's LightShadow.updateMatrices products, read by getFrustum() and matrix. */
    Frustum frustum;
    Matrix4 matrix;
};

/**
 * The source-angle filter reads the virtual atlas, so a shadow that has the filter and no
 * VirtualShadowNode is refused at render, whichever of the two was set first. Null when fine.
 */
template <class Shadow>
[[nodiscard]] inline const char* sourceAngleFilterRefusal(const Shadow& shadow) {
    return shadow.sourceAngleFilter && !shadow.virtualShadow
        ? "TN_VIRTUAL_SHADOW_UNSUPPORTED: sourceAngleShadowFilter requires VirtualShadowNode; "
          "set light.shadow.shadowNode = new VirtualShadowNode(light)"
        : nullptr;
}

class DirectionalLight : public Light {
public:
    void dispose(bool (*listenerFailed)() = nullptr);
    explicit DirectionalLight(Color color = Color(1, 1, 1), double intensity = 1);
    [[nodiscard]] std::string_view type() const override { return "DirectionalLight"; }
    /** The light points from its position towards target's world position; not in the scene by default. */
    std::shared_ptr<Object3D> target;
    /** DirectionalLightShadow: an OrthographicCamera(-5, 5, 5, -5, 0.5, 500). */
    LightShadow shadow{std::make_shared<OrthographicCamera>(-5, 5, 5, -5, 0.5, 500)};
};

/** three's PointLight: light from its world position; `distance` 0 is no cutoff; `decay` 2 is physical. */
class PointLight : public Light {
public:
    void dispose(bool (*listenerFailed)() = nullptr);
    explicit PointLight(Color color = Color(1, 1, 1), double intensity = 1, double distance = 0, double decay = 2)
        : Light(color, intensity), distance(distance), decay(decay) {}
    [[nodiscard]] std::string_view type() const override { return "PointLight"; }
    double distance;
    double decay;
    /** Unreal's Source Radius in metres (PRD-653): a rough diffuse surface blends back to Lambert as the lamp grows. */
    double sourceRadius = 0;
    /** PointLightShadow: a PerspectiveCamera(90, 1, 0.5, 500) turned to each cube face. */
    LightShadow shadow{std::make_shared<PerspectiveCamera>(90, 1, 0.5, 500)};
};

/** three's SpotLight: a point light limited to a cone towards `target` (off the scene by default). */
class SpotLight : public Light {
public:
    void dispose(bool (*listenerFailed)() = nullptr);
    explicit SpotLight(Color color = Color(1, 1, 1), double intensity = 1, double distance = 0,
                       double angle = 1.0471975511965976, double penumbra = 0, double decay = 2);
    [[nodiscard]] std::string_view type() const override { return "SpotLight"; }
    double distance;
    double angle;    // radians, the cone's half angle; three's default is PI / 3
    double penumbra; // 0..1, the fraction of the cone that fades
    double decay;
    /** Unreal's Source Radius in metres (PRD-653), as on PointLight. */
    double sourceRadius = 0;
    /** Shared like a DirectionalLight's, so a scene that holds it as a child can hand it to a walk. */
    std::shared_ptr<Object3D> target;
    // Keep the texture subclass when a scene outlives the original handle.
    struct MapSlot {
        std::shared_ptr<Texture> texture;
        std::string className;
        bool undefined = false;
    };
    MapSlot map;
    /** SpotLightShadow: a PerspectiveCamera(50, 1, 0.5, 500) fitted to the cone each frame. */
    std::shared_ptr<LightShadow> shadow =
        std::make_shared<LightShadow>(std::make_shared<PerspectiveCamera>(50, 1, 0.5, 500));
};

// r188 inherits type == "SpotLight". An untextured IES light uses the ordinary cone.
class IESSpotLight final : public SpotLight {
public:
    using SpotLight::SpotLight;
    MapSlot iesMap;
};

// r188 ProjectorLight inherits the SpotLight scene type. Rectangular projection is unsupported.
class ProjectorLight final : public SpotLight {
public:
    using SpotLight::SpotLight;
    struct Aspect {
        std::optional<double> value;
        bool undefined = false;  // copy from an ordinary spotlight reads an absent property
    };
    Aspect aspect;
};

// Wrapper identity can be more specific than the scene type used by the renderer.
inline std::string_view bindingType(const Object3D& object) {
    const auto type = object.type();
    if (type == "SpotLight" && dynamic_cast<const IESSpotLight*>(&object)) return "IESSpotLight";
    if (type == "SpotLight" && dynamic_cast<const ProjectorLight*>(&object)) return "ProjectorLight";
    return type;
}

class HemisphereLight : public Light {
public:
    HemisphereLight(Color skyColor = Color(1, 1, 1), Color groundColor = Color(1, 1, 1), double intensity = 1);
    [[nodiscard]] std::string_view type() const override { return "HemisphereLight"; }
    Color groundColor;
};

}  // namespace tn::engine
