#pragma once

// The engine's one binding model (PRD-500 / PRD-531): each native class registers a constructor,
// methods, getters and setters once, and every caller drives the same registry — the differential
// fixture driver by string ids, the C ABI (and the VMs above it: V8, browser JS over Wasm) by
// handles. A caller implements Store; a binding never knows which caller it serves.

#ifdef TN_TEST_BINDING_SITES
#include <source_location>
#include <tuple>
#endif
#include <cstdint>
#include <cstring>
#include <functional>
#include <limits>
#include <map>
#include <set>
#include <memory>
#include <new>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

#include "engine/scene/object3d.h"
#include "engine/shader/graph/graph.h"

namespace tn::binding {

#ifdef TN_TEST_BINDING_SITES
// Isolated differential builds only. Record the binding that actually ran, not the ABI lookup.
inline thread_local void (*bindingSite)(std::source_location, const void*, bool) = nullptr;
#endif

struct Value {
    enum class Kind : uint8_t { Null, Number, String, Bool, Ref, Numbers, Refs, Array, Record, Undefined, ShaderNode };
    // A named constructor keeps pair's default-constructibility trait from recursively
    // instantiating an aggregate Value before the pair is complete (Clang + libstdc++ 16).
    Value() = default;
    Value(Kind kind, double number = 0, std::string text = {}, bool flag = false,
          std::vector<double> numbers = {})
        : kind(kind), number(number), text(std::move(text)), flag(flag), numbers(std::move(numbers)) {}

    Kind kind = Kind::Null;
    double number = 0;
    // String payload; the caller's object id for Ref; comma-separated ids for Refs (an array of
    // objects, as `new Skeleton(bones)` takes); for Numbers, the typed array they came as, if any.
    std::string text;
    bool flag = false;
    std::vector<double> numbers;  // a numeric array (`elements`, `toArray()`)
    // A typed array's own bytes, in place of `numbers`, for a constructor, setter or method that
    // keeps them (ClassBinding::ctorTakesBytes/settersTakeBytes/methodsTakeBytes); `text` names the
    // array. Valid for the call only.
    std::string_view bytes;

    engine::shader::graph::Node node;
    static Value shaderNode(engine::shader::graph::Node node) { Value v; v.kind = node ? Kind::ShaderNode : Kind::Null; v.node = std::move(node); return v; }

    std::vector<Value> items;
    std::vector<std::pair<std::string, Value>> fields;
    /**
     * This value's 1-based place in the call's argument list, set where the arguments cross (the ABI
     * numbers a constructor's and a method's), 0 when it is not an argument: a refusal names it, so
     * `new DataTexture(…, undefined)` says which argument to fix (PRD-894).
     */
    uint32_t position = 0;
    static Value array(std::vector<Value> items) { Value v; v.kind = Kind::Array; v.items = std::move(items); return v; }
    static Value record(std::vector<std::pair<std::string, Value>> fields) { Value v; v.kind = Kind::Record; v.fields = std::move(fields); return v; }

