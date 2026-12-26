#include "adapter.h"
#include "math_bridge.h"
#include "tsl.h"

#include <algorithm>
#include <deque>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>

#include "engine/abi/bindings.h"
#include "engine/abi/abi_internal.h"
#include "threenative/abi/tn_anim.h"
#include "engine/foundation/ThreeConstants.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/material.h"
#include "engine/scene/texture.h"
#include "engine/animation/skinning/skeleton.h"
#include "engine/animation/property_binding.h"
#include "engine/foundation/buffers.h"
#include "engine/scene/geometry.h"

namespace tn::adapters::v8adapter {

// Material::copy retains the lit node graph when the source has no node slots.
// A node source with an unassigned MRT instead clears the previous wrapper.
static bool retainsMrtOnCopy(tn_handle_t receiver, const tn_value_t& source) {
    const auto* dst = tn::abi::objectOf(receiver);
    if (!dst || (dst->cls != "LineBasicNodeMaterial" && dst->cls != "MeshLambertNodeMaterial" &&
                 dst->cls != "MeshPhongNodeMaterial")) return false;
    const auto* src = source.kind == TN_VALUE_HANDLE ? tn::abi::objectOf(source.handle) : nullptr;
    return src && !src->cls.ends_with("NodeMaterial");
}

// Only these native clone return paths create fresh scene nodes; never admit arbitrary ABI handles.
static void trackFreshClone(Adapter& adapter, const std::string& method, const tn_value_t& result) {
    if (!adapter.jsMath() || method != "clone" || result.kind != TN_VALUE_HANDLE) return;
    const auto* object = tn::abi::objectOf(result.handle);
    if (!object || !tn::binding::isObject3DClass(object->cls)) return;
    static_cast<engine::Object3D*>(object->ptr.get())->traverse(
        [](engine::Object3D& node, void*) { node.enableTrackedTransform(); }, nullptr);
}

// An engine wrapper's internal fields: 0 is its Wrapper record, 1.. cache the wrappers of its fixed
// members (`position`, `rotation`, ...) so a read is a slot load, not a property lookup. A
// PropertyBinding has two fields, so the count also tells the two kinds apart. The last field keeps other
// wrappers alive: the list of those that only this one's object holds, or an action's mixer.
constexpr int kWrapperFields = 9;
constexpr int kKeepsField = kWrapperFields - 1;

struct Adapter::Wrapper {
    Adapter* adapter;
    tn_handle_t handle;
    v8::Global<v8::Object> object;
    bool held = false;                // strong: another engine object references this one
    bool part = false;                // a member inside its owner's object: each wrapper keeps the other, so no root
    bool undecided = false;           // queued in Adapter::undecided_ for the next safe point
    Wrapper* holder = nullptr;        // the wrapper that keeps this one, which is no root then (Adapter::keepBy)
    size_t at = 0;                    // its place in Adapter::order_
    // What every safe point reads is above, on one cache line.
    size_t heldAt = 0;                // its place in holder->keeps and in the JS list of kKeepsField
    std::vector<Wrapper*> keeps;
    tn_handle_t candidate{};          // who last took this one's object, for tn::abi::soleHolder
    std::set<std::string> callbacks;  // JS callbacks set on the object, by name
};


// What the engine holds for one JS callback: which wrapper's function to call. Deleted by the
// engine's release, once, when it drops the callback.
struct Adapter::CallbackData {
    Adapter* adapter;
    uint64_t wrapper;
    std::string name;
};

namespace {

// The class registry is read once for names only; every call still goes through the C ABI.
const tn::binding::Registry& registry() {
    static const tn::binding::Registry classes = [] {
        tn::binding::Registry r;
        tn::binding::registerAll(r);
        return r;
    }();
    return classes;
}

v8::Local<v8::String> str(v8::Isolate* isolate, const std::string& s) {
    return v8::String::NewFromUtf8(isolate, s.c_str(), v8::NewStringType::kNormal, static_cast<int>(s.size()))
        .ToLocalChecked();
}

Adapter* adapterOf(const v8::FunctionCallbackInfo<v8::Value>& info) {
    return static_cast<Adapter*>(info.Data().As<v8::External>()->Value());
}

// The shape of nearly every hot call (`position.set(x, y, z)`, `rotation.x = v`, `matrix.copy(other)`):
// up to eight plain numbers or engine objects. They cross as a stack array, with none of the containers
// the general converter builds.
constexpr int kFastArguments = 8;
bool fastArguments(Adapter& a, const v8::FunctionCallbackInfo<v8::Value>& info, tn_value_t (&out)[kFastArguments],
                   float (&slice)[16]) {
    const int count = info.Length();
    if (count > kFastArguments) return false;
    for (int i = 0; i < count; ++i) {
        out[i] = tn_value_t{};
        if (info[i]->IsNumber()) {
            out[i].kind = TN_VALUE_NUMBER;
            out[i].number = info[i].As<v8::Number>()->Value();
        } else if (info[i]->IsBoolean()) {
            out[i].kind = TN_VALUE_BOOL;
            out[i].boolean = info[i]->IsTrue();
        } else if (count == 1 && info[i]->IsFloat32Array()) {
            // A vector or matrix slice. CopyContents respects byteOffset and keeps the snapshot local to this call.
            const auto view = info[i].As<v8::Float32Array>();
            const size_t bytes = view->ByteLength();
            if (!bytes || bytes > sizeof(slice) || view->CopyContents(slice, bytes) != bytes) return false;
            out[i].kind = TN_VALUE_BYTES;
            out[i].text = "Float32Array";
            out[i].bytes = slice;
            out[i].count = bytes / sizeof(float);
        } else if (a.unwrapForCall(info[i], out[i].handle)) {
            out[i].kind = TN_VALUE_HANDLE;
        } else {
            return false;
        }
    }
    return true;
}

void throwStatus(v8::Isolate* isolate, tn_diagnostic_t& diagnostic) {
    const std::string message = diagnostic.message ? diagnostic.message : "TN_ABI error";
    tn_diagnostic_release(&diagnostic);
    isolate->ThrowException(v8::Exception::TypeError(str(isolate, message)));
}

/**
 * three's Material.setValues: a Color member takes `set(value)`, every other member is assigned.
 * Upstream warns and skips a key the material does not have; here an unbound member reads
 * undefined, so the key is refused by name rather than dropped.
 */
void setValues(Adapter& a, v8::Isolate* isolate, const char* cls, v8::Local<v8::Object> material, v8::Local<v8::Object> values) {
    const auto ctx = isolate->GetCurrentContext();
    v8::Local<v8::Array> keys;
    if (!values->GetOwnPropertyNames(ctx).ToLocal(&keys)) return;
    for (uint32_t i = 0; i < keys->Length(); ++i) {
        v8::Local<v8::Value> name, value, current;
        if (!keys->Get(ctx, i).ToLocal(&name) || !values->Get(ctx, name).ToLocal(&value)) return;
        if (value->IsUndefined()) continue;
        if (!material->Get(ctx, name).ToLocal(&current)) return;
        if (current->IsUndefined()) {
            v8::String::Utf8Value key(isolate, name);
            isolate->ThrowException(v8::Exception::TypeError(str(isolate,
                std::string("TN_NATIVE_MATERIAL_PARAMETER: ") + cls + "." + *key + " is not a bound material property")));
            return;
        }
        // three: a Color member takes `set(value)`. With JS math the member is three's own Color (a view of the
        // material's), recognised as upstream does, by its `isColor` flag.
        tn_handle_t member{};
        bool color = false;
        if (a.unwrap(current, member)) color = member.type == tn_type_id("Color");
        else if (current->IsObject()) {
            v8::Local<v8::Value> flag;
            color = current.As<v8::Object>()->Get(ctx, str(isolate, "isColor")).ToLocal(&flag) && flag->IsTrue();
        }
        if (color) {
            v8::Local<v8::Value> set, ignored;
            if (!current.As<v8::Object>()->Get(ctx, str(isolate, "set")).ToLocal(&set) || !set->IsFunction() ||
                !set.As<v8::Function>()->Call(ctx, current, 1, &value).ToLocal(&ignored))
                return;
        } else if (material->Set(ctx, name, value).IsNothing()) {
            return;
        }
    }
}

// A typed array's values read from its bytes by element type: a Get() per element costs ~60 ns,
// 9 ms for one 192x192 RGBA texture re-sent each frame. False for a type this does not list.
bool typedNumbers(v8::Local<v8::TypedArray> array, std::vector<double>& out) {
    std::vector<uint8_t> bytes(array->ByteLength());
    if (array->CopyContents(bytes.data(), bytes.size()) != bytes.size()) return false;
    const auto read = [&]<typename T>() {
        for (std::size_t k = 0; k < out.size(); ++k) {
            T value;
            std::memcpy(&value, bytes.data() + k * sizeof(T), sizeof(T));
            out[k] = static_cast<double>(value);
        }
        return true;
    };
    if (array->IsFloat32Array()) return read.template operator()<float>();
    if (array->IsFloat64Array()) return read.template operator()<double>();
    if (array->IsUint8Array() || array->IsUint8ClampedArray()) return read.template operator()<uint8_t>();
    if (array->IsInt8Array()) return read.template operator()<int8_t>();
    if (array->IsUint16Array()) return read.template operator()<uint16_t>();
    if (array->IsInt16Array()) return read.template operator()<int16_t>();
    if (array->IsUint32Array()) return read.template operator()<uint32_t>();
    if (array->IsInt32Array()) return read.template operator()<int32_t>();
    return false;
}

// JS -> ABI values. Arrays become number arrays (fromArray), engine wrappers become handles.
bool toValues(Adapter& a, const v8::FunctionCallbackInfo<v8::Value>& info, std::vector<tn_value_t>& out,
              std::deque<std::string>& texts, std::vector<std::vector<double>>& arrays,
              std::deque<std::vector<tn_value_t>>& values, int limit = -1, MathBridge::Stand* stand = nullptr) {
    a.noteGenericArguments();
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
    arrays.reserve(info.Length());
    for (int i = 0; i < info.Length() && (limit < 0 || i < limit); ++i) {
        v8::Local<v8::Value> arg = info[i];
        tn_value_t v{};
        tn_handle_t h{};
        if (arg->IsNumber()) {
            v.kind = TN_VALUE_NUMBER;
            v.number = arg.As<v8::Number>()->Value();
        } else if (arg->IsBoolean()) {
            v.kind = TN_VALUE_BOOL;
            v.boolean = arg->IsTrue() ? 1 : 0;
        } else if (arg->IsString()) {
            v8::String::Utf8Value utf8(isolate, arg);
            texts.emplace_back(*utf8 ? *utf8 : "");
            v.kind = TN_VALUE_STRING;
            v.text = texts.back().c_str();
            v.count = texts.back().size();
        } else if (a.unwrap(arg, h)) {
            v.kind = TN_VALUE_HANDLE;
            v.handle = h;
            a.holdIfCallback(h);
        } else if (stand != nullptr && a.math() != nullptr && a.math()->standIn(arg, *stand, v)) {
            // three's own math value: a native stand-in for the call (copied back if the call changes it)
        } else if (arg->IsArray() || (arg->IsProxy() && !arg.As<v8::Proxy>()->IsRevoked() &&
                                      arg.As<v8::Proxy>()->GetTarget()->IsArray())) {
            // A live children list proxies an array. Its target alone does not hold the current order.
            auto array = arg.As<v8::Object>();
            uint32_t length;
            if (arg->IsProxy()) {
                v8::Local<v8::Value> size;
                if (!array->Get(ctx, str(isolate, "length")).ToLocal(&size) || !size->IsUint32()) return false;
                length = size.As<v8::Uint32>()->Value();
            } else {
                length = arg.As<v8::Array>()->Length();
            }
            // Object arrays (intersectObjects, Skeleton) use the same handle values as scalar args.
            values.emplace_back();
            auto& elements = values.back();
            if (!arg->IsProxy()) elements.reserve(length);
            for (uint32_t k = 0; k < length; ++k) {
                v8::Local<v8::Value> e;
                if (!array->Get(ctx, k).ToLocal(&e)) return false;
                elements.emplace_back();
                if (e->IsNumber()) { elements[k].kind = TN_VALUE_NUMBER; elements[k].number = e.As<v8::Number>()->Value(); }
                else if (a.unwrap(e, h)) { elements[k].kind = TN_VALUE_HANDLE; elements[k].handle = h; a.holdIfCallback(h); }
                else if (stand != nullptr && a.math() != nullptr && a.math()->standIn(e, *stand, elements[k])) {}
                else if (e->IsString()) {
                    // Euler.toArray()'s order slot, handed back to a fromArray.
                    v8::String::Utf8Value utf8(isolate, e);
                    texts.emplace_back(*utf8 ? *utf8 : "");
                    elements[k].kind = TN_VALUE_STRING;
                    elements[k].text = texts.back().c_str();
                    elements[k].count = texts.back().size();
                }
                else if (e->IsObject() && !e->IsFunction() && !e->IsArray() && !e->IsArrayBufferView() &&
                         e.As<v8::Object>()->InternalFieldCount() == 0) {
                    // A record of numbers, as the Wasm back end passes one: CubeRenderTarget's six `{ width, height,
                    // depth }` faces. A null or undefined field is left out.
                    v8::Local<v8::Object> object = e.As<v8::Object>();
                    v8::Local<v8::Array> keys;
                    if (!object->GetOwnPropertyNames(ctx).ToLocal(&keys)) return false;
                    values.emplace_back();
                    auto& pairs = values.back();
                    for (uint32_t i = 0; i < keys->Length(); ++i) {
                        v8::Local<v8::Value> key, field;
                        if (!keys->Get(ctx, i).ToLocal(&key) || !object->Get(ctx, key).ToLocal(&field)) return false;
                        if (field->IsNullOrUndefined()) continue;
                        if (!field->IsNumber()) return false;
                        v8::String::Utf8Value name(isolate, key);
                        texts.emplace_back(*name ? *name : "");
                        tn_value_t keyValue{}, number{};
                        keyValue.kind = TN_VALUE_STRING; keyValue.text = texts.back().c_str(); keyValue.count = texts.back().size();
                        number.kind = TN_VALUE_NUMBER; number.number = field.As<v8::Number>()->Value();
                        pairs.push_back(keyValue);
                        pairs.push_back(number);
                    }
                    elements[k].kind = TN_VALUE_RECORD; elements[k].values = pairs.data(); elements[k].count = pairs.size() / 2;
                }
                else return false;
            }
            if (std::all_of(elements.begin(), elements.end(), [](const auto& e) { return e.kind == TN_VALUE_NUMBER; })) {
                std::vector<double> numbers; for (const auto& e : elements) numbers.push_back(e.number);
                arrays.push_back(std::move(numbers)); v.kind = TN_VALUE_NUMBERS;
                v.numbers = arrays.back().data(); v.count = arrays.back().size();
            } else { v.kind = TN_VALUE_ARRAY; v.values = elements.data(); v.count = elements.size(); }
        } else if (arg->IsTypedArray()) {
            // The template builds attributes from real typed arrays (`new Float32Array(...)`), so a
            // typed array crosses as its binary64 values, exactly as a plain array of them would.
            v8::Local<v8::TypedArray> array = arg.As<v8::TypedArray>();
            std::vector<double> numbers(array->Length());
            if (!typedNumbers(array, numbers)) {
                for (uint32_t k = 0; k < array->Length(); ++k) {
                    v8::Local<v8::Value> e;
                    if (!array->Get(ctx, k).ToLocal(&e) || !e->IsNumber()) return false;
                    numbers[k] = e.As<v8::Number>()->Value();
                }
            }
            arrays.push_back(std::move(numbers));
            v.kind = TN_VALUE_NUMBERS;
            v.numbers = arrays.back().data();
            v.count = arrays.back().size();
            // The array's type crosses with it, so `new BufferAttribute(new Uint32Array(...))` keeps
            // three's storage (a binding that has no use for it ignores it).
            v.text = array->IsFloat32Array() ? "Float32Array" : array->IsUint16Array() ? "Uint16Array"
                : array->IsUint32Array() ? "Uint32Array" : array->IsUint8ClampedArray() ? "Uint8ClampedArray"
                : array->IsUint8Array() ? "Uint8Array"
                : array->IsInt8Array() ? "Int8Array" : array->IsInt16Array() ? "Int16Array"
                : array->IsInt32Array() ? "Int32Array" : array->IsFloat64Array() ? "Float64Array" : nullptr;
        } else if (arg->IsObject() && !arg->IsFunction() && arg.As<v8::Object>()->InternalFieldCount() == 0) {
            // A plain options object (`{ depth, bevelEnabled }`): own enumerable keys whose values are
            // numbers, booleans, strings, native objects, or arrays of numbers or of native objects. An undefined value is left out, as three
            // reads `options.x !== undefined`; anything else is refused.
            v8::Local<v8::Object> object = arg.As<v8::Object>();
            v8::Local<v8::Array> keys;
            if (!object->GetOwnPropertyNames(ctx).ToLocal(&keys)) return false;
            values.emplace_back();
            auto& pairs = values.back();
            pairs.reserve(keys->Length() * 2);
            for (uint32_t k = 0; k < keys->Length(); ++k) {
                v8::Local<v8::Value> key, e;
                if (!keys->Get(ctx, k).ToLocal(&key) || !object->Get(ctx, key).ToLocal(&e)) return false;
                if (e->IsUndefined()) continue;
                tn_value_t field{};
                if (e->IsNumber()) { field.kind = TN_VALUE_NUMBER; field.number = e.As<v8::Number>()->Value(); }
                else if (e->IsBoolean()) { field.kind = TN_VALUE_BOOL; field.boolean = e->IsTrue() ? 1 : 0; }
                else if (e->IsString()) {
                    v8::String::Utf8Value utf8(isolate, e);
                    texts.emplace_back(*utf8 ? *utf8 : "");
                    field.kind = TN_VALUE_STRING; field.text = texts.back().c_str(); field.count = texts.back().size();
                } else if (e->IsArray()) {
                    const auto array = e.As<v8::Array>();
                    arrays.emplace_back();
                    values.emplace_back();
                    auto& numbers = arrays.back();
                    auto& objects = values.back();  // a shadow's `lod` command lists the geometries of its rungs
                    numbers.reserve(array->Length());
                    for (uint32_t i = 0; i < array->Length(); ++i) {
                        v8::Local<v8::Value> element;
                        if (!array->Get(ctx, i).ToLocal(&element)) return false;
                        if (element->IsNumber()) numbers.push_back(element.As<v8::Number>()->Value());
                        else if (a.unwrap(element, h)) {
                            tn_value_t object{};
                            object.kind = TN_VALUE_HANDLE; object.handle = h;
                            objects.push_back(object);
                            a.holdIfCallback(h);
                        } else return false;
                    }
                    if (objects.empty()) { field.kind = TN_VALUE_NUMBERS; field.numbers = numbers.data(); field.count = numbers.size(); }
                    else if (numbers.empty()) { field.kind = TN_VALUE_ARRAY; field.values = objects.data(); field.count = objects.size(); }
                    else return false;
                } else if (a.unwrap(e, h)) { field.kind = TN_VALUE_HANDLE; field.handle = h; a.holdIfCallback(h); }
                else if (stand != nullptr && a.math() != nullptr && a.math()->standIn(e, *stand, field)) {}
                else return false;
                v8::String::Utf8Value name(isolate, key);
                texts.emplace_back(*name ? *name : "");
                tn_value_t keyValue{};
                keyValue.kind = TN_VALUE_STRING; keyValue.text = texts.back().c_str(); keyValue.count = texts.back().size();
                pairs.push_back(keyValue);
                pairs.push_back(field);
            }
            v.kind = TN_VALUE_RECORD; v.values = pairs.data(); v.count = pairs.size() / 2;
        } else if (arg->IsUndefined()) {
            v.kind = TN_VALUE_UNDEFINED;
        } else if (!arg->IsNull()) {
            return false;
        }
        out.push_back(v);
    }
    return true;
}

// `vectors`: the value is the engine's flat ray hits, whose every number list is a vector three makes new per hit.
v8::Local<v8::Value> fromValue(Adapter& a, const tn_value_t& v, MathBridge::Stand* stand = nullptr, bool vectors = false) {
    v8::Isolate* isolate = a.isolate();
    switch (v.kind) {
        case TN_VALUE_NULL: return v8::Null(isolate);
        case TN_VALUE_UNDEFINED: return v8::Undefined(isolate);
        case TN_VALUE_NUMBER: return v8::Number::New(isolate, v.number);
        case TN_VALUE_BOOL: return v8::Boolean::New(isolate, v.boolean != 0);
        case TN_VALUE_STRING: return str(isolate, std::string(v.text, v.count));
        case TN_VALUE_HANDLE: {
            if (MathBridge* math = a.math()) {
                // A method that answers one of its JS math arguments answers that object; a native math
                // object answers three's class as a view of its memory.
                if (stand != nullptr)
                    if (v8::Local<v8::Value> argument = stand->jsFor(v.handle); !argument.IsEmpty()) return argument;
                v8::Local<v8::Value> view;
                if (math->view(v.handle).ToLocal(&view)) return view;
            }
            return a.wrap(v.handle);
        }
        case TN_VALUE_ARRAY: {
            // One bulk construction: an element-by-element CreateDataProperty dominated the profile of a scene walk.
            std::vector<v8::Local<v8::Value>> items(v.count);
            // A closed curve can end with the very same handle. Convert that math value only once.
            const bool closed = v.count > 1 && v.values[0].kind == TN_VALUE_HANDLE &&
                v.values[v.count - 1].kind == TN_VALUE_HANDLE &&
                std::memcmp(&v.values[0].handle, &v.values[v.count - 1].handle, sizeof(tn_handle_t)) == 0;
            for (uint32_t i = 0; i < v.count - unsigned(closed); ++i)
                items[i] = fromValue(a, v.values[i], stand, vectors);
            if (closed) items.back() = items.front();
            return v8::Array::New(isolate, items.data(), items.size());
        }
        case TN_VALUE_RECORD: {
            auto record = v8::Object::New(isolate);
            for (uint64_t i = 0; i < v.count; ++i) {
                const auto& key = v.values[i * 2];
                record->CreateDataProperty(isolate->GetCurrentContext(), str(isolate, std::string(key.text, key.count)),
                    fromValue(a, v.values[i * 2 + 1], stand, vectors)).Check();
            }
            return record;
        }
        case TN_VALUE_NUMBERS: {
            if (v8::Local<v8::Value> made; vectors && a.math()->vector(v.numbers, v.count).ToLocal(&made)) return made;
            // three exposes `elements` and `toArray()` as plain arrays, so JS gets a plain array.
            v8::Local<v8::Value> stack[16];
            std::vector<v8::Local<v8::Value>> heap;
            v8::Local<v8::Value>* items = stack;
            if (v.count > 16) {
                heap.resize(v.count);
                items = heap.data();
            }
            for (uint64_t k = 0; k < v.count; ++k) items[k] = v8::Number::New(isolate, v.numbers[k]);
            return v8::Array::New(isolate, items, v.count);
        }
        default: return v8::Undefined(isolate);
    }
}

struct MethodData {
    Adapter* adapter;
    std::string name;
    // A fixed member's wrapper, kept on the owner's JS object under this private key: the member
    // names the same native object for the owner's life, so later reads cross nothing.
    v8::Global<v8::Private> cache;
    bool intersections = false;  // intersectObject(s): the only methods whose third argument is a target array
    // The same query answering plain numbers: with JS math a hit's vectors are three's own objects, so none of
    // them mints a handle, a view of engine memory and a weak reference to drop again.
    std::string flatName;
    tn::abi::MethodSlot flatMethod;
    int slot = 0;                // a fixed member's internal-field cache slot; 0: none left, use the private key
    tn::abi::SetterSlot setter;  // the numeric write's setter for the class last written
    tn::abi::GetterSlot getter;  // the read's getter or member for the class last read
    tn::abi::MethodSlot method;  // the call's method for the class last called
    bool own = false;            // a read-only fixed member: once read, it becomes an own data property of the wrapper, as three defines it
    uint16_t type = 0;           // the catalog type whose wrappers own that slot: a getter borrowed by another class must not read it
    std::string cls;             // the registry class, for a method that reads its binding
    bool readable = false;       // a holder tail the binding also reads (`morphAttributes.position`)
    bool writable = false;       // a holder tail with a registered setter
    bool keeps = false;          // clipAction and existingAction: the action answered keeps its mixer
    bool copies = false;         // a scene object's clone or copy, and SkeletonUtils.clone: see Adapter::recheckShared
    bool taken = false;          // a geometry or material read: what it answers is held by the object it is read from
};

// three defines position, rotation, quaternion and scale as read-only own data properties. Once a
// wrapper has handed out its fixed member, the member becomes one here too, so later reads are
// property loads that never enter the accessor.
void adopt(v8::Isolate* isolate, v8::Local<v8::Context> ctx, v8::Local<v8::Object> self, const std::string& name,
           v8::Local<v8::Value> value) {
    if (!value->IsObject()) return;
    self->DefineOwnProperty(ctx, str(isolate, name), value, v8::ReadOnly).FromMaybe(false);
}

// three's `attribute.array` is the attribute's own typed array, so `array[i] = v` is a write to the
// attribute. Here it is a typed array over the engine's storage: the store is leased while the view
// lives, so it cannot reallocate under it, and the lease is returned at the next safe point, because
// V8 may run a backing store's deleter on any thread.
struct ArrayViewHold {
    std::shared_ptr<engine::BufferStore> store;
};
std::mutex& releasedViewsMutex() {
    static std::mutex mutex;
    return mutex;
}
std::vector<ArrayViewHold*>& releasedViews() {
    static std::vector<ArrayViewHold*> views;
    return views;
}
void releaseArrayView(void*, size_t, void* hold) {
    std::lock_guard<std::mutex> lock(releasedViewsMutex());
    releasedViews().push_back(static_cast<ArrayViewHold*>(hold));
}
void drainArrayViews() {
    std::vector<ArrayViewHold*> released;
    {
        std::lock_guard<std::mutex> lock(releasedViewsMutex());
        released.swap(releasedViews());
    }
    for (ArrayViewHold* hold : released) {
        hold->store->releaseLease();
        delete hold;
    }
}
bool isAttributeClass(const std::string& cls) {
    return cls == "BufferAttribute" || cls == "Float32BufferAttribute" || cls == "Uint16BufferAttribute" ||
           cls == "Uint32BufferAttribute" || cls == "InstancedBufferAttribute";
}
v8::Local<v8::Value> arrayView(v8::Isolate* isolate, const std::shared_ptr<engine::BufferStore>& store) {
    store->acquireLease();
    auto* hold = new ArrayViewHold{store};
    auto backing = v8::ArrayBuffer::NewBackingStore(store->data(), store->byteLength(), releaseArrayView, hold);
    v8::Local<v8::ArrayBuffer> buffer = v8::ArrayBuffer::New(isolate, std::move(backing));
    const size_t n = store->count();
    switch (store->scalar()) {
        case engine::Scalar::F32: return v8::Float32Array::New(buffer, 0, n);
        case engine::Scalar::F64: return v8::Float64Array::New(buffer, 0, n);
        case engine::Scalar::I8: return v8::Int8Array::New(buffer, 0, n);
        case engine::Scalar::U8:
            if (store->clamped()) return v8::Uint8ClampedArray::New(buffer, 0, n);
            return v8::Uint8Array::New(buffer, 0, n);
        case engine::Scalar::I16: return v8::Int16Array::New(buffer, 0, n);
        case engine::Scalar::U16: return v8::Uint16Array::New(buffer, 0, n);
        case engine::Scalar::I32: return v8::Int32Array::New(buffer, 0, n);
        case engine::Scalar::U32: return v8::Uint32Array::New(buffer, 0, n);
    }
    return v8::Undefined(isolate);
}

// `new` on a JS subclass (`class Voice extends Object3D`) constructs its nearest engine ancestor:
// new.target's constructor chain is walked to the first function this adapter installed, so the
// subclass's own name (or a bundler's rename of it) never reaches tn_construct.
v8::Local<v8::Function> engineConstructor(v8::Isolate* isolate, v8::Local<v8::Value> target,
    const std::unordered_map<uint16_t, v8::Global<v8::FunctionTemplate>>& classes) {
    const v8::Local<v8::Value> newTarget = target;
    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
    while (target->IsFunction()) {
        v8::String::Utf8Value name(isolate, target.As<v8::Function>()->GetName());
        const auto cls = classes.find(*name ? tn_type_id(*name) : 0);
        v8::Local<v8::Function> installed;
        if (cls != classes.end() && cls->second.Get(isolate)->GetFunction(ctx).ToLocal(&installed) &&
            installed->StrictEquals(target))
            return installed;
        target = target.As<v8::Object>()->GetPrototype();
    }
    return newTarget.As<v8::Function>();
}

/** The store of the attribute a call is made on, or null after it throws. */
const std::shared_ptr<engine::BufferStore>* attributeStore(const v8::FunctionCallbackInfo<v8::Value>& info) {
    Adapter& a = *static_cast<Adapter*>(info.Data().As<v8::External>()->Value());
    tn_handle_t h{};
    tn::binding::Object* object = a.unwrap(info.This(), h) ? tn::abi::objectOf(h) : nullptr;
    if (object == nullptr || !isAttributeClass(object->cls)) {
        v8::Isolate* isolate = info.GetIsolate();
        isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_NATIVE_UNSUPPORTED array: not an attribute")));
        return nullptr;
    }
    return &static_cast<engine::BufferAttribute*>(object->ptr.get())->store;
}
template <bool kExpose>
void attributeArray(const v8::FunctionCallbackInfo<v8::Value>& info) {
    const auto* held = attributeStore(info);
    if (held == nullptr) return;
    const auto& store = *held;
    if (kExpose) store->expose();
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
    v8::Local<v8::Private> viewKey = v8::Private::ForApi(isolate, str(isolate, "tn:array-view"));
    v8::Local<v8::Private> storeKey = v8::Private::ForApi(isolate, str(isolate, "tn:array-store"));
    v8::Local<v8::Value> cached, cachedStore;
    if (info.This()->GetPrivate(ctx, viewKey).ToLocal(&cached) && cached->IsTypedArray() &&
        info.This()->GetPrivate(ctx, storeKey).ToLocal(&cachedStore) && cachedStore->IsExternal() &&
        cachedStore.As<v8::External>()->Value() == store.get()) {
        info.GetReturnValue().Set(cached);
        return;
    }
    v8::Local<v8::Value> view = arrayView(isolate, store);
    info.This()->SetPrivate(ctx, viewKey, view).Check();
    info.This()->SetPrivate(ctx, storeKey, v8::External::New(isolate, store.get())).Check();
    info.GetReturnValue().Set(view);
}
// BufferStore::itemWrites in place: a script that writes an item through the view records it there with no call.
void attributeItemWrites(const v8::FunctionCallbackInfo<v8::Value>& info) {
    const auto* store = attributeStore(info);
    if (store == nullptr) return;
    (*store)->acquireLease();
    auto backing = v8::ArrayBuffer::NewBackingStore((*store)->itemWrites(), engine::BufferStore::kItemWriteWords * sizeof(uint32_t),
                                                    releaseArrayView, new ArrayViewHold{*store});
    info.GetReturnValue().Set(v8::Uint32Array::New(v8::ArrayBuffer::New(info.GetIsolate(), std::move(backing)), 0,
                                                   engine::BufferStore::kItemWriteWords));
}

// The typed array an attribute was made from (`source`) against the engine's storage, with `synced` as both were at
// the last call: what the game changed goes to the engine, what the engine changed comes back, and the game wins a tie.
template <typename T>
void syncSource(engine::BufferStore& store, std::byte* sourceBytes, std::byte* syncedBytes) {
    constexpr size_t kBlock = 1024 / sizeof(T);
    T* const source = reinterpret_cast<T*>(sourceBytes);
    T* const synced = reinterpret_cast<T*>(syncedBytes);
    T* const view = reinterpret_cast<T*>(store.writableBytesNoDirty());
    const size_t count = store.byteLength() / sizeof(T);
    for (size_t at = 0; at < count; at += kBlock) {
        const size_t n = std::min(kBlock, count - at);
        if (std::memcmp(source + at, synced + at, n * sizeof(T)) == 0 && std::memcmp(view + at, synced + at, n * sizeof(T)) == 0) continue;
        T* const s = source + at;
        T* const was = synced + at;
        T* const v = view + at;
        T wrote = 0;
        for (size_t i = 0; i < n; ++i) {
            const T next = s[i] != was[i] ? s[i] : v[i];
            wrote |= next ^ v[i];
            s[i] = was[i] = v[i] = next;
        }
        if (wrote != 0) store.markWritten(at * sizeof(T), n * sizeof(T));
    }
}
void attributeSyncSource(const v8::FunctionCallbackInfo<v8::Value>& info) {
    const auto* held = attributeStore(info);
    if (held == nullptr) return;
    engine::BufferStore& store = **held;
    std::byte* bytes[2]{};
    for (int i = 0; i < 2; ++i) {
        v8::Local<v8::TypedArray> array = info[i]->IsTypedArray() ? info[i].As<v8::TypedArray>() : v8::Local<v8::TypedArray>();
        if (array.IsEmpty() || array->ByteLength() != store.byteLength() || array->Length() != store.count()) {
            info.GetIsolate()->ThrowException(v8::Exception::TypeError(
                str(info.GetIsolate(), "TN_NATIVE_ATTRIBUTE_SOURCE: the arrays do not fit the attribute")));
            return;
        }
        bytes[i] = static_cast<std::byte*>(array->Buffer()->Data()) + array->ByteOffset();
    }
    switch (engine::scalarSize(store.scalar())) {
        case 1: return syncSource<uint8_t>(store, bytes[0], bytes[1]);
        case 2: return syncSource<uint16_t>(store, bytes[0], bytes[1]);
        case 4: return syncSource<uint32_t>(store, bytes[0], bytes[1]);
        default: return syncSource<uint64_t>(store, bytes[0], bytes[1]);
    }
}
}  // namespace

Adapter::Adapter(v8::Isolate* isolate, tn_context_t* context) : tsl_(std::make_unique<Tsl>(isolate)), isolate_(isolate), context_(context) {
    v8::HandleScope scope(isolate_);
    v8::Local<v8::ObjectTemplate> instance = v8::ObjectTemplate::New(isolate_);
    instance->SetInternalFieldCount(kWrapperFields);
    instanceTemplate_.Reset(isolate_, instance);
    isolate_->AddGCPrologueCallback(promote, this);
    tsl_->engineObject = [this](v8::Local<v8::Value> value, tn_handle_t& handle) { return unwrap(value, handle); };
}

Adapter::~Adapter() {
    isolate_->RemoveGCPrologueCallback(promote, this);
    if (gcTelemetry_) {
        isolate_->RemoveGCPrologueCallback(gcStarted, this);
        isolate_->RemoveGCEpilogueCallback(gcFinished, this);
    }
    // The isolate may outlive this adapter: wrappers left alive stop pointing at it, and the engine
    // stops calling into it.
    for (Wrapper* w : order_) {
        for (const std::string& name : w->callbacks) {
            tn_diagnostic_t diagnostic{nullptr, 0};
            tn_set_callback(w->handle, name.c_str(), nullptr, nullptr, nullptr, &diagnostic);
            tn_diagnostic_release(&diagnostic);
        }
        w->object.Reset();
        delete w;
    }
}

void Adapter::forget(uint64_t k) {
    const auto it = wrappers_.find(k);
    if (it == wrappers_.end()) return;
    tn_diagnostic_t diagnostic{nullptr, 0};
    // The engine must not call a function whose wrapper is gone.
    for (const std::string& name : it->second->callbacks) {
        tn_set_callback(it->second->handle, name.c_str(), nullptr, nullptr, nullptr, &diagnostic);
        tn_diagnostic_release(&diagnostic);
    }
    tn_object_release(it->second->handle, &diagnostic);
    tn_diagnostic_release(&diagnostic);
    for (Wrapper* kept : it->second->keeps) kept->holder = nullptr;
    // A kept wrapper goes only together with its holder's, so the JS list needs no edit.
    if (it->second->holder != nullptr) unlist(it->second);
    Wrapper* last = order_.back();
    last->at = it->second->at;
    order_[last->at] = last;
    order_.pop_back();
    delete it->second;
    wrappers_.erase(it);
}

v8::Local<v8::Value> Adapter::wrap(tn_handle_t handle) {
    v8::EscapableHandleScope scope(isolate_);
    const uint64_t k = key(handle);
    if (const auto it = wrappers_.find(k); it != wrappers_.end()) {
        return scope.Escape(it->second->object.Get(isolate_));
    }
    v8::Local<v8::Context> ctx = isolate_->GetCurrentContext();
    v8::Local<v8::Object> object;
    const auto cls = classes_.find(handle.type);
    if (cls != classes_.end()) {
        object = cls->second.Get(isolate_)->InstanceTemplate()->NewInstance(ctx).ToLocalChecked();
    } else {
        object = instanceTemplate_.Get(isolate_)->NewInstance(ctx).ToLocalChecked();
    }
    auto* w = new Wrapper{this, handle, {}};
    track(w, object);
    decideAtNextSafePoint(w);
    return scope.Escape(object);
}

bool Adapter::unwrap(v8::Local<v8::Value> value, tn_handle_t& out) const {
    if (!value->IsObject()) return false;
    v8::Local<v8::Object> object = value.As<v8::Object>();
    if (object->InternalFieldCount() != kWrapperFields) return false;
    auto* w = static_cast<Wrapper*>(object->GetAlignedPointerFromInternalField(0));
    if (!w || w->adapter != this) return false;
    out = w->handle;
    return true;
}

bool Adapter::unwrapForCall(v8::Local<v8::Value> value, tn_handle_t& out) {
    if (!value->IsObject()) return false;
    v8::Local<v8::Object> object = value.As<v8::Object>();
    if (object->InternalFieldCount() != kWrapperFields) return false;
    auto* w = static_cast<Wrapper*>(object->GetAlignedPointerFromInternalField(0));
    if (!w || w->adapter != this) return false;
    out = w->handle;
    if (!w->callbacks.empty()) { strong(w); decideAtNextSafePoint(w); }
    return true;
}

void Adapter::track(Wrapper* w, v8::Local<v8::Object> object) {
    object->SetAlignedPointerInInternalField(0, w);
    w->object.Reset(isolate_, object);
    w->at = order_.size();
    order_.push_back(w);
    wrappers_[key(w->handle)] = w;
    weak(w);
}

void Adapter::weak(Wrapper* w) {
    w->held = false;
    w->object.SetWeak(w, [](const v8::WeakCallbackInfo<Wrapper>& info) {
        Wrapper* wrapper = info.GetParameter();
        wrapper->object.Reset();
        wrapper->adapter->forget(key(wrapper->handle));
    }, v8::WeakCallbackType::kParameter);
}

void Adapter::strong(Wrapper* w) {
    if (w->held) return;
    w->held = true;
    w->object.ClearWeak();
}

void Adapter::holdIfCallback(tn_handle_t handle) {
    const auto it = wrappers_.find(key(handle));
    if (it == wrappers_.end()) return;
    if (it->second->holder != nullptr) passed_.push_back(it->first);
    if (!it->second->callbacks.empty()) {
        strong(it->second);
        decideAtNextSafePoint(it->second);
    }
}

void Adapter::decideAtNextSafePoint(Wrapper* w) {
    if (w->undecided) return;
    w->undecided = true;
    undecided_.push_back(key(w->handle));
}

Adapter::OwnershipNote::OwnershipNote(Adapter& adapter, const v8::FunctionCallbackInfo<v8::Value>& info, bool decides)
    : adapter_(adapter), info_(info), decides_(decides), before_(tn::abi::ownershipEpoch()), listed_(std::exchange(adapter.passed_, {})) {}
Adapter::OwnershipNote::~OwnershipNote() {
    if (tn::abi::ownershipEpoch() == before_) return;
    const auto note = [this](v8::Local<v8::Value> value) {
        tn_handle_t h{};
        if (!adapter_.unwrap(value, h)) return;
        auto* w = static_cast<Wrapper*>(value.As<v8::Object>()->GetAlignedPointerFromInternalField(0));
        adapter_.recheck(w);
        if (decides_) adapter_.decideAtNextSafePoint(w);
    };
    if (decides_) note(info_.This());
    for (int i = 0; i < info_.Length(); ++i) note(info_[i]);
    for (const uint64_t k : listed_)
        if (const auto it = adapter_.wrappers_.find(k); it != adapter_.wrappers_.end()) adapter_.recheck(it->second);
}

// Takes `w` out of its holder's list; the last one fills its place. Returns that place.
size_t Adapter::unlist(Wrapper* w) {
    auto& keeps = w->holder->keeps;
    keeps.back()->heldAt = w->heldAt;
    keeps[w->heldAt] = keeps.back();
    keeps.pop_back();
    w->holder = nullptr;
    return w->heldAt;
}

void Adapter::recheck(Wrapper* w) {
    if (w->holder == nullptr || tn::abi::holdsAlone(w->holder->handle, w->handle)) return;
    strong(w);
    decideAtNextSafePoint(w);
}

void Adapter::recheckShared(v8::Local<v8::Value> source) {
    tn_handle_t root{};
    if (!unwrap(source, root)) return;
    for (const tn_handle_t drawn : tn::abi::drawnUnder(root))
        if (const auto it = wrappers_.find(key(drawn)); it != wrappers_.end()) recheck(it->second);
}

Adapter::Wrapper* Adapter::holderOf(Wrapper* w) {
    const tn_handle_t holder = tn::abi::soleHolder(w->handle, w->candidate);
    if (holder.generation == 0) return nullptr;
    const auto it = wrappers_.find(key(holder));
    return it == wrappers_.end() ? nullptr : it->second;
}

void Adapter::keepBy(Wrapper* w, Wrapper* holder) {
    if (w->holder == holder) return;
    v8::HandleScope scope(isolate_);
    // A list write below can collect, and nothing else may hold either of these.
    const v8::Local<v8::Object> kept = w->object.Get(isolate_);
    const v8::Local<v8::Object> keeper = holder ? holder->object.Get(isolate_) : v8::Local<v8::Object>();
    v8::Local<v8::Context> ctx = context_v8_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);  // a safe point of the player runs outside any context
    if (Wrapper* from = w->holder) {
        const auto list = from->object.Get(isolate_)->GetInternalField(kKeepsField).As<v8::Value>().As<v8::Array>();
        const size_t at = unlist(w);
        if (at < from->keeps.size()) list->Set(ctx, static_cast<uint32_t>(at), from->keeps[at]->object.Get(isolate_)).Check();
        list->Set(ctx, static_cast<uint32_t>(from->keeps.size()), v8::Undefined(isolate_)).Check();
    }
    if (holder == nullptr) return;
    v8::Local<v8::Value> field = keeper->GetInternalField(kKeepsField).As<v8::Value>();
    if (!field->IsArray()) {
        field = v8::Array::New(isolate_);
        keeper->SetInternalField(kKeepsField, field);
    }
    field.As<v8::Array>()->Set(ctx, static_cast<uint32_t>(holder->keeps.size()), kept).Check();
    w->holder = holder;
    w->heldAt = holder->keeps.size();
    holder->keeps.push_back(w);
}

