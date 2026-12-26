#pragma once

#include "engine/abi/binding.h"

#include <memory>
#include <span>
#include <initializer_list>
#include <string>

namespace tn::engine {
class BufferAttribute;
struct UpdateRange;
class Color;
class EventDispatcher;
class Plane;
class Frustum;
class Sprite;
}

namespace tn::binding {

Value updateRangesJson(std::span<const engine::UpdateRange> ranges);

/** The math classes (PRD-501): Vector2/3/4, Matrix3/4, Quaternion, Euler, Color and primitives. */
void registerMathBindings(Registry& classes);
/** A Color ref, numeric hex or CSS style with Three.js working-space conversion. */
void setColorRepresentation(engine::Color& color, const Value& value, Store& store);

/** three r185 Frustum.intersectsObject: a mesh's (or instanced mesh's) world bounding sphere against the planes. */
bool frustumIntersectsObject(const engine::Frustum& frustum, engine::Object3D& object);
/** three r185 Frustum.intersectsSprite: the sprite's world bounding sphere against the planes. */
bool frustumIntersectsSprite(const engine::Frustum& frustum, engine::Sprite& sprite);

/** three's stateless `MathUtils` namespace (PRD-531): the functions the minimal template reaches. */
void registerMathUtilsBindings(Registry& classes);

/**
 * Where the math value classes keep their doubles, as JSON, for a language that views an object's
 * storage in place (PRD-573 step 4a): `{"Vector3":{"bytes":24,"fields":{"x":0,"y":8,"z":16}}, ...}`,
 * offsets in bytes from the object, plus Euler's `order` (an int at its byte offset) and the six
 * order names by enum value. Measured on live objects, so no consumer hard-codes a stride.
 */
std::string viewLayoutJson();
/** Euler's six orders by enum value, as three spells them. */
inline constexpr const char* kEulerOrderNames[6] = {"XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"};

/** The scene graph (PRD-508): Object3D, Scene, Group, Mesh and the cameras. */
Value clippingPlaneRefs(Store& store, const std::vector<std::shared_ptr<engine::Plane>>& planes);
std::vector<std::shared_ptr<engine::Plane>> clippingPlaneList(const Value& value, Store& store);
void registerSceneBindings(Registry& classes);
/** Existing native EventDispatcher callbacks, surfaced by both language adapters. */
void registerEventBindings(ClassBinding& binding, engine::EventDispatcher* (*dispatcher)(void*),
                           std::initializer_list<const char*> types);

/** Object3D's own getters, setters, members and methods, for a derived node to build on. */
void registerObject3DBindings(ClassBinding& b);

/** Resolves any scene node argument, refusing non-Object3D classes. */
engine::Object3D& objectArg(Store& store, const Value& arg);
/** The caller's BufferAttribute (any of its bound classes) itself, not a copy. */
std::shared_ptr<engine::BufferAttribute> sharedAttributeArg(Store& store, const Value& arg);

/** Geometry (PRD-508): BufferAttribute, BufferGeometry and the built-in generators. */
void registerGeometryBindings(Registry& classes);

/** Materials and lights (PRD-514): the five mesh materials and three lights the renderer draws. */
void registerMaterialBindings(Registry& classes);

/** Textures (PRD-531 textures slice): Texture and DataTexture, the material `map`'s sources. */
void registerTextureBindings(Registry& classes);

// A caller without a record marshaller can pass the same option fields as trailing key/value pairs.
inline Value constructorOptions(const Args& args, size_t first) {
    if (args.size() <= first) return Value::undefined();
    if (args.size() == first + 1) return args[first];
    if (args[first].kind != Value::Kind::String || (args.size() - first) % 2)
        throw Unsupported{"expected option name/value pairs"};
    std::vector<std::pair<std::string, Value>> fields;
    for (size_t i = first; i < args.size(); i += 2) {
        if (args[i].kind != Value::Kind::String) throw Unsupported{"expected option name"};
        if (args[i + 1].kind != Value::Kind::Undefined) fields.emplace_back(args[i].text, args[i + 1]);
    }
    return Value::record(std::move(fields));
}

/** Every engine class any caller can reach; each work package adds its own register function. */
inline void registerAll(Registry& classes) {
    registerMathBindings(classes);
    registerMathUtilsBindings(classes);
    registerSceneBindings(classes);
    registerGeometryBindings(classes);
    registerMaterialBindings(classes);
    registerTextureBindings(classes);
}

}  // namespace tn::binding