    static Value undefined() { Value v; v.kind = Kind::Undefined; return v; }
    static Value of(double n) { return Value{Kind::Number, n}; }
    static Value of(bool b) { return Value{Kind::Bool, 0, {}, b}; }
    static Value list(std::vector<double> values) { return Value{Kind::Numbers, 0, {}, false, std::move(values)}; }
};

struct ClassBinding;
class Store;

/** A typed array's element size, by its name (`Float32Array`); 0 for a name that is not one. */
size_t typedArrayElementBytes(std::string_view type);
/** The numbers a typed array's bytes hold, by its name; the name must have an element size. */
std::vector<double> typedArrayNumbers(std::string_view type, std::string_view bytes);

/** A language listener for one event type: called with the event as one Record value. */
using EventCallback = std::shared_ptr<const std::function<bool(const Value& event, std::string& error)>>;

/** A native object as a caller holds it: its class name and shared ownership of the value. */
struct Object {
    std::string cls;
    std::shared_ptr<void> ptr;
    /** The registry entry for `cls`, found once by the ABI on the first call and kept (the registry is immutable). */
    mutable const ClassBinding* binding = nullptr;
    /**
     * The context's own-copies record for `ptr`'s control block (a node of a std::map, so stable while the
     * record exists, which lasts as long as this Object does: the Object's own copy is counted in it).
     * Found once by engineReferences and kept, so a safe point does not search a tree per wrapper.
     */
    mutable const void* ownEntry = nullptr;
    /** Whether a call on this class can make the engine keep or drop another object (-1 unknown, found once). */
    mutable int8_t holdsObjects = -1;
    /** What this object can keep alive or be kept by, for soleHolder (abi.cpp HolderKind; -1 unknown, found once). */
    mutable int8_t holderKind = -1;
};

/** Only registered classes backed by engine::Material may unwrap as that base type. */
inline bool isMaterialClass(std::string_view cls) {
    return cls == "SpriteMaterial" || cls == "SpriteNodeMaterial" || cls == "PointsMaterial" || cls == "PointsNodeMaterial" ||
           cls == "LineBasicMaterial" || cls == "Material" ||
           cls == "MeshBasicMaterial" || cls == "MeshLambertMaterial" ||
           cls == "MeshPhongMaterial" || cls == "MeshStandardMaterial" || cls == "MeshPhysicalMaterial" ||
           cls == "NodeMaterial" || cls == "MeshBasicNodeMaterial" || cls == "MeshStandardNodeMaterial" ||
           cls == "MeshLambertNodeMaterial" || cls == "MeshPhongNodeMaterial" || cls == "MeshPhysicalNodeMaterial";
}

/** The engine's scene-graph classes: an Object3D argument (add, a render root) may be any of them. */
inline bool isObject3DClass(std::string_view cls) {
    static constexpr std::string_view kClasses[] = {
        "Object3D",   "Group",       "Mesh",          "Scene",      "Camera",       "PerspectiveCamera",
        "OrthographicCamera", "AmbientLight", "LightProbe", "RectAreaLight", "DirectionalLight", "HemisphereLight", "InstancedMesh",
        "PointLight", "Sprite",      "SpotLight",     "IESSpotLight", "ProjectorLight", "Bone",       "SkinnedMesh",  "LOD",
        "Line",       "LineSegments", "LineLoop",    "BatchedMesh",   "Points", "BundleGroup", "ClippingGroup"};
    for (const std::string_view known : kClasses)
        if (cls == known) return true;
    return false;
}

/** The engine texture classes a texture argument (a map, a background, a TSL texture) may be. */
inline bool isTextureClass(std::string_view cls) {
    return cls == "StorageTexture" || cls == "DepthTexture" || cls == "Texture" || cls == "DataTexture" || cls == "CanvasTexture" ||
           cls == "CompressedTexture";
}

/** A texture a renderer creates on the GPU and copies into: a material map class, or an array, volume or cube. */
inline bool isGpuTextureClass(std::string_view cls) {
    return isTextureClass(cls) || cls == "DataArrayTexture" || cls == "Data3DTexture" || cls == "CubeTexture";
}

inline bool acceptsClass(std::string_view actual, std::string_view expected) {
    return actual == expected || (expected == "Material" && isMaterialClass(actual));
}

/**
 * Thrown inside a binding when a call asks for something the native class does not support. It is
 * caught at the caller's boundary and becomes `unsupported` (driver) or TN_ERROR_UNSUPPORTED (ABI);
 * it never crosses the C ABI.
 */
struct Unsupported {
    std::string reason;
};

class Store;
using Args = std::vector<Value>;
/**
 * What the registry stores for a binding: a std::function without its typeinfo and its five virtuals. The registry
 * holds about a thousand lambdas, and each std::function<..> instance cost a type name, a vtable and the clone,
 * destroy and target thunks in the web Wasm (4 MiB budget). A small trivially copyable callable (a captureless
 * lambda, a field pointer and an index) lives in the object and costs its call thunk alone; any other callable is
 * heap-held with one clone and one destroy function.
 */
template <typename Sig>
class Fn;
template <typename R, typename... A>
class Fn<R(A...)> {
public:
    Fn() = default;
    Fn(std::nullptr_t) {}
    template <typename F, typename = std::enable_if_t<!std::is_same_v<std::decay_t<F>, Fn> && std::is_invocable_r_v<R, std::decay_t<F>&, A...>>>
#ifdef TN_TEST_BINDING_SITES
    Fn(F original, std::source_location at = std::source_location::current()) {
        auto f = [fn = std::move(original), at](A... args) mutable -> R {
            if (bindingSite) {
                const void* self = nullptr;
                constexpr bool setter = std::is_same_v<std::tuple<A...>, std::tuple<void*, const Value&, Store&>>;
                if constexpr (setter || std::is_same_v<std::tuple<A...>, std::tuple<void*>> ||
                              std::is_same_v<std::tuple<A...>, std::tuple<void*, const Args&, Store&>>)
                    self = std::get<0>(std::forward_as_tuple(args...));
                bindingSite(at, self, setter);
            }
            return fn(std::forward<A>(args)...);
        };
#else
    Fn(F f) {
#endif
        using D = std::decay_t<decltype(f)>;
        if constexpr (sizeof(D) <= kInline && alignof(D) <= alignof(void*) && std::is_trivially_copyable_v<D>) {
            ::new (static_cast<void*>(buf_)) D(std::move(f));
            call_ = [](void* self, A&&... a) -> R { return (*static_cast<D*>(self))(std::forward<A>(a)...); };
        } else {
            ::new (static_cast<void*>(buf_)) D*(new D(std::move(f)));
            ops_ = &opsFor<D>;
            call_ = [](void* self, A&&... a) -> R { return (**static_cast<D**>(self))(std::forward<A>(a)...); };
        }
    }
    Fn(const Fn& other) : call_(other.call_), ops_(other.ops_) { copyFrom(other); }
    Fn(Fn&& other) noexcept : call_(other.call_), ops_(other.ops_) {
        std::memcpy(buf_, other.buf_, kInline);
        other.call_ = nullptr;
        other.ops_ = nullptr;
    }
    Fn& operator=(Fn other) noexcept {
        unsigned char scratch[kInline];
        std::memcpy(scratch, buf_, kInline);
        std::memcpy(buf_, other.buf_, kInline);
        std::memcpy(other.buf_, scratch, kInline);
        std::swap(call_, other.call_);
        std::swap(ops_, other.ops_);
        return *this;
    }
    ~Fn() { if (ops_) ops_->destroy(*reinterpret_cast<void**>(buf_)); }

    R operator()(A... a) const { return call_(const_cast<unsigned char*>(buf_), std::forward<A>(a)...); }
    explicit operator bool() const { return call_ != nullptr; }

private:
    static constexpr std::size_t kInline = 2 * sizeof(void*);
    struct Ops {
        void* (*clone)(const void*);
        void (*destroy)(void*);
    };
    template <typename D>
    static constexpr Ops opsFor{[](const void* p) -> void* { return new D(*static_cast<const D*>(p)); },
                                [](void* p) { delete static_cast<D*>(p); }};

    void copyFrom(const Fn& other) {
        if (ops_) ::new (static_cast<void*>(buf_)) void*(ops_->clone(*reinterpret_cast<void* const*>(other.buf_)));
        else std::memcpy(buf_, other.buf_, kInline);
    }

    R (*call_)(void*, A&&...) = nullptr;
    const Ops* ops_ = nullptr;
    alignas(void*) unsigned char buf_[kInline] = {};
};

using Ctor = Fn<std::shared_ptr<void>(const Args&, Store&)>;
/** Returns a value, or chain() to return the object it was called on. */
using Method = Fn<Value(void* self, const Args&, Store&)>;
using Getter = Fn<Value(void* self)>;

/**
 * A property write. Most setters need only the value; a member object's whole-value write
 * (`material.color = ref`, `scene.background = ref`) must resolve a Ref through the caller's Store,
 * so every call passes the caller's Store. A two-argument callable still fits: it ignores the Store.
 */
class Setter {
public:
    Setter() = default;
    template <typename F,
              typename = std::enable_if_t<std::is_invocable_v<F&, void*, const Value&> ||
                                          std::is_invocable_v<F&, void*, const Value&, Store&>>>
#ifdef TN_TEST_BINDING_SITES
    Setter(F fn, std::source_location at = std::source_location::current()) : fn_(wrap(std::move(fn)), at) {}
#else
    Setter(F fn) : fn_(wrap(std::move(fn))) {}
#endif