void Adapter::tookBy(v8::Local<v8::Value> value, tn_handle_t holder) {
    tn_handle_t h{};
    if (unwrap(value, h)) static_cast<Wrapper*>(value.As<v8::Object>()->GetAlignedPointerFromInternalField(0))->candidate = holder;
}

void Adapter::partOf(v8::Local<v8::Value> value, v8::Local<v8::Object> owner, tn_handle_t handle) {
    tn_handle_t h{};
    if (!unwrap(value, h) || !tn::abi::partOf(h, handle)) return;
    static_cast<Wrapper*>(value.As<v8::Object>()->GetAlignedPointerFromInternalField(0))->part = true;
    value.As<v8::Object>()->SetInternalField(kKeepsField, owner);
}

void Adapter::visit(Wrapper* w) {
    ++collectVisits_;
    w->undecided = false;
    if (w->part) {
        if (w->held) weak(w);
        return;
    }
    const uint32_t references = tn::abi::engineReferences(w->handle);
    if (references == 1 && w->holder != nullptr && !w->held) return;  // a call that moved it made it a root (recheck)
    Wrapper* holder = references == 1 ? holderOf(w) : nullptr;
    const bool root = references > 0 && holder == nullptr;
    if (root) strong(w);
    keepBy(w, holder);
    if (!root && w->held) weak(w);
}

