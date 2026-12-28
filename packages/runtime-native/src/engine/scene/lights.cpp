#include "engine/scene/lights.h"
#include "engine/scene/render_target.h"

#include "engine/foundation/operation_trace.h"

#include <numbers>

namespace tn::engine {

void LightShadow::dispose(bool (*listenerFailed)()) {
    TN_TRACE_OPERATION();
    const auto slots = targets;
    if (!slots) return;
    if (const auto current = slots->map) current->dispose();
    if (listenerFailed && listenerFailed()) return;
    if (const auto pass = slots->mapPass) pass->dispose();
}

void DirectionalLight::dispose(bool (*listenerFailed)()) {
    TN_TRACE_OPERATION();
    const auto owner = weak_from_this().lock();
    Object3D::dispose();
    if (!listenerFailed || !listenerFailed()) shadow.dispose(listenerFailed);
}

void PointLight::dispose(bool (*listenerFailed)()) {
    TN_TRACE_OPERATION();
    const auto owner = weak_from_this().lock();
    Object3D::dispose();
    if (!listenerFailed || !listenerFailed()) shadow.dispose(listenerFailed);
}

void SpotLight::dispose(bool (*listenerFailed)()) {
    TN_TRACE_OPERATION();
    const auto owner = weak_from_this().lock();
    Object3D::dispose();
    if (!listenerFailed || !listenerFailed()) shadow->dispose(listenerFailed);
}

double RectAreaLight::power() const {
    TN_TRACE_OPERATION();
    return intensity * width * height * std::numbers::pi;
}

void RectAreaLight::setPower(double lumens) {
    TN_TRACE_OPERATION();
    intensity = lumens / (width * height * std::numbers::pi);
}

DirectionalLight::DirectionalLight(Color c, double i)
    : Light(c, i), target(std::make_shared<Object3D>()) {
    position.copy(Object3D::defaultUp);  // three: this.position.copy( Object3D.DEFAULT_UP )
    updateMatrix();
}

SpotLight::SpotLight(Color c, double i, double d, double a, double p, double decayValue)
    : Light(c, i), distance(d), angle(a), penumbra(p), decay(decayValue),
      target(std::make_shared<Object3D>()) {
    position.copy(Object3D::defaultUp); // three: this.position.copy( Object3D.DEFAULT_UP )
    updateMatrix();
}

HemisphereLight::HemisphereLight(Color sky, Color ground, double i) : Light(sky, i), groundColor(ground) {
    position.copy(Object3D::defaultUp);
    updateMatrix();
}

}  // namespace tn::engine