    void operator()(void* self, const Value& value, Store& store) const { fn_(self, value, store); }
    explicit operator bool() const { return static_cast<bool>(fn_); }

private:
    /** A three-argument callable is kept as-is; a two-argument one ignores the store it is handed. */
    template <typename F>
    static auto wrap(F fn) {
        if constexpr (std::is_invocable_v<F&, void*, const Value&, Store&>) {
            return fn;
        } else {
            return [fn = std::move(fn)](void* self, const Value& value, Store&) { fn(self, value); };
        }
    }

    Fn<void(void*, const Value&, Store&)> fn_;
};

struct ClassBinding {
    Ctor ctor;
    // The constructor reads a typed array argument as Value::bytes, so it is not widened to doubles.
    bool ctorTakesBytes = false;
    // The setters that read a typed array value as Value::bytes in the same way.
    std::set<std::string, std::less<>> settersTakeBytes;
    // The methods that read a typed array argument as Value::bytes instead of widening it to doubles.
    std::set<std::string, std::less<>> methodsTakeBytes;
    // std::less<>: a name from the caller is compared as it is, no string is built to look it up.
    std::map<std::string, Method, std::less<>> methods;
    std::map<std::string, Getter, std::less<>> getters;  // keyed by full path: "x", "position.x", "matrixWorld.elements"
    std::map<std::string, Setter, std::less<>> setters;
    // Member objects (`position`, `matrixWorld`): read as properties, answered with the one alias Ref
    // of that member (memberAlias), so they need the Store a plain getter does not get.
    std::map<std::string, Method, std::less<>> members;
    // The members that name a field of the object itself (`position`, `material.color`): the same
    // object for the owner's whole life, so a caller may keep the Ref it got the first time. A member
    // that can be reassigned (`mesh.material`, `geometry.attributes.position`) is never listed.
    std::set<std::string> fixedMembers;
    // Doubles the object holds in place (`x`, `r`, `radius`, `elements`): byte offset from `__address`
    // and count; a count of 0 is one bool byte (`visible`). A back end that shares the engine's memory
    // (Wasm) reads them there instead of calling the getter of the same name; writes still go
    // through the setter, which the engine reacts to.
    // A class with fields also answers the engine-internal getter `__address`, as a number: self, or
    // where its fields start when they sit after pointers. The registry is dumped by a 64-bit build
    // and read by the 32-bit Wasm one, so an offset must not depend on pointer size.
    std::map<std::string, std::pair<uint32_t, uint32_t>> fields;
    // Callbacks a language sets on the object (`onBeforeRender`): set through tn_set_callback, never
    // a Value, because the engine calls back into the language that set them.
    std::map<std::string, Fn<void(void* self, tn::engine::RenderCallback)>> callbacks;
    // Event types a language listens for (`mixer.addEventListener("finished", fn)`), set through
    // tn_set_callback by type name; a null callback stops listening. The event arrives as a Record.
    std::map<std::string, Fn<void(void* self, EventCallback, Store&)>> events;
};

/** A language listener's failure inside an engine call (Object3D's graph events): the ABI call that
 *  set it off reports it once it returns, whichever method moved the graph (add, LOD.addLevel, ...). */
std::string& pendingListenerError();

/** Registers a member that names a field of the object itself (see ClassBinding::fixedMembers). */
inline void fixedMember(ClassBinding& b, const std::string& name, Method member) {
    b.members[name] = std::move(member);
    b.fixedMembers.insert(name);
}

using Registry = std::map<std::string, ClassBinding>;

/** What a binding needs from its caller: resolve an argument to an object, and adopt a new one. */
class Store {
public:
    virtual ~Store() = default;
    /** The object a Ref argument names, or null. */
    virtual Object* find(const Value& arg) = 0;
    /** Hands a new native object back to the caller as a Ref value. */
    virtual Value adopt(std::string cls, std::shared_ptr<void> ptr) = 0;
    /**
     * Hands back a member object (`object.position`) as the Ref value naming *that* member: the same
     * Ref on every call, because the member is not copied and does not move. `owner` is the pointer
     * the binding was called on, which the caller holds the shared ownership of; the returned Ref
     * keeps that owner alive, so an alias carries no lifetime of its own.
     */
    virtual Value adoptAlias(std::string cls, void* member, void* owner) = 0;
    /**
     * Hands back an object the engine shares ownership of (`geometry.attributes.position`,
     * `mesh.material`, `scene.background`) as its one Ref: the same Ref while it lives, and the Ref
     * holds the object itself, so it stays valid after the engine lets go of it (a deleted attribute,
     * a replaced background), as a JS reference to a three object does. A null object is null.
     */
    virtual Value share(std::string cls, std::shared_ptr<void> object) = 0;
    /** The numeric array a Ref names when it holds one (a boxed toArray() result); empty otherwise. */
    virtual std::vector<double> numbers(const Value& arg) = 0;