// Which wrappers the engine still holds only changes when it starts or stops holding an object, and the ABI
// counts those moments (ownershipEpoch). With the epoch unmoved, only a wrapper made or held by a call since
// the last safe point needs a decision, so a steady frame decides for none of them. Something the epoch cannot
// see, an engine-side drop with no call and no hierarchy change, is caught by the full round every
// kFullEvery safe points.
// A round is spread over at most kRoundPoints safe points: with 10,000 wrappers, a game that added one object a
// frame paid 1.1 ms in each of them for the whole round. A late decision only releases an object some frames later,
// and the objects of the call that moved the epoch (`parent.remove(child)`) do not wait for it: see OwnershipNote.
// The other direction cannot be late: promote() holds what the engine took before any collection.
void Adapter::collect() {
    constexpr unsigned kFullEvery = 512;
    // The list writes of keepBy end no JS call that may run promise jobs: one could collect or change what visit() reads.
    v8::Isolate::SuppressMicrotaskExecutionScope noJobs(isolate_);
    drainArrayViews();
    if (math_) math_->drain();
    const uint64_t epoch = tn::abi::ownershipEpoch();
    if (epoch != ownershipSeen_ || ++safePointsSinceFull_ >= kFullEvery) {
        ownershipSeen_ = epoch;
        safePointsSinceFull_ = 0;
        roundLeft_ = order_.size();
    }
    for (const uint64_t k : undecided_)
        if (const auto it = wrappers_.find(k); it != wrappers_.end()) visit(it->second);
    undecided_.clear();
    constexpr size_t kRoundPoints = 16, kLeastVisits = 512;
    size_t visits = std::min({roundLeft_, order_.size(), std::max(kLeastVisits, order_.size() / kRoundPoints + 1)});
    roundLeft_ -= visits;
    for (; visits > 0; --visits) {
        if (roundNext_ == 0 || roundNext_ > order_.size()) roundNext_ = order_.size();
        visit(order_[--roundNext_]);
    }
}

void Adapter::enableGcTelemetry() {
    if (gcTelemetry_) return;
    gcTelemetry_ = true;
    isolate_->AddGCPrologueCallback(gcStarted, this);
    isolate_->AddGCEpilogueCallback(gcFinished, this);
}

void Adapter::gcStarted(v8::Isolate*, v8::GCType, v8::GCCallbackFlags, void* data) {
    static_cast<Adapter*>(data)->gcStarted_ = std::chrono::steady_clock::now();
}

void Adapter::gcFinished(v8::Isolate*, v8::GCType type, v8::GCCallbackFlags, void* data) {
    auto& counts = tn::engine::waste::counters();
    const auto elapsed = std::chrono::steady_clock::now() - static_cast<Adapter*>(data)->gcStarted_;
    counts.gcPauseMicros.fetch_add(std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count(), std::memory_order_relaxed);
    tn::engine::waste::count(counts.gcPauses);
    // PRD-986: a mark-compact is the long pause; the game thread's frame flag says whether a frame waited on it.
    const bool major = (type & v8::kGCTypeMarkSweepCompact) != 0;
    const bool inFrame = counts.frameOpen.load(std::memory_order_relaxed);
    if (major) tn::engine::waste::count(counts.gcMajorPauses);
    if (inFrame) tn::engine::waste::count(counts.gcInFramePauses);
    if (major && inFrame) tn::engine::waste::count(counts.gcMajorInFramePauses);
}

void Adapter::promote(v8::Isolate*, v8::GCType, v8::GCCallbackFlags, void* data) {
    // Only up: a wrapper the engine took since the last safe point survives this collection. Down
    // waits for collect(), which also ends holdIfCallback's hold.
    auto* a = static_cast<Adapter*>(data);
    // One that its holder keeps is not asked: recheck() ran in the call that could change it. To ask 50,000 of them
    // here cost 12 to 20 ms in each young collection.
    for (Wrapper* w : a->order_) {
        if (!w->held && w->holder == nullptr && !w->part && tn::abi::engineReferences(w->handle) > 0) a->strong(w);
    }
}

tn_status_t Adapter::invokeCallback(void* context, const tn_value_t* args, uint32_t count, char* error, uint32_t capacity) {
    const auto* data = static_cast<CallbackData*>(context);
    Adapter& a = *data->adapter;
    v8::Isolate* isolate = a.isolate_;
    v8::Isolate::Scope isolateScope(isolate);  // the engine calls from outside any JS frame
    v8::HandleScope scope(isolate);
    v8::Local<v8::Context> ctx = a.context_v8_.Get(isolate);
    v8::Context::Scope contextScope(ctx);
    const auto it = a.wrappers_.find(data->wrapper);
    if (it == a.wrappers_.end()) {
        std::snprintf(error, capacity, "TN_V8_CALLBACK_GONE %s", data->name.c_str());
        return TN_ERROR_INVALID_STATE;
    }
    v8::Local<v8::Object> self = it->second->object.Get(isolate);
    v8::Local<v8::Value> fn;
    if (!self->GetPrivate(ctx, a.callbackKeys_.at(data->name).Get(isolate)).ToLocal(&fn) || !fn->IsFunction()) return TN_OK;
    std::vector<v8::Local<v8::Value>> argv;
    argv.reserve(count);
    for (uint32_t i = 0; i < count; ++i) argv.push_back(args[i].kind == TN_VALUE_NULL ? v8::Null(isolate).As<v8::Value>() : fromValue(a, args[i]));
    v8::TryCatch tryCatch(isolate);
    if (fn.As<v8::Function>()->Call(ctx, self, static_cast<int>(argv.size()), argv.data()).IsEmpty()) {
        v8::String::Utf8Value message(isolate, tryCatch.Exception());
        std::snprintf(error, capacity, "%s", *message ? *message : "the callback threw");
        return TN_ERROR_INVALID_STATE;
    }
    return TN_OK;
}

// An action lives in its mixer, and reaches the root through it: its wrapper keeps the mixer's, which keeps the root's.
void keepMixer(v8::Local<v8::Value> action, v8::Local<v8::Object> mixer) {
    if (action->IsObject() && action.As<v8::Object>()->InternalFieldCount() == kWrapperFields)
        action.As<v8::Object>()->SetInternalField(kKeepsField, mixer);
}

// The listener arrays by type, created on demand.
static v8::Local<v8::Object> listenerTable(v8::Isolate* isolate, v8::Local<v8::Object> self, v8::Local<v8::Private> key,
                                           bool create) {
    const auto ctx = isolate->GetCurrentContext();
    v8::Local<v8::Value> table;
    if (self->GetPrivate(ctx, key).ToLocal(&table) && table->IsObject()) return table.As<v8::Object>();
    if (!create) return {};
    auto made = v8::Object::New(isolate, v8::Null(isolate), nullptr, nullptr, 0);
    self->SetPrivate(ctx, key, made).Check();
    return made;
}

bool Adapter::callListeners(Adapter& a, v8::Local<v8::Object> self, v8::Local<v8::Object> event) {
    v8::Isolate* isolate = a.isolate_;
    const auto ctx = isolate->GetCurrentContext();
    v8::Local<v8::Value> type;
    if (!event->Get(ctx, str(isolate, "type")).ToLocal(&type)) return false;
    const auto table = listenerTable(isolate, self, a.listenersKey_.Get(isolate), false);
    v8::Local<v8::Value> list;
    if (table.IsEmpty() || !table->Get(ctx, type).ToLocal(&list) || !list->IsArray()) return true;
    // three dispatches over a copy, with `target` set while the listeners run.
    const auto copy = list.As<v8::Array>();
    std::vector<v8::Local<v8::Value>> listeners(copy->Length());
    for (uint32_t i = 0; i < copy->Length(); ++i)
        if (!copy->Get(ctx, i).ToLocal(&listeners[i])) return false;
    if (event->Set(ctx, str(isolate, "target"), self).IsNothing()) return false;
    for (const auto& listener : listeners) {
        v8::Local<v8::Value> argument = event, ignored;
        if (!listener.As<v8::Function>()->Call(ctx, self, 1, &argument).ToLocal(&ignored)) return false;
    }
    return !event->Set(ctx, str(isolate, "target"), v8::Null(isolate)).IsNothing();
}

tn_status_t Adapter::invokeEvent(void* context, const tn_value_t* args, uint32_t count, char* error, uint32_t capacity) {
    const auto* data = static_cast<CallbackData*>(context);
    Adapter& a = *data->adapter;
    v8::Isolate* isolate = a.isolate_;
    v8::Isolate::Scope isolateScope(isolate);
    v8::HandleScope scope(isolate);
    v8::Local<v8::Context> ctx = a.context_v8_.Get(isolate);
    v8::Context::Scope contextScope(ctx);
    const auto it = a.wrappers_.find(data->wrapper);
    if (it == a.wrappers_.end()) return TN_OK;  // the wrapper and its listeners are gone
    // fromValue can insert a fresh child and invalidate the wrapper map iterator.
    const auto target = it->second->object.Get(isolate);
    v8::Local<v8::Value> event = count == 1 ? fromValue(a, args[0]) : v8::Local<v8::Value>();
    if (event.IsEmpty() || !event->IsObject()) {
        std::snprintf(error, capacity, "TN_V8_EVENT_INVALID %s", data->name.c_str());
        return TN_ERROR_INVALID_STATE;
    }
    v8::TryCatch tryCatch(isolate);
    v8::Local<v8::Value> action;
    if (event.As<v8::Object>()->Get(ctx, str(isolate, "action")).ToLocal(&action)) keepMixer(action, target);
    if (!callListeners(a, target, event.As<v8::Object>())) {
        if (a.listenerFailure_ && a.listenerFailure_->IsEmpty() && tryCatch.HasCaught()) {
            a.listenerFailure_->Reset(isolate, tryCatch.Exception());
            std::snprintf(error, capacity, "the listener threw");
            return TN_ERROR_INVALID_STATE;
        }
        v8::String::Utf8Value message(isolate, tryCatch.Exception());
        std::snprintf(error, capacity, "%s", *message ? *message : "the listener threw");
        return TN_ERROR_INVALID_STATE;
    }
    return TN_OK;
}

// addEventListener / removeEventListener / hasEventListener / dispatchEvent, by `d->name`.
void Adapter::eventListener(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
    Adapter& a = *d->adapter;
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
    tn_handle_t h{};
    if (!a.unwrap(info.This(), h)) {
        isolate->ThrowException(v8::Exception::TypeError(str(isolate, "not an engine object")));
        return;
    }
    const v8::Local<v8::Private> listeners = a.listenersKey_.Get(isolate);
    if (d->name == "dispatchEvent") {
        if (!info[0]->IsObject()) {
            isolate->ThrowException(v8::Exception::TypeError(str(isolate, "dispatchEvent needs an event object")));
            return;
        }
        callListeners(a, info.This(), info[0].As<v8::Object>());
        return;
    }
    if (!info[0]->IsString() || !info[1]->IsFunction()) {
        isolate->ThrowException(v8::Exception::TypeError(str(isolate, d->name + " needs a type and a function")));
        return;
    }
    v8::String::Utf8Value typeText(isolate, info[0]);
    const std::string type(*typeText, typeText.length());
    const auto table = listenerTable(isolate, info.This(), listeners, d->name == "addEventListener");
    v8::Local<v8::Value> found;
    v8::Local<v8::Array> list;
    if (!table.IsEmpty() && table->Get(ctx, info[0]).ToLocal(&found) && found->IsArray()) list = found.As<v8::Array>();
    int at = -1;
    for (uint32_t i = 0; !list.IsEmpty() && i < list->Length(); ++i) {
        v8::Local<v8::Value> item;
        if (list->Get(ctx, i).ToLocal(&item) && item->StrictEquals(info[1])) at = static_cast<int>(i);
    }
    if (d->name == "hasEventListener") {
        info.GetReturnValue().Set(at >= 0);
        return;
    }
    const auto& native = registry().at(d->cls).events;
    tn_diagnostic_t diagnostic{nullptr, 0};
    if (d->name == "addEventListener") {
        if (at >= 0) return;
        if (list.IsEmpty() || list->Length() == 0) {
            list = v8::Array::New(isolate);
            // The engine calls back for a native event type only once something listens to it.
            if (native.contains(type)) {
                auto* data = new CallbackData{&a, key(h), type};
                if (tn_set_callback(h, type.c_str(), &Adapter::invokeEvent, data,
                                    [](void* c) { delete static_cast<CallbackData*>(c); }, &diagnostic) != TN_OK) {
                    delete data;
                    throwStatus(isolate, diagnostic);
                    return;
                }
            }
            table->Set(ctx, info[0], list).Check();
        }
        list->Set(ctx, list->Length(), info[1]).Check();
        return;
    }
    if (at < 0) return;  // removeEventListener of a listener that is not there
    auto rest = v8::Array::New(isolate);
    for (uint32_t i = 0; i < list->Length(); ++i)
        if (static_cast<int>(i) != at) rest->Set(ctx, rest->Length(), list->Get(ctx, i).ToLocalChecked()).Check();
    // Three still clears event.target on dispatch after the last listener is removed.
    table->Set(ctx, info[0], rest).Check();
    if (rest->Length() > 0) return;
    if (native.contains(type) && tn_set_callback(h, type.c_str(), nullptr, nullptr, nullptr, &diagnostic) != TN_OK)
        throwStatus(isolate, diagnostic);
}

void Adapter::getCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Value> fn;
    if (info.This()->GetPrivate(isolate->GetCurrentContext(), d->adapter->callbackKeys_.at(d->name).Get(isolate)).ToLocal(&fn) &&
        fn->IsFunction()) {
        info.GetReturnValue().Set(fn);
    } else {
        info.GetReturnValue().SetNull();
    }
}