    /** Resolves a Ref argument to shared ownership of its object, refusing a class mismatch. */
    template <typename T>
    std::shared_ptr<T> shared(const Value& arg, const char* cls) {
        Object* object = find(arg);
        if (!object || !acceptsClass(object->cls, cls)) throw Unsupported{std::string("argument is not a ") + cls};
        return std::static_pointer_cast<T>(object->ptr);
    }

    /** Resolves a Ref argument, refusing a class mismatch. */
    template <typename T>
    T& ref(const Value& arg, const char* cls) {
        Object* object = find(arg);
        if (!object || !acceptsClass(object->cls, cls)) throw Unsupported{std::string("argument is not a ") + cls};
        return *static_cast<T*>(object->ptr.get());
    }

    /**
     * A read-only argument (`v.copy(source)`, `v.add(other)`): an engine `cls`, or, for a vector, any
     * plain object with its fields, as three's methods read `source.x`, `source.y`... A missing field
     * reads NaN: three stores the `undefined` and its arithmetic then reads NaN. A plain object is
     * read into `scratch`.
     * Never for an output argument (`getWorldPosition(target)`), which three writes into.
     */
    template <typename T>
    const T& in(const Value& arg, const char* cls, T& scratch) {
        constexpr bool vector = std::is_same_v<T, engine::Vector2> || std::is_same_v<T, engine::Vector3> ||
                                std::is_same_v<T, engine::Vector4>;
        if constexpr (vector) {
            if (arg.kind == Value::Kind::Record) {
                const auto field = [&](const char* name) {
                    for (const auto& [key, value] : arg.fields) {
                        if (key != name) continue;
                        if (value.kind != Value::Kind::Number)
                            throw Unsupported{std::string("argument is not a ") + cls + ": " + name + " is not a number"};
                        return value.number;
                    }
                    return std::numeric_limits<double>::quiet_NaN();
                };
                scratch.x = field("x");
                scratch.y = field("y");
                if constexpr (!std::is_same_v<T, engine::Vector2>) scratch.z = field("z");
                if constexpr (std::is_same_v<T, engine::Vector4>) scratch.w = field("w");
                return scratch;
            }
        }
        return ref<T>(arg, cls);
    }
};

/**
 * A numeric array argument as doubles: a Numbers value, or a mixed Array (Euler.toArray()'s
 * [x, y, z, order]) whose non-number items read as NaN, as `+"XYZ"` does. Anything else is empty.
 */
inline std::vector<double> numbersOf(const Value& v) {
    if (v.kind == Value::Kind::Numbers) return v.numbers;
    std::vector<double> out;
    if (v.kind == Value::Kind::Array)
        for (const auto& item : v.items)
            out.push_back(item.kind == Value::Kind::Number ? item.number : std::numeric_limits<double>::quiet_NaN());
    return out;
}

/** Each Ref in a Refs argument, in order. */
inline std::vector<Value> refsOf(const Value& v) {
    std::vector<Value> out;
    if (v.kind == Value::Kind::Array) {
        for (const auto& item : v.items) {
            if (item.kind != Value::Kind::Ref) throw Unsupported{"object array contains a non-object"};
            out.push_back(item);
        }
        return out;
    }
    if (v.kind == Value::Kind::Numbers && v.numbers.empty()) return out;
    if (v.kind != Value::Kind::Refs) throw Unsupported{"argument is not an object array"};
    std::size_t start = 0;
    while (start < v.text.size()) {
        std::size_t end = v.text.find(',', start);
        if (end == std::string::npos) end = v.text.size();
        out.push_back(Value{Value::Kind::Ref, 0, v.text.substr(start, end - start)});
        start = end + 1;
    }
    return out;
}

/** The value a chaining method returns: the object it was called on. */
inline Value chain() { return Value{Value::Kind::Ref, 0, "\x01self"}; }

/** The Ref for a member object of the object a binding was called on; registered in `members`. */
template <typename T>
Value memberAlias(Store& store, void* self, T& member, const char* cls) {
    return store.adoptAlias(cls, &member, self);
}

/** A value's kind named as the JS caller sees it, for a refusal that says what arrived. */
inline const char* kindName(Value::Kind kind) {
    switch (kind) {
        case Value::Kind::Null: return "null";
        case Value::Kind::Number: return "a number";
        case Value::Kind::String: return "a string";
        case Value::Kind::Bool: return "a boolean";
        case Value::Kind::Ref: return "an object";
        case Value::Kind::Numbers: return "a numeric array";
        case Value::Kind::Refs: return "an object array";
        case Value::Kind::Array: return "an array";
        case Value::Kind::Record: return "an object";
        case Value::Kind::Undefined: return "undefined";
        case Value::Kind::ShaderNode: return "a shader node";
    }
    return "an unknown value";
}

/**
 * A number argument, or the refusal that names it: `name` is its three.js parameter name where the
 * binding writes one, and the position comes from the call's argument list, so a game reads
 * `argument 3 (height) expected a number, got a string` instead of `expected a number` (PRD-894).
 * The ABI sends `null` and `undefined` as one kind, so both read as "null" here.
 */
inline double number(const Value& v, const char* name = nullptr) {
    if (v.kind == Value::Kind::Number) return v.number;
    std::string what = "expected a number";
    if (v.position != 0) {
        what = "argument " + std::to_string(v.position);
        if (name != nullptr) what += std::string(" (") + name + ")";
        what += " expected a number";
    }
    throw Unsupported{what + ", got " + kindName(v.kind)};
}

}  // namespace tn::binding