void Adapter::setCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
    Adapter& a = *d->adapter;
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
    tn_handle_t h{};
    if (!a.unwrap(info.This(), h)) return;
    Wrapper* w = a.wrappers_.at(key(h));
    v8::Local<v8::Private> slot = a.callbackKeys_.at(d->name).Get(isolate);
    v8::Local<v8::Value> value = info[0];
    tn_diagnostic_t diagnostic{nullptr, 0};
    if (value->IsNullOrUndefined()) {
        info.This()->DeletePrivate(ctx, slot).Check();
        w->callbacks.erase(d->name);
        if (tn_set_callback(h, d->name.c_str(), nullptr, nullptr, nullptr, &diagnostic) != TN_OK) throwStatus(isolate, diagnostic);
        return;
    }
    if (!value->IsFunction()) {
        isolate->ThrowException(v8::Exception::TypeError(str(isolate, d->name + " must be a function or null")));
        return;
    }
    auto* data = new CallbackData{&a, key(h), d->name};
    if (tn_set_callback(h, d->name.c_str(), &Adapter::invokeCallback, data,
                        [](void* c) { delete static_cast<CallbackData*>(c); }, &diagnostic) != TN_OK) {
        delete data;  // a refused callback was never taken
        throwStatus(isolate, diagnostic);
        return;
    }
    // The function lives on the wrapper: wrapper -> closure is a JS edge the collector sees.
    info.This()->SetPrivate(ctx, slot, value).Check();
    w->callbacks.insert(d->name);
    a.strong(w);  // until the next safe point finds the object referenced or not
}

void Adapter::install(v8::Local<v8::Context> context, v8::Local<v8::Object> target) {
    tsl_->install(context, target);
    v8::HandleScope scope(isolate_);
    context_v8_.Reset(isolate_, context);
    v8::Local<v8::External> self = v8::External::New(isolate_, this);
    for (const auto& [name, binding] : registry()) {
        const uint16_t type = tn_type_id(name.c_str());
        // Every supported class is a global, constructible or not: a class the engine only hands out
        // (an AnimationAction from clipAction) still needs its prototype for `instanceof` and
        // members, and `new` on it is refused by tn_construct with a diagnostic naming it.
        if (type == 0) continue;
        v8::Local<v8::FunctionTemplate> ctor = v8::FunctionTemplate::New(
            isolate_,
            [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                v8::Isolate* isolate = info.GetIsolate();
                if (!info.IsConstructCall()) {
                    isolate->ThrowException(v8::Exception::TypeError(str(isolate, "use new")));
                    return;
                }
                Adapter& a = *adapterOf(info);
                v8::String::Utf8Value cls(isolate, engineConstructor(isolate, info.NewTarget(), a.classes_)->GetName());
                // three's Material(parameters): construct, then setValues. Every other class takes
                // its constructor arguments through the ABI.
                tn_handle_t argument{};
                const bool parameters = tn::binding::isMaterialClass(*cls) && info.Length() == 1 && info[0]->IsObject() &&
                                        !info[0]->IsArray() && !info[0]->IsTypedArray() && !a.unwrap(info[0], argument);
                std::vector<tn_value_t> args;
                std::deque<std::string> texts;
                               std::deque<std::vector<tn_value_t>> values;
                std::vector<std::vector<double>> arrays;
                MathBridge::Stand stand(a.math());
                if (!parameters && !toValues(a, info, args, texts, arrays, values, -1, &stand)) {
                    isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_ABI_VALUE: unsupported argument")));
                    return;
                }
                // Mesh constructors read morph lists, which may have changed through a retained JS array.
                if (!args.empty() && args.front().kind == TN_VALUE_HANDLE) {
                    const std::string_view name(*cls);
                    if (name == "Mesh" || name == "SkinnedMesh" || name == "InstancedMesh" || name == "Line" ||
                        name == "LineSegments" || name == "LineLoop" || name == "Points") {
                        auto ctx = isolate->GetCurrentContext();
                        v8::Local<v8::Value> sync;
                        if (!info[0].As<v8::Object>()->Get(ctx, str(isolate, "__tnSyncGeometryViews")).ToLocal(&sync)) return;
                        if (sync->IsFunction() && sync.As<v8::Function>()->Call(ctx, info[0], 0, nullptr).IsEmpty()) return;
                    }
                }
                tn_handle_t h{};
                tn_diagnostic_t diagnostic{nullptr, 0};
                const OwnershipNote note(a, info, false);
                if (tn_construct(a.context(), *cls, args.data(), static_cast<uint32_t>(args.size()), &h, &diagnostic) != TN_OK) {
                    throwStatus(isolate, diagnostic);
                    return;
                }
                if (a.jsMath() && tn::binding::isObject3DClass(*cls)) {
                    auto* native = tn::abi::objectOf(h);
                    static_cast<engine::Object3D*>(native->ptr.get())->enableTrackedTransform();
                }
                // The construct call's own receiver becomes the wrapper: `new` returns it.
                v8::Local<v8::Object> object = info.This();
                auto* w = new Wrapper{&a, h, {}};
                a.track(w, object);
                for (int i = 0; i < info.Length(); ++i) a.tookBy(info[i], h);
                if (info.Length() > 1 && info[1]->IsArray() && tn::binding::isObject3DClass(*cls)) {
                    auto ctx = isolate->GetCurrentContext();
                    v8::Local<v8::Value> retain, list = info[1];
                    if (!object->Get(ctx, str(isolate, "__tnRetainMaterials")).ToLocal(&retain)) return;
                    if (retain->IsFunction() && retain.As<v8::Function>()->Call(ctx, object, 1, &list).IsEmpty()) return;
                }
                if (parameters) setValues(a, isolate, *cls, object, info[0].As<v8::Object>());
            },
            self);
        ctor->SetClassName(str(isolate_, name));
        ctor->InstanceTemplate()->SetInternalFieldCount(kWrapperFields);
        v8::Local<v8::ObjectTemplate> proto = ctor->PrototypeTemplate();
        for (const auto& [method, fn] : binding.methods) {
            (void)fn;
            // EventDispatcher's methods keep JS listeners; the adapter installs them below.
            if (!binding.events.empty() && (method == "addEventListener" || method == "removeEventListener" ||
                                            method == "hasEventListener" || method == "dispatchEvent"))
                continue;
            auto* data = keep(new MethodData{this, method});
            if (binding.getters.count("mrtNode") && (method == "clone" || method == "copy"))
                data->cache.Reset(isolate_, v8::Private::ForApi(isolate_, str(isolate_, "tn:mrt")));
            data->intersections = method == "intersectObject" || method == "intersectObjects";
            data->keeps = name == "AnimationMixer" && (method == "clipAction" || method == "existingAction");
            data->copies = (method == "clone" || method == "copy") && (name == "SkeletonUtils" || tn::binding::isObject3DClass(name));
            if (data->intersections) data->flatName = method == "intersectObject" ? "__tnIntersectObject" : "__tnIntersectObjects";
            proto->Set(str(isolate_, method),
                       v8::FunctionTemplate::New(
                           isolate_,
                           [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                               auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                               v8::Isolate* isolate = info.GetIsolate();
                               tn_handle_t h{};
                               if (!d->adapter->unwrap(info.This(), h)) {
                                   isolate->ThrowException(v8::Exception::TypeError(str(isolate, "not an engine object")));
                                   return;
                               }
                               // The ABI reports callback errors as text. Preserve the exact thrown JS value.
                               struct ListenerScope {
                                   v8::Global<v8::Value> error;
                                   v8::Global<v8::Value>*& slot;
                                   v8::Global<v8::Value>* previous;
                                   explicit ListenerScope(v8::Global<v8::Value>*& current)
                                       : slot(current), previous(std::exchange(current, &error)) {}
                                   ~ListenerScope() { slot = previous; }
                               } listeners(d->adapter->listenerFailure_);
                               const auto fail = [&](tn_diagnostic_t& diagnostic) {
                                   if (listeners.error.IsEmpty()) return throwStatus(isolate, diagnostic);
                                   tn_diagnostic_release(&diagnostic);
                                   isolate->ThrowException(listeners.error.Get(isolate));
                               };
                               tn_value_t fast[kFastArguments];
                               float slice[16];
                               if (!d->intersections && d->cache.IsEmpty() && fastArguments(*d->adapter, info, fast, slice)) {
                                   tn_value_t result{};
                                   tn_diagnostic_t diagnostic{nullptr, 0};
                                   const OwnershipNote note(*d->adapter, info);
                                   if (tn::abi::invokeMethod(h, d->method, d->name, fast, static_cast<uint32_t>(info.Length()), &result,
                                                             &diagnostic) != TN_OK) {
                                       fail(diagnostic);
                                       return;
                                   }
                                   trackFreshClone(*d->adapter, d->name, result);
                                   if (d->copies) d->adapter->recheckShared(info.Length() > 0 && info[0]->IsObject() ? info[0] : info.This().As<v8::Value>());
                                   // A chaining call answers the object it was called on: that is this wrapper.
                                   if (result.kind == TN_VALUE_HANDLE && result.handle.index == h.index &&
                                       result.handle.generation == h.generation && result.handle.type == h.type &&
                                       result.handle.context == h.context)
                                       info.GetReturnValue().Set(info.This());
                                   else {
                                       v8::Local<v8::Value> answer = fromValue(*d->adapter, result);
                                       if (d->keeps) keepMixer(answer, info.This());
                                       info.GetReturnValue().Set(answer);
                                   }
                                   return;
                               }
                               std::vector<tn_value_t> args;
                               std::deque<std::string> texts;
                               std::deque<std::vector<tn_value_t>> values;
                               std::vector<std::vector<double>> arrays;
                               const bool intersections = d->intersections;
                               MathBridge::Stand stand(d->adapter->math());
                               if (!toValues(*d->adapter, info, args, texts, arrays, values, intersections ? 2 : -1, &stand)) {
                                   isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_ABI_VALUE: unsupported argument")));
                                   return;
                               }
                               tn_value_t result{};
                               tn_diagnostic_t diagnostic{nullptr, 0};
                               const bool flat = intersections && d->adapter->math() != nullptr;
                               const OwnershipNote note(*d->adapter, info);
                               if (tn::abi::invokeMethod(h, flat ? d->flatMethod : d->method, flat ? d->flatName : d->name, args.data(),
                                                         static_cast<uint32_t>(args.size()), &result, &diagnostic) != TN_OK) {
                                   fail(diagnostic);
                                   return;
                               }
                               stand.copyBack();
                               trackFreshClone(*d->adapter, d->name, result);
                               if (d->copies) d->adapter->recheckShared(info.Length() > 0 && info[0]->IsObject() ? info[0] : info.This().As<v8::Value>());
                               auto converted = fromValue(*d->adapter, result, &stand, flat);
                               // Keep the assigned MRT wrapper, including pass markers that are not graph nodes.
                               if (!d->cache.IsEmpty() && converted->IsObject() &&
                                   !(d->name == "copy" && !args.empty() && retainsMrtOnCopy(h, args[0]))) {
                                   const auto ctx = isolate->GetCurrentContext();
                                   const auto key = d->cache.Get(isolate);
                                   auto source = d->name == "clone" ? info.This() : info[0].As<v8::Object>();
                                   v8::Local<v8::Value> mrt;
                                   if (source->GetPrivate(ctx, key).ToLocal(&mrt))
                                       converted.As<v8::Object>()->SetPrivate(ctx, key, mrt).Check();
                               }
                               if (d->keeps) keepMixer(converted, info.This());
                               if (intersections && info.Length() > 2 && !info[2]->IsUndefined()) {
                                   if (!info[2]->IsArray() || !converted->IsArray()) {
                                       isolate->ThrowException(v8::Exception::TypeError(str(isolate, "intersection target must be an array"))); return;
                                   }
                                   const auto target = info[2].As<v8::Array>();
                                   const auto hits = converted.As<v8::Array>();
                                   const auto ctx = isolate->GetCurrentContext();
                                   for (uint32_t i = 0; i < hits->Length(); ++i) {
                                       v8::Local<v8::Value> hit, push;
                                       if (!hits->Get(ctx, i).ToLocal(&hit) || !target->Get(ctx, str(isolate, "push")).ToLocal(&push)) return;
                                       if (!push->IsFunction()) {
                                           isolate->ThrowException(v8::Exception::TypeError(str(isolate, "intersection target.push is not callable"))); return;
                                       }
                                       if (push.As<v8::Function>()->Call(ctx, target, 1, &hit).IsEmpty()) return;
                                   }
                                   // Sort the caller's target, preserving exceptions from getters and sort overrides.
                                   v8::Local<v8::Function> compare;
                                   if (!v8::Function::New(ctx, [](const v8::FunctionCallbackInfo<v8::Value>& args) {
                                       const auto context = args.GetIsolate()->GetCurrentContext();
                                       const auto key = str(args.GetIsolate(), "distance");
                                       v8::Local<v8::Object> left, right;
                                       v8::Local<v8::Value> a, b;
                                       if (!args[0]->ToObject(context).ToLocal(&left) || !args[1]->ToObject(context).ToLocal(&right) ||
                                           !left->Get(context, key).ToLocal(&a) || !right->Get(context, key).ToLocal(&b)) return;
                                       const auto av = a->NumberValue(context), bv = b->NumberValue(context);
                                       if (av.IsNothing() || bv.IsNothing()) return;
                                       args.GetReturnValue().Set(av.FromJust() - bv.FromJust());
                                   }).ToLocal(&compare)) return;
                                   v8::Local<v8::Value> sorter;
                                   if (!target->Get(ctx, str(isolate, "sort")).ToLocal(&sorter)) return;
                                   if (!sorter->IsFunction()) {
                                       isolate->ThrowException(v8::Exception::TypeError(str(isolate, "intersection target.sort is not callable"))); return;
                                   }
                                   v8::Local<v8::Value> argument = compare;
                                   if (sorter.As<v8::Function>()->Call(ctx, target, 1, &argument).IsEmpty()) return;
                                   converted = target;
                               }
                               info.GetReturnValue().Set(converted);
                           },
                           v8::External::New(isolate_, data)));
        }
        struct Property {
            std::string path;
            bool settable;
            bool fixed;
        };
        std::vector<Property> properties;
        // A list getter with indexed setters (`morphTargetInfluences.0`) reads as a live array below.
        const auto indexed = [&binding](const std::string& head) {
            return std::any_of(binding.setters.begin(), binding.setters.end(), [&head](const auto& entry) {
                const std::string& path = entry.first;
                return path.size() > head.size() + 1 && path.compare(0, head.size() + 1, head + ".") == 0 &&
                       std::all_of(path.begin() + head.size() + 1, path.end(), [](char c) { return c >= '0' && c <= '9'; });
            });
        };
        std::vector<MethodData*> liveArrays;
        for (const auto& [path, getter] : binding.getters) {
            // A dotted path (`position.x`) is reached through the member object, not as a property.
            if (path.find('.') != std::string::npos) continue;
            if (indexed(path)) liveArrays.push_back(keep(new MethodData{this, path, {}}));
            else properties.push_back({path, binding.setters.count(path) > 0, false});
        }
        // `mesh.morphTargetInfluences[0] = 0.5` must reach the engine, as it reaches three's plain
        // array: the getter's list comes back as a Proxy whose set trap forwards `<head>.<index>`.
        for (MethodData* live : liveArrays) {
            proto->SetAccessorProperty(str(isolate_, live->name), v8::FunctionTemplate::New(isolate_,
                [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                    auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                    v8::Isolate* isolate = info.GetIsolate();
                    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                    tn_handle_t h{};
                    if (!d->adapter->unwrap(info.This(), h)) return;
                    tn_value_t result{};
                    tn_diagnostic_t diagnostic{nullptr, 0};
                    if (tn_get(h, d->name.c_str(), &result, &diagnostic) != TN_OK) {
                        throwStatus(isolate, diagnostic);
                        return;
                    }
                    v8::Local<v8::Value> list = fromValue(*d->adapter, result);
                    if (!list->IsObject()) {
                        info.GetReturnValue().Set(list);
                        return;
                    }
                    v8::Local<v8::Object> handler = v8::Object::New(isolate);
                    handler->SetPrivate(ctx, v8::Private::ForApi(isolate, str(isolate, "tn:holder-owner")), info.This()).Check();
                    v8::Local<v8::Function> set = v8::Function::New(ctx,
                        [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                            auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                            v8::Isolate* isolate = info.GetIsolate();
                            v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                            v8::Local<v8::Object> target = info[0].As<v8::Object>();
                            if (!target->Set(ctx, info[1], info[2]).FromMaybe(false)) return;
                            info.GetReturnValue().Set(true);
                            v8::String::Utf8Value key(isolate, info[1]);
                            const std::string index = *key ? *key : "";
                            if (index.empty() || !std::all_of(index.begin(), index.end(), [](char c) { return c >= '0' && c <= '9'; }))
                                return; // `length` and other keys stay on the JS array, as on three's
                            if (!info[2]->IsNumber()) {
                                isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_ABI: " + d->name + " takes numbers")));
                                return;
                            }
                            v8::Local<v8::Value> owner;
                            tn_handle_t h{};
                            if (!info.This()->GetPrivate(ctx, v8::Private::ForApi(isolate, str(isolate, "tn:holder-owner"))).ToLocal(&owner) ||
                                !owner->IsObject() || !d->adapter->unwrap(owner.As<v8::Object>(), h)) return;
                            tn_value_t value{};
                            value.kind = TN_VALUE_NUMBER;
                            value.number = info[2].As<v8::Number>()->Value();
                            tn_diagnostic_t diagnostic{nullptr, 0};
                            if (tn_set(h, (d->name + "." + index).c_str(), &value, &diagnostic) != TN_OK)
                                throwStatus(isolate, diagnostic);
                        }, v8::External::New(isolate, d)).ToLocalChecked();
                    handler->Set(ctx, str(isolate, "set"), set).Check();
                    v8::Local<v8::Proxy> proxy;
                    if (v8::Proxy::New(ctx, list.As<v8::Object>(), handler).ToLocal(&proxy)) info.GetReturnValue().Set(proxy);
                }, v8::External::New(isolate_, live)),
                // A whole-array assignment (core's projection and LOD rebuild copy another mesh's) writes each index,
                // as the Wasm back end does (browser-backend.ts). ponytail: a shorter array leaves the engine's tail;
                // a whole-list setter in the registry when a game shrinks one.
                v8::FunctionTemplate::New(isolate_, [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                    auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                    v8::Isolate* isolate = info.GetIsolate();
                    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                    tn_handle_t h{};
                    if (!d->adapter->unwrap(info.This(), h) || !info[0]->IsObject()) return;
                    const v8::Local<v8::Object> list = info[0].As<v8::Object>();
                    v8::Local<v8::Value> length;
                    if (!list->Get(ctx, str(isolate, "length")).ToLocal(&length)) return;
                    for (uint32_t i = 0; i < length->Uint32Value(ctx).FromMaybe(0); ++i) {
                        v8::Local<v8::Value> item;
                        if (!list->Get(ctx, i).ToLocal(&item)) return;
                        if (!item->IsNumber()) {
                            isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_ABI: " + d->name + " takes numbers")));
                            return;
                        }
                        tn_value_t value{};
                        value.kind = TN_VALUE_NUMBER;
                        value.number = item.As<v8::Number>()->Value();
                        tn_diagnostic_t diagnostic{nullptr, 0};
                        if (tn_set(h, (d->name + "." + std::to_string(i)).c_str(), &value, &diagnostic) != TN_OK) {
                            throwStatus(isolate, diagnostic);
                            return;
                        }
                    }
                }, v8::External::New(isolate_, live)));
        }
        // Member objects read as properties too; tn_get answers them with the one alias Ref.
        for (const auto& [path, member] : binding.members) {
            properties.push_back({path, binding.setters.count(path) > 0, binding.fixedMembers.count(path) > 0});
        }
        // Internal-field slots for this class's fixed members: the hot ones every setter chain reads
        // first, then the rest in registry order, while slots last.
        std::map<std::string, int> slots;
        for (const char* hot : {"position", "rotation", "quaternion", "scale"})
            if (binding.fixedMembers.count(hot) && int(slots.size()) + 1 < kKeepsField) slots[hot] = int(slots.size()) + 1;
        for (const auto& [path, settable, fixed] : properties)
            if (fixed && !slots.count(path) && int(slots.size()) + 1 < kKeepsField) slots[path] = int(slots.size()) + 1;
        // three keeps a material's slots as own fields, and games find textures with
        // Object.values(material): a material instance carries its accessors as own ones too.
        std::vector<v8::Local<v8::ObjectTemplate>> slotTemplates{proto};
        if (name.ends_with("Material")) slotTemplates.push_back(ctor->InstanceTemplate());
        for (const auto& [path, settable, fixed] : properties) {
            if ((name.ends_with("NodeMaterial") && path.ends_with("Node")) ||
                (name == "Scene" && (path == "fogNode" || path == "backgroundNode"))) {
                auto* data = keep(new MethodData{this, path, {}});
                proto->SetAccessorProperty(str(isolate_, path),
                    v8::FunctionTemplate::New(isolate_, [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                        auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                        tn_handle_t h{};
                        if (!d->adapter->unwrap(info.This(), h)) return;
                        try {
                            // three's MRTNode: its named outputs, one engine graph node each, as a plain object.
                            if (d->name == "mrtNode") {
                                v8::Isolate* isolate = info.GetIsolate();
                                v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                                v8::Local<v8::Value> assigned;
                                const auto key = v8::Private::ForApi(isolate, str(isolate, "tn:mrt"));
                                if (!info.This()->GetPrivate(ctx, key).ToLocal(&assigned)) return;
                                if (!assigned->IsUndefined()) {
                                    info.GetReturnValue().Set(assigned);
                                    return;
                                }
                                const auto slots = tn::abi::mrtOutputs(h);
                                if (slots.empty()) {
                                    info.GetReturnValue().Set(v8::Null(isolate));
                                    return;
                                }
                                v8::Local<v8::Object> outputs = v8::Object::New(isolate);
                                for (const auto& [slot, node] : slots)
                                    outputs->Set(ctx, str(isolate, slot), d->adapter->tsl().wrap(node)).Check();
                                v8::Local<v8::Object> mrt = v8::Object::New(isolate);
                                mrt->Set(ctx, str(isolate, "isMRTNode"), v8::True(isolate)).Check();
                                mrt->Set(ctx, str(isolate, "outputs"), outputs).Check();
                                info.GetReturnValue().Set(mrt);
                                return;
                            }
                            const auto node = tn::abi::shaderNode(h, d->name);
                            info.GetReturnValue().Set(node ? v8::Local<v8::Value>(d->adapter->tsl().wrap(node))
                                                          : v8::Local<v8::Value>(v8::Null(info.GetIsolate())));
                        } catch (const std::exception& e) {
                            info.GetIsolate()->ThrowException(v8::Exception::TypeError(str(info.GetIsolate(), e.what())));
                        }
                    }, v8::External::New(isolate_, data)),
                    v8::FunctionTemplate::New(isolate_, [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                        auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                        tn_handle_t h{};
                        if (!d->adapter->unwrap(info.This(), h)) return;
                        v8::Isolate* isolate = info.GetIsolate();
                        v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                        // three's MRTNode: unwrap each named output and set its own slot path, as the browser
                        // facade does over the C ABI; a removed output clears its slot.
                        if (d->name == "mrtNode") {
                            const auto keyMrt = v8::Private::ForApi(isolate, str(isolate, "tn:mrt"));
                            std::vector<std::pair<std::string, engine::shader::graph::Node>> slots;
                            if (info.Length() != 1 || info[0]->IsNull()) {
                                try {
                                    tn::abi::setMrtOutputs(h, {});
                                    info.This()->DeletePrivate(ctx, keyMrt).Check();
                                } catch (const std::exception& e) {
                                    isolate->ThrowException(v8::Exception::TypeError(str(isolate, e.what())));
                                }
                                return;
                            }
                            v8::Local<v8::Value> outputsValue;
                            if (!info[0]->IsObject() || !info[0].As<v8::Object>()->Get(ctx, str(isolate, "outputs")).ToLocal(&outputsValue) ||
                                !outputsValue->IsObject()) {
                                isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_TSL_PROPERTY: mrtNode takes mrt()")));
                                return;
                            }
                            v8::Local<v8::Array> keys;
                            if (!outputsValue.As<v8::Object>()->GetOwnPropertyNames(ctx).ToLocal(&keys)) return;
                            for (uint32_t i = 0; i < keys->Length(); ++i) {
                                v8::Local<v8::Value> key, value;
                                engine::shader::graph::Node node;
                                if (!keys->Get(ctx, i).ToLocal(&key) || !outputsValue.As<v8::Object>()->Get(ctx, key).ToLocal(&value)) return;
                                v8::String::Utf8Value name(isolate, key);
                                // mrt() carries the pass's own slot markers; the scene pass draws those. A node under any
                                // name reaches the engine, which writes it to a render target's texture of that name.
                                v8::Local<v8::Value> marker;
                                if (value->IsObject() && value.As<v8::Object>()->Get(ctx, str(isolate, "isMRTSlot")).ToLocal(&marker) &&
                                    marker->IsTrue()) continue;
                                if (!d->adapter->tsl().unwrap(value, node)) {
                                    isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_TSL_PROPERTY: mrtNode output expected a node")));
                                    return;
                                }
                                slots.emplace_back(*name ? *name : "", node);
                            }
                            try {
                                tn::abi::setMrtOutputs(h, std::move(slots));
                                info.This()->SetPrivate(ctx, keyMrt, info[0]).Check();
                            } catch (const std::exception& e) {
                                isolate->ThrowException(v8::Exception::TypeError(str(isolate, e.what())));
                            }
                            return;
                        }
                        engine::shader::graph::Node node;
                        if (info.Length() != 1 || (!info[0]->IsNull() && !d->adapter->tsl().unwrap(info[0], node))) {
                            isolate->ThrowException(v8::Exception::TypeError(str(isolate, "TN_TSL_PROPERTY: expected a node or null")));
                            return;
                        }
                        try { tn::abi::setShaderNode(h, d->name, std::move(node)); }
                        catch (const tn::binding::Unsupported& e) {
                            info.GetIsolate()->ThrowException(v8::Exception::TypeError(str(info.GetIsolate(), e.reason)));
                        } catch (const std::exception& e) {
                            info.GetIsolate()->ThrowException(v8::Exception::TypeError(str(info.GetIsolate(), e.what())));
                        }
                    }, v8::External::New(isolate_, data)));
                continue;
            }
            auto* data = keep(new MethodData{this, path, {}});
            data->own = fixed && !settable;
            data->taken = path == "geometry" || path == "material";
            if (fixed && slots.count(path)) { data->slot = slots[path]; data->type = type; }
            else if (fixed || (name == "AnimationMixer" && path == "stats")) data->cache.Reset(isolate_, v8::Private::New(isolate_, str(isolate_, "tn:" + path)));
            // Keep the own enumerable material field, forwarding to the prototype
            // accessor so the shared facade can retain a caller-supplied plane array.
            const bool planeList = path == "clippingPlanes" && name.ends_with("Material");
            if (planeList) {
                ctor->InstanceTemplate()->SetAccessorProperty(str(isolate_, path),
                    v8::FunctionTemplate::New(isolate_, [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                        auto* isolate = info.GetIsolate();
                        v8::Local<v8::Value> value;
                        if (info.This()->Get(isolate->GetCurrentContext(), str(isolate, "__tnMaterialPlanes")).ToLocal(&value))
                            info.GetReturnValue().Set(value);
                    }),
                    v8::FunctionTemplate::New(isolate_, [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                        auto* isolate = info.GetIsolate();
                        if (info.This()->Set(isolate->GetCurrentContext(), str(isolate, "__tnMaterialPlanes"), info[0]).IsNothing()) return;
                    }));
            }
            for (v8::Local<v8::ObjectTemplate> on : slotTemplates) if (!planeList || on == proto)
            on->SetAccessorProperty(
                str(isolate_, planeList ? "__tnMaterialPlanes" : path),
                v8::FunctionTemplate::New(
                    isolate_,
                    [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                        auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                        v8::Isolate* isolate = info.GetIsolate();
                        v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                        v8::Local<v8::Object> self = info.This();
                        if (d->name == "stats" && d->cache.IsEmpty() == false) {
                            v8::Local<v8::Value> cached;
                            if (self->GetPrivate(ctx, d->cache.Get(isolate)).ToLocal(&cached) && !cached->IsUndefined()) {
                                info.GetReturnValue().Set(cached);
                                return;
                            }
                            tn_handle_t h{};
                            if (!d->adapter->unwrap(self, h)) return;
                            v8::Local<v8::Object> facade = v8::Object::New(isolate);
                            for (const char* group : {"actions", "bindings", "controlInterpolants"}) {
                                v8::Local<v8::Object> counts = v8::Object::New(isolate);
                                for (const char* field : {"total", "inUse"}) {
                                    v8::Local<v8::Array> data = v8::Array::New(isolate, 4);
                                    data->Set(ctx, 0, v8::External::New(isolate, d->adapter)).Check();
                                    data->Set(ctx, 1, self).Check();
                                    data->Set(ctx, 2, str(isolate, group)).Check();
                                    data->Set(ctx, 3, str(isolate, field)).Check();
                                    v8::Local<v8::Function> getter;
                                    if (!v8::Function::New(ctx,
                                        [](const v8::FunctionCallbackInfo<v8::Value>& args) {
                                            v8::Isolate* isolate = args.GetIsolate();
                                            v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                                            v8::Local<v8::Array> data = args.Data().As<v8::Array>();
                                            v8::Local<v8::Value> adapterValue, owner, group, field;
                                            if (!data->Get(ctx, 0).ToLocal(&adapterValue) || !data->Get(ctx, 1).ToLocal(&owner) ||
                                                !data->Get(ctx, 2).ToLocal(&group) || !data->Get(ctx, 3).ToLocal(&field) ||
                                                !adapterValue->IsExternal() || !owner->IsObject()) return;
                                            auto* adapter = static_cast<Adapter*>(adapterValue.As<v8::External>()->Value());
                                            tn_handle_t h{};
                                            if (!adapter->unwrap(owner.As<v8::Object>(), h)) return;
                                            tn_value_t result{};
                                            tn_diagnostic_t diagnostic{nullptr, 0};
                                            if (tn_get(h, "stats", &result, &diagnostic) != TN_OK) {
                                                throwStatus(isolate, diagnostic);
                                                return;
                                            }
                                            v8::Local<v8::Value> snapshot = fromValue(*adapter, result);
                                            v8::Local<v8::Object> snapshotObject, groupObject;
                                            v8::Local<v8::Value> groupValue, value;
                                            if (!snapshot->ToObject(ctx).ToLocal(&snapshotObject) ||
                                                !snapshotObject->Get(ctx, group).ToLocal(&groupValue) ||
                                                !groupValue->ToObject(ctx).ToLocal(&groupObject) ||
                                                !groupObject->Get(ctx, field).ToLocal(&value)) return;
                                            args.GetReturnValue().Set(value);
                                        }, data).ToLocal(&getter)) return;
                                    v8::PropertyDescriptor descriptor(getter, v8::Undefined(isolate));
                                    descriptor.set_enumerable(true);
                                    descriptor.set_configurable(true);
                                    if (!counts->DefineProperty(ctx, str(isolate, field), descriptor).FromMaybe(false)) return;
                                }
                                if (!facade->Set(ctx, str(isolate, group), counts).FromMaybe(false)) return;
                            }
                            self->SetPrivate(ctx, d->cache.Get(isolate), facade).Check();
                            info.GetReturnValue().Set(facade);
                            return;
                        }
                        // The slot belongs to this class's wrappers only: a getter borrowed onto another
                        // class's object (or a plain object inheriting from one) never reads or writes it.
                        tn_handle_t h{};
                        const bool owner = d->slot > 0 && d->adapter->unwrap(self, h) && h.type == d->type;
                        if (owner) {
                            v8::Local<v8::Data> cached = self->GetInternalField(d->slot);
                            if (cached->IsValue() && !cached.As<v8::Value>()->IsUndefined()) {
                                if (d->own) adopt(isolate, ctx, self, d->name, cached.As<v8::Value>());
                                info.GetReturnValue().Set(cached.As<v8::Value>());
                                return;
                            }
                        } else if (!d->cache.IsEmpty()) {
                            v8::Local<v8::Value> cached;
                            if (self->GetPrivate(ctx, d->cache.Get(isolate)).ToLocal(&cached) && !cached->IsUndefined()) {
                                info.GetReturnValue().Set(cached);
                                return;
                            }
                        }
                        if (!owner && !d->adapter->unwrap(self, h)) return;
                        tn_value_t result{};
                        tn_diagnostic_t diagnostic{nullptr, 0};
                        if (tn::abi::getValue(h, d->getter, d->name, &result, &diagnostic) != TN_OK) {
                            throwStatus(isolate, diagnostic);
                            return;
                        }
                        v8::Local<v8::Value> value = fromValue(*d->adapter, result);
                        if (d->taken) d->adapter->tookBy(value, h);
                        const bool kept = owner || (d->slot == 0 && !d->cache.IsEmpty());
                        if (kept) d->adapter->partOf(value, self, h);
                        if (owner) {
                            self->SetInternalField(d->slot, value);
                            if (d->own) adopt(isolate, ctx, self, d->name, value);
                        } else if (kept) self->SetPrivate(ctx, d->cache.Get(isolate), value).Check();
                        info.GetReturnValue().Set(value);
                    },
                    v8::External::New(isolate_, data)),
                settable ? v8::FunctionTemplate::New(
                               isolate_,
                               [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                                   auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                                   tn_handle_t h{};
                                   if (!d->adapter->unwrap(info.This(), h)) return;
                                   tn_diagnostic_t diagnostic{nullptr, 0};
                                   if (d->name == "blendColor" && d->adapter->math() && info.Length() == 1) {
                                       tn_value_t color{};
                                       if (d->adapter->math()->retainColor(info[0], color)) {
                                           if (color.kind != TN_VALUE_HANDLE) return; // JS view construction threw
                                           const auto status = tn_set(h, "blendColor", &color, &diagnostic);
                                           tn::abi::dropHandle(color.handle);
                                           if (status != TN_OK) throwStatus(info.GetIsolate(), diagnostic);
                                           return;
                                       }
                                   }
                                   if (info.Length() == 1 && info[0]->IsNumber()) {
                                       tn_value_t number{};
                                       number.kind = TN_VALUE_NUMBER;
                                       number.number = info[0].As<v8::Number>()->Value();
                                       if (tn::abi::setNumber(h, d->setter, d->name, number.number, &diagnostic) != TN_OK) throwStatus(info.GetIsolate(), diagnostic);
                                       return;
                                   }
                                   std::vector<tn_value_t> args;
                                   std::deque<std::string> texts;
                               std::deque<std::vector<tn_value_t>> values;
                                   std::vector<std::vector<double>> arrays;
                                   MathBridge::Stand stand(d->adapter->math());
                                   const bool converted = toValues(*d->adapter, info, args, texts, arrays, values, -1, &stand);
                                   const OwnershipNote note(*d->adapter, info, false);
                                   if (!converted || args.size() != 1 || tn_set(h, d->name.c_str(), &args[0], &diagnostic) != TN_OK) {
                                       throwStatus(info.GetIsolate(), diagnostic);
                                       return;
                                   }
                                   d->adapter->tookBy(info[0], h);
                               },
                               v8::External::New(isolate_, data))
                         : v8::Local<v8::FunctionTemplate>(),
                // three hides `id` (`Object.defineProperty(this, "id", { value })`), so a copy loop
                // never writes the getter-only field.
                path == "id" || planeList ? v8::DontEnum : v8::None);
        }
        // Dotted fields without a member object use a holder, including read-only texture.image
        // extents. Each accessor forwards its full path and preserves the binding's read/write access.
        std::map<std::string, std::vector<MethodData*>> holders;
        std::map<std::string, bool> holderPaths;
        for (const auto& [path, getter] : binding.getters) holderPaths[path] = false;
        for (const auto& [path, setter] : binding.setters) {
            (void)setter;
            holderPaths[path] = true;
        }
        for (const auto& [path, writable] : holderPaths) {
            const std::size_t dot = path.find('.');
            if (dot == std::string::npos) continue;
            const std::string head = path.substr(0, dot);
            if (binding.members.count(head) > 0 || binding.getters.count(head) > 0) continue;
            holders[head].push_back(keep(new MethodData{this, path, {}}));
            holders[head].back()->readable = binding.getters.count(path) > 0 || binding.members.count(path) > 0;
            holders[head].back()->writable = writable;
        }
        for (const auto& [head, paths] : holders) {
            auto* tails = keep(new std::vector<MethodData*>(paths));
            proto->SetAccessorProperty(str(isolate_, head), v8::FunctionTemplate::New(isolate_,
                [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                    v8::Isolate* isolate = info.GetIsolate();
                    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
                    const auto* tails = static_cast<std::vector<MethodData*>*>(info.Data().As<v8::External>()->Value());
                    v8::Local<v8::Object> holder = v8::Object::New(isolate);
                    holder->SetPrivate(ctx, v8::Private::ForApi(isolate, str(isolate, "tn:holder-owner")), info.This()).Check();
                    for (MethodData* tail : *tails) {
                        const std::string name = tail->name.substr(tail->name.find('.') + 1);
                        v8::Local<v8::Function> set;
                        if (tail->writable) set = v8::Function::New(ctx,
                            [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                                auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                                v8::Isolate* isolate = info.GetIsolate();
                                v8::Local<v8::Value> owner;
                                tn_handle_t h{};
                                if (!info.This()->GetPrivate(isolate->GetCurrentContext(),
                                        v8::Private::ForApi(isolate, str(isolate, "tn:holder-owner"))).ToLocal(&owner) ||
                                    !owner->IsObject() || !d->adapter->unwrap(owner.As<v8::Object>(), h)) return;
                                std::vector<tn_value_t> args;
                                std::deque<std::string> texts;
                                std::deque<std::vector<tn_value_t>> values;
                                std::vector<std::vector<double>> arrays;
                                tn_diagnostic_t diagnostic{nullptr, 0};
                                MathBridge::Stand stand(d->adapter->math());
                                if (!toValues(*d->adapter, info, args, texts, arrays, values, -1, &stand) || args.size() != 1 ||
                                    tn_set(h, d->name.c_str(), &args[0], &diagnostic) != TN_OK)
                                    throwStatus(isolate, diagnostic);
                            }, v8::External::New(isolate, tail)).ToLocalChecked();
                        // A tail the binding also reads (`morphAttributes.position`) reads back through the
                        // holder too, so the holder is three's whole plain object.
                        v8::Local<v8::Function> get;
                        if (tail->readable)
                            get = v8::Function::New(ctx,
                                [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                                    auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                                    v8::Isolate* isolate = info.GetIsolate();
                                    v8::Local<v8::Value> owner;
                                    tn_handle_t h{};
                                    if (!info.This()->GetPrivate(isolate->GetCurrentContext(),
                                            v8::Private::ForApi(isolate, str(isolate, "tn:holder-owner"))).ToLocal(&owner) ||
                                        !owner->IsObject() || !d->adapter->unwrap(owner.As<v8::Object>(), h)) return;
                                    tn_value_t result{};
                                    tn_diagnostic_t diagnostic{nullptr, 0};
                                    if (tn_get(h, d->name.c_str(), &result, &diagnostic) != TN_OK) {
                                        throwStatus(isolate, diagnostic);
                                        return;
                                    }
                                    info.GetReturnValue().Set(fromValue(*d->adapter, result));
                                }, v8::External::New(isolate, tail)).ToLocalChecked();
                        holder->SetAccessorProperty(str(isolate, name), get, set);
                    }
                    info.GetReturnValue().Set(holder);
                }, v8::External::New(isolate_, tails)));
        }
        if (!binding.events.empty() || name == "EventDispatcher") {
            if (listenersKey_.IsEmpty()) listenersKey_.Reset(isolate_, v8::Private::New(isolate_, str(isolate_, "tn:listeners")));
            for (const char* method : {"addEventListener", "removeEventListener", "hasEventListener", "dispatchEvent"}) {
                auto* data = keep(new MethodData{this, method, {}});
                data->cls = name;
                proto->Set(str(isolate_, method), v8::FunctionTemplate::New(isolate_, &Adapter::eventListener,
                                                                            v8::External::New(isolate_, data)));
            }
        }
        // A setter with no getter (three's write-only `texture.needsUpdate`) is still a property:
        // without an accessor the write lands on a plain JS property and never reaches the engine.
        for (const auto& [path, setter] : binding.setters) {
            (void)setter;
            if (path.find('.') != std::string::npos || binding.getters.count(path) > 0 || binding.members.count(path) > 0)
                continue;
            proto->SetAccessorProperty(str(isolate_, path), v8::Local<v8::FunctionTemplate>(), v8::FunctionTemplate::New(isolate_,
                [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                    auto* d = static_cast<MethodData*>(info.Data().As<v8::External>()->Value());
                    tn_handle_t h{};
                    if (!d->adapter->unwrap(info.This(), h)) return;
                    std::vector<tn_value_t> args;
                    std::deque<std::string> texts;
                    std::deque<std::vector<tn_value_t>> values;
                    std::vector<std::vector<double>> arrays;
                    tn_diagnostic_t diagnostic{nullptr, 0};
                    MathBridge::Stand stand(d->adapter->math());
                    if (!toValues(*d->adapter, info, args, texts, arrays, values, -1, &stand) || args.size() != 1 ||
                        tn_set(h, d->name.c_str(), &args[0], &diagnostic) != TN_OK)
                        throwStatus(info.GetIsolate(), diagnostic);
                }, v8::External::New(isolate_, keep(new MethodData{this, path, {}}))),
                // three's write-only fields are class accessors, which `for...in` skips: a copy loop
                // would write `undefined` back through the setter.
                v8::DontEnum);
        }
        for (const auto& [name, set] : binding.callbacks) {
            (void)set;
            if (callbackKeys_.find(name) == callbackKeys_.end())
                callbackKeys_[name].Reset(isolate_, v8::Private::New(isolate_, str(isolate_, "tn:callback:" + name)));
            auto* data = keep(new MethodData{this, name, {}});
            proto->SetAccessorProperty(str(isolate_, name),
                                       v8::FunctionTemplate::New(isolate_, &Adapter::getCallback, v8::External::New(isolate_, data)),
                                       v8::FunctionTemplate::New(isolate_, &Adapter::setCallback, v8::External::New(isolate_, data)));
        }
        classes_[type].Reset(isolate_, ctor);
        target->Set(context, str(isolate_, name), ctor->GetFunction(context).ToLocalChecked()).Check();
    }
    // three's scalar constants the engine binds: plain values
    // beside the classes, read as globals the way the classes are. The values are three r185's
    // (ThreeConstants.h, proven bit-exact by the mathutils reference test); this only wires them.
    for (const auto& c : tn::engine::kThreeConstants) {
        v8::Local<v8::Value> val = c.text != nullptr
            ? v8::Local<v8::Value>(str(isolate_, c.text))
            : v8::Local<v8::Value>(v8::Number::New(isolate_, c.number));
        target->Set(context, str(isolate_, c.name), val).Check();
    }
    // PropertyBinding is a registry class; its statics and three's console function are the shared
    // facade (three-native/src/property-binding.ts), as on the Wasm back end.
    // Every attribute class answers `array` with its typed array view (see arrayView), one per
    // attribute while the wrapper lives, so `attribute.array === attribute.array` as in three.
    for (const auto& [name, binding] : registry()) {
        if (!isAttributeClass(name)) continue;
        const auto cls = classes_.find(tn_type_id(name.c_str()));
        if (cls == classes_.end()) continue;
        v8::Local<v8::Value> prototype;
        if (!cls->second.Get(isolate_)->GetFunction(context).ToLocalChecked()->Get(context, str(isolate_, "prototype")).ToLocal(&prototype) ||
            !prototype->IsObject())
            continue;
        // `__view` is the same array for core-three.mjs, which tells the store what it writes (`__itemWrites`,
        // `__syncSource`). A game that reads `array` can write anywhere, so its next `needsUpdate` counts as a write.
        const auto method = [&](v8::FunctionCallback callback) {
            return v8::Function::New(context, callback, v8::External::New(isolate_, this)).ToLocalChecked();
        };
        prototype.As<v8::Object>()->SetAccessorProperty(str(isolate_, "array"), method(&attributeArray<true>));
        prototype.As<v8::Object>()->SetAccessorProperty(str(isolate_, "__view"), method(&attributeArray<false>), {}, v8::DontEnum);
        prototype.As<v8::Object>()->SetAccessorProperty(str(isolate_, "__itemWrites"), method(&attributeItemWrites), {}, v8::DontEnum);
        prototype.As<v8::Object>()->DefineOwnProperty(context, str(isolate_, "__syncSource"), method(&attributeSyncSource), v8::DontEnum).Check();
    }
    // Keep array mutations and the renderer's range clearing on the same native store.
    const char* rangesSource = R"JS((prototype, texture) => {
        const read = Object.getOwnPropertyDescriptor(prototype, "updateRanges").get;
        const add = prototype.addUpdateRange, clear = prototype.clearUpdateRanges;
        const states = new WeakMap();

        Object.defineProperty(prototype, "updateRanges", { configurable: true, get() {
            if (states.has(this)) return states.get(this);
            const owner = this, target = [];
            let snapshot;
            // Clearing then re-adding identical values must still detach the old records.
            let generation = texture && owner.__tnRangeGeneration;
            const refresh = () => {
                const epoch = texture && owner.__tnRangeGeneration;
                if (epoch !== generation) {
                    generation = epoch;
                    snapshot = undefined;
                }
                const current = read.call(owner);
                if (current !== snapshot) {
                    const next = JSON.parse(current);
                    // A texture append preserves earlier entries and edits waiting for needsUpdate.
                    if (texture && snapshot !== undefined) {
                        const previous = JSON.parse(snapshot);
                        for (const [index, record] of next.entries()) {
                            const old = previous[index];
                            if (old && old.start === record.start && old.count === record.count)
                                next[index] = target[index];
                        }
                    }
                    target.splice(0, target.length, ...next);
                    snapshot = current;
                }
            };
            const validate = (ranges) => {
                for (const range of ranges) {
                    if (!range || !Number.isSafeInteger(range.start) || range.start < 0 ||
                        !Number.isSafeInteger(range.count) || range.count < 0)
                        throw new TypeError("TN_NATIVE_UNSUPPORTED updateRanges: expected nonnegative integer start and count");
                }
            };
            const write = () => {
                validate(target);
                clear.call(owner);
                for (const range of target) add.call(owner, range.start, range.count);
                generation = texture && owner.__tnRangeGeneration;
                snapshot = read.call(owner);
            };
            const mutators = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);
            const proxy = new Proxy(target, {
                get(array, key, receiver) {
                    refresh();
                    if (mutators.has(key)) return function() {
                        "use strict";
                        if (this !== proxy) return Array.prototype[key].apply(this, arguments);
                        refresh();
                        if (texture && key === "push") {
                            validate(arguments);
                            for (const range of arguments) add.call(owner, range.start, range.count);
                            snapshot = JSON.stringify([...JSON.parse(snapshot), ...arguments], ["count", "start"]);
                            return array.push(...arguments);
                        }
                        const previous = array.slice();
                        try {
                            const result = Array.prototype[key].apply(array, arguments);
                            write();
                            return result === array ? proxy : result;
                        } catch (error) { array.splice(0, array.length, ...previous); throw error; }
                    };
                    return Reflect.get(array, key, receiver);
                },
                set(array, key, value) {
                    refresh();
                    const previous = array.slice();
                    try { Reflect.set(array, key, value); write(); return true; }
                    catch (error) { array.splice(0, array.length, ...previous); throw error; }
                },
                has(array, key) { refresh(); return Reflect.has(array, key); },
                ownKeys(array) { refresh(); return Reflect.ownKeys(array); },
                getOwnPropertyDescriptor(array, key) { refresh(); return Reflect.getOwnPropertyDescriptor(array, key); }
            });
            // A range record is an ordinary JS object; copy edits before needsUpdate publishes it.
            const update = Object.getOwnPropertyDescriptor(prototype, "needsUpdate").set;
            Object.defineProperty(owner, "needsUpdate", { configurable: true, set(value) {
                if (value === true) {
                    refresh();
                    if (!texture || JSON.stringify(target, ["count", "start"]) !== snapshot) write();
                }
                update.call(owner, value);
            } });
            states.set(owner, proxy);
            return proxy;
        } });
        // Each texture method enters its native implementation once, without replaying earlier adds.
        if (texture) return;
        prototype.addUpdateRange = function(start, count) {
            this.updateRanges.push({ start, count });
        };
    })JS";
    v8::Local<v8::Value> rangesFactory;
    if (!v8::Script::Compile(context, str(isolate_, rangesSource)).ToLocalChecked()->Run(context).ToLocal(&rangesFactory))
        throw std::runtime_error("TN_NATIVE_UPDATE_RANGES: cannot install array binding");
    for (const auto& [name, binding] : registry()) {
        const bool texture = name.ends_with("Texture") && binding.getters.count("updateRanges") != 0;
        if (!texture && !isAttributeClass(name)) continue;
        const auto cls = classes_.find(tn_type_id(name.c_str()));
        if (cls == classes_.end()) continue;
        v8::Local<v8::Value> prototype;
        if (!cls->second.Get(isolate_)->GetFunction(context).ToLocalChecked()->Get(context, str(isolate_, "prototype")).ToLocal(&prototype))
            throw std::runtime_error("TN_NATIVE_UPDATE_RANGES: prototype missing for " + name);
        v8::Local<v8::Value> args[] = {prototype, v8::Boolean::New(isolate_, texture)};
        v8::Local<v8::Value> installed;
        if (!rangesFactory.As<v8::Function>()->Call(context, target, 2, args).ToLocal(&installed))
            throw std::runtime_error("TN_NATIVE_UPDATE_RANGES: cannot bind array for " + name);
    }
    // three's Object3D.raycast(raycaster, intersects): push this object's own hits (no recursion) onto the
    // caller's array. The engine answers them through Raycaster.intersectObject, which runs the object's
    // native raycast; a Group answers none. Core's picking calls it for every object it has no tree for.
    const char* raycastSource = R"JS((prototype) => {
        prototype.raycast = function(raycaster, intersects) {
            for (const hit of raycaster.intersectObject(this, false)) intersects.push(hit);
        };
    })JS";
    v8::Local<v8::Value> raycastFactory;
    if (!v8::Script::Compile(context, str(isolate_, raycastSource)).ToLocalChecked()->Run(context).ToLocal(&raycastFactory))
        throw std::runtime_error("TN_NATIVE_RAYCAST: cannot install Object3D.raycast");
    for (const auto& [name, binding] : registry()) {
        if (!binding.methods.count("worldToLocal") || binding.methods.count("raycast")) continue;
        const auto cls = classes_.find(tn_type_id(name.c_str()));
        if (cls == classes_.end()) continue;
        v8::Local<v8::Value> prototype;
        if (!cls->second.Get(isolate_)->GetFunction(context).ToLocalChecked()->Get(context, str(isolate_, "prototype")).ToLocal(&prototype) ||
            !prototype->IsObject())
            continue;
        v8::Local<v8::Value> installed;
        if (!raycastFactory.As<v8::Function>()->Call(context, target, 1, &prototype).ToLocal(&installed))
            throw std::runtime_error("TN_NATIVE_RAYCAST: cannot bind Object3D.raycast");
    }
    // PRD-898 J6: the web back end's __tnAnimationTick (three-native/src/browser-backend.ts), same JS contract:
    // core hands it a frame's rigs and a Float64Array of 3 doubles a rig, and it runs them in one tn_anim_tick.
    // Without it, core keeps one JS loop per rig, which is the per-rig crossing cost the batch removes.
    target->Set(context, str(isolate_, "__tnAnimationTick"), v8::Function::New(context,
        [](const v8::FunctionCallbackInfo<v8::Value>& info) {
            v8::Isolate* isolate = info.GetIsolate();
            Adapter& a = *static_cast<Adapter*>(info.Data().As<v8::External>()->Value());
            const auto fail = [isolate](const char* message) {
                isolate->ThrowException(v8::Exception::TypeError(str(isolate, message)));
            };
            if (info.Length() < 2 || !info[0]->IsArray() || !info[1]->IsFloat64Array())
                return fail("TN_ANIM_ARGUMENT: __tnAnimationTick(rigs: array, status: Float64Array)");
            const auto rigs = info[0].As<v8::Array>();
            const uint32_t count = rigs->Length();
            if (count == 0) return;
            const auto out = info[1].As<v8::Float64Array>();
            if (out->Length() < size_t{count} * 3) return fail("TN_ANIM_ARGUMENT: status holds fewer than 3 doubles a rig");
            const auto ctx = isolate->GetCurrentContext();
            const auto key = [isolate](const char* name) {
                return v8::String::NewFromUtf8(isolate, name, v8::NewStringType::kInternalized).ToLocalChecked();
            };
            const v8::Local<v8::String> kMixer = key("mixer"), kAction = key("action"), kRoot = key("strideRoot"),
                                        kDt = key("dt"), kElapsed = key("elapsed"), kSpeed = key("clipGroundSpeed"),
                                        kRate = key("lastRate"), kSync = key("strideSync"), kStep = key("step"),
                                        kReset = key("reset");
            a.animHandles_.resize(size_t{count} * 3);
            a.animValues_.resize(size_t{count} * TN_ANIM_RIG_VALUES);
            for (uint32_t i = 0; i < count; ++i) {
                v8::Local<v8::Value> entry, mixer, action, root, dt, elapsed, speed, rate, sync, step, reset;
                if (!rigs->Get(ctx, i).ToLocal(&entry)) return;
                if (!entry->IsObject()) return fail("TN_ANIM_ARGUMENT: a rig is not an object");
                const auto rig = entry.As<v8::Object>();
                if (!rig->Get(ctx, kMixer).ToLocal(&mixer) || !rig->Get(ctx, kAction).ToLocal(&action) ||
                    !rig->Get(ctx, kRoot).ToLocal(&root) || !rig->Get(ctx, kDt).ToLocal(&dt) ||
                    !rig->Get(ctx, kElapsed).ToLocal(&elapsed) || !rig->Get(ctx, kSpeed).ToLocal(&speed) ||
                    !rig->Get(ctx, kRate).ToLocal(&rate) || !rig->Get(ctx, kSync).ToLocal(&sync) ||
                    !rig->Get(ctx, kStep).ToLocal(&step) || !rig->Get(ctx, kReset).ToLocal(&reset))
                    return;
                tn_handle_t* trio = a.animHandles_.data() + size_t{i} * 3;
                if (!a.unwrap(mixer, trio[TN_ANIM_MIXER])) return fail("TN_ANIM_MIXER_INVALID: rig.mixer is not an engine object");
                // A missing action or body repeats the mixer's handle; the flags say which slots are real.
                const bool hasAction = !action->IsNullOrUndefined(), hasRoot = !root->IsNullOrUndefined();
                trio[TN_ANIM_ACTION] = trio[TN_ANIM_MIXER];
                trio[TN_ANIM_STRIDE_ROOT] = trio[TN_ANIM_MIXER];
                if (hasAction && !a.unwrap(action, trio[TN_ANIM_ACTION]))
                    return fail("TN_ANIM_ACTION_INVALID: rig.action is not an engine object");
                if (hasRoot && !a.unwrap(root, trio[TN_ANIM_STRIDE_ROOT]))
                    return fail("TN_ANIM_STRIDE_ROOT_INVALID: rig.strideRoot is not an engine object");
                double* values = a.animValues_.data() + size_t{i} * TN_ANIM_RIG_VALUES;
                values[0] = dt->NumberValue(ctx).FromMaybe(0.0);
                values[1] = elapsed->NumberValue(ctx).FromMaybe(0.0);
                values[2] = speed->NumberValue(ctx).FromMaybe(0.0);
                values[3] = rate->NumberValue(ctx).FromMaybe(0.0);
                values[4] = double((sync->BooleanValue(isolate) ? TN_ANIM_RIG_STRIDE_SYNC : 0u) |
                                   (hasAction ? TN_ANIM_RIG_ACTION : 0u) | (hasRoot ? TN_ANIM_RIG_BODY : 0u) |
                                   (step->BooleanValue(isolate) ? TN_ANIM_RIG_STEP : 0u) |
                                   (reset->BooleanValue(isolate) ? TN_ANIM_RIG_RESET : 0u));
            }
            auto* status = reinterpret_cast<double*>(static_cast<char*>(out->Buffer()->Data()) + out->ByteOffset());
            tn::abi::noteCrossing("tn_anim_tick");
            tn_diagnostic_t diagnostic{nullptr, 0};
            if (tn_anim_tick(a.context(), a.animHandles_.data(), a.animValues_.data(), count, status, &diagnostic) != TN_OK)
                throwStatus(isolate, diagnostic);
        },
        v8::External::New(isolate_, this)).ToLocalChecked()).Check();
    // The web back end's __tnAnimationPose, same JS contract: core's `poseMixers` hands it a crowd whose clip times
    // the game owns. False when a mixer is not this engine's, so that core poses the crowd with its own methods.
    target->Set(context, str(isolate_, "__tnAnimationPose"), v8::Function::New(context,
        [](const v8::FunctionCallbackInfo<v8::Value>& info) {
            v8::Isolate* isolate = info.GetIsolate();
            Adapter& a = *static_cast<Adapter*>(info.Data().As<v8::External>()->Value());
            if (info.Length() < 2 || !info[0]->IsArray() || !info[1]->IsNumber()) {
                isolate->ThrowException(v8::Exception::TypeError(
                    str(isolate, "TN_ANIM_ARGUMENT: __tnAnimationPose(mixers: array, delta: number)")));
                return;
            }
            const auto mixers = info[0].As<v8::Array>();
            const uint32_t count = mixers->Length();
            a.animHandles_.resize(count);
            for (uint32_t i = 0; i < count; ++i) {
                v8::Local<v8::Value> mixer;
                if (!mixers->Get(isolate->GetCurrentContext(), i).ToLocal(&mixer)) return;
                if (!a.unwrap(mixer, a.animHandles_[i])) return info.GetReturnValue().Set(false);
            }
            if (count != 0) {
                tn::abi::noteCrossing("tn_anim_pose");
                tn_diagnostic_t diagnostic{nullptr, 0};
                if (tn_anim_pose(a.context(), a.animHandles_.data(), count, info[1].As<v8::Number>()->Value(), &diagnostic) != TN_OK)
                    return throwStatus(isolate, diagnostic);
            }
            info.GetReturnValue().Set(true);
        },
        v8::External::New(isolate_, this)).ToLocalChecked()).Check();
    // Last, so the math classes replace the native ones as globals.
    if (jsMath_) {
        if (!math_) math_ = std::make_unique<MathBridge>(isolate_, context_);
        std::string error;
        if (!math_->install(context, target, error)) throw std::runtime_error(error);
    }
}

}  // namespace tn::adapters::v8adapter
