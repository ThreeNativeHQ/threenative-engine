#include "tsl.h"
#include "engine/abi/abi_internal.h"
#include "engine/abi/tsl_call.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <limits>
#include <stdexcept>
#include <utility>

namespace tn::adapters::v8adapter {
namespace g = engine::shader::graph;
using engine::shader::Type;

struct Tsl::Wrapper {
    Tsl* owner;
    g::Node node;
    g::Storage storage;
    abi::TslArg attribute;  // storage(attribute, ...): the engine BufferAttribute it reads
    std::string elementType;  // and the element type it was declared with
    v8::Global<v8::Object> object;
};
struct Tsl::Call {
    Tsl* owner;
    std::string name;
    bool method;
};

namespace {
struct JsFailure {}; // A callback/property getter already threw; preserve its JS exception.

v8::Local<v8::String> str(v8::Isolate* isolate, const std::string& text) {
    return v8::String::NewFromUtf8(isolate, text.c_str()).ToLocalChecked();
}
std::string text(v8::Isolate* isolate, v8::Local<v8::Value> value) {
    if (!value->IsString())
        throw std::runtime_error("expected a string");
    v8::String::Utf8Value utf8(isolate, value);
    return std::string(*utf8, utf8.length());
}
double number(v8::Local<v8::Value> value) {
    if (!value->IsNumber() || !std::isfinite(value.As<v8::Number>()->Value()))
        throw std::runtime_error("expected a finite number");
    return value.As<v8::Number>()->Value();
}
int32_t count(v8::Local<v8::Value> value) {
    const double n = number(value);
    if (n < 0 || n > std::numeric_limits<int32_t>::max() || n != std::floor(n))
        throw std::runtime_error("expected a nonnegative i32 count");
    return static_cast<int32_t>(n);
}
Type type(const std::string& name) {
    if (name == "float")
        return Type::f32();
    if (name == "int")
        return Type::i32();
    if (name == "uint")
        return Type::u32();
    if (name == "vec2")
        return Type::vec(2);
    if (name == "vec3")
        return Type::vec(3);
    if (name == "vec4")
        return Type::vec(4);
    for (int lanes = 2; lanes <= 4; ++lanes) {
        if (name == "uvec" + std::to_string(lanes)) return Type::vec(lanes, Type::Scalar::U32);
        if (name == "ivec" + std::to_string(lanes)) return Type::vec(lanes, Type::Scalar::I32);
    }
    if (name == "mat3")
        return Type::mat(3, 3);
    if (name == "mat4")
        return Type::mat(4, 4);
    throw std::runtime_error("unsupported TSL type: " + name);
}
v8::Local<v8::Function> callback(v8::Local<v8::Value> value) {
    if (!value->IsFunction())
        throw std::runtime_error("expected a callback");
    return value.As<v8::Function>();
}
} // namespace

Tsl::Tsl(v8::Isolate* isolate) : isolate_(isolate) {}

Tsl::~Tsl() {
    v8::HandleScope scope(isolate_);
    for (Wrapper* w : wrappers_) {
        w->object.Get(isolate_)->SetInternalField(1, v8::External::New(isolate_, nullptr));
        w->object.Reset();
        delete w;
    }
}

Tsl::Wrapper* Tsl::wrapper(v8::Local<v8::Value> value) const {
    if (!value->IsObject())
        return nullptr;
    const auto object = value.As<v8::Object>();
    if (object->InternalFieldCount() != 2) {
        // three's TempNode (temp-node.ts) answers the engine node its setup() built under this symbol,
        // so a game node is an operand and a receiver like the node it stands for.
        v8::Local<v8::Value> node;
        const auto key = v8::Symbol::For(isolate_, str(isolate_, "threenative.tslNode"));
        if (!object->Get(isolate_->GetCurrentContext(), key).ToLocal(&node))
            throw JsFailure{};
        return node->IsObject() && node.As<v8::Object>()->InternalFieldCount() == 2 ? wrapper(node) : nullptr;
    }
    const auto tag = object->GetInternalField(0);
    const auto handle = object->GetInternalField(1);
    if (!tag->IsValue() || !tag.As<v8::Value>()->IsExternal() || tag.As<v8::External>()->Value() != this ||
        !handle->IsValue() || !handle.As<v8::Value>()->IsExternal())
        return nullptr;
    return static_cast<Wrapper*>(handle.As<v8::External>()->Value());
}

bool Tsl::unwrap(v8::Local<v8::Value> value, g::Node& node) const {
    Wrapper* w = wrapper(value);
    if (!w || !w->node)
        return false;
    node = w->node;
    return true;
}

g::Node Tsl::input(v8::Local<v8::Value> value) const {
    if (value->IsNumber())
        return g::float_(number(value));
    Wrapper* w = wrapper(value);
    if (!w || !w->node)
        throw std::runtime_error("expected a TSL node or number");
    return w->node->kind == g::Kind::Var ? g::Var{w->node, w->node->type}.read() : w->node;
}

abi::TslArg Tsl::argument(const std::string& name, int index, int count, v8::Local<v8::Value> value) const {
    const auto ctx = isolate_->GetCurrentContext();
    Wrapper* w = wrapper(value);
    // A texture names its map by the object's `name`; textureLoad also takes a texture node or an engine texture.
    const bool texture = index == 0 && (name == "texture" || name == "textureValue");
    const bool textureLoad = index == 0 && (name == "textureLoad" || name == "textureSize");
    if (w && !texture && (w->node || !textureLoad)) return abi::TslArg::of(w->node);
    // pmremTexture prefilters the texture object itself and texture3D samples it, and storage reads the attribute's buffer, not a map the material
    // names; reflector takes its target and virtual camera.
    if ((index == 0 &&
         (name == "pmremTexture" || name == "texture3D" || name == "cubeTexture" || name == "storageTexture" || name == "textureStore" || name == "storage" || name == "lightShadowMatrix")) ||
        name == "lights" || (index < 2 && (name == "reflector" || name == "__rtt"))) {
        tn_handle_t handle{};
        const binding::Object* object = engineObject && engineObject(value, handle) ? abi::objectOf(handle) : nullptr;
        if (object == nullptr) throw std::runtime_error(name + " needs an engine object as argument " + std::to_string(index));
        return abi::TslArg::objectOf(object->cls, object->ptr);
    }
    // A texture node's `.value = target.texture` swaps the engine Texture the node samples (the exposure meter's
    // result and history). Anything but an engine object stays `other`, which the ABI refuses by name.
    if (index == 0 && name == "textureValue") {
        tn_handle_t handle{};
        const binding::Object* object = engineObject && engineObject(value, handle) ? abi::objectOf(handle) : nullptr;
        return object != nullptr ? abi::TslArg::objectOf(object->cls, object->ptr) : abi::TslArg::other();
    }
    if (value->IsNumber()) return abi::TslArg::of(value.As<v8::Number>()->Value());
    // setSampler(false) on a storage texture: its flag crosses as 0 or 1.
    if (name == "setSampler" && value->IsBoolean()) return abi::TslArg::of(value->BooleanValue(isolate_) ? 1.0 : 0.0);
    if (value->IsString()) return abi::TslArg::of(text(isolate_, value));
    if (!value->IsObject()) return abi::TslArg::other();
    const auto object = value.As<v8::Object>();
    // three's `.compute(count, [size])`: a one-element array is the 1D workgroup size, the number the ABI takes.
    if (name == "compute" && index == 1 && value->IsArray()) {
        const auto list = value.As<v8::Array>();
        v8::Local<v8::Value> only;
        if (list->Length() == 1 && list->Get(ctx, 0).ToLocal(&only) && only->IsNumber())
            return abi::TslArg::of(only.As<v8::Number>()->Value());
    }
    // texture(engineTexture, uv) samples that texture itself (textureLoad loads from it); a plain object names a material map.
    if (texture || textureLoad) {
        tn_handle_t handle{};
        const binding::Object* object = engineObject && engineObject(value, handle) ? abi::objectOf(handle) : nullptr;
        if (object != nullptr) return abi::TslArg::objectOf(object->cls, object->ptr);
    }
    if (texture || textureLoad) {
        v8::Local<v8::Value> label;
        if (!object->Get(ctx, str(isolate_, "name")).ToLocal(&label)) throw JsFailure{};
        return abi::TslArg::named(text(isolate_, label));
    }
    if (name == "color" && count == 1) {
        double components[3];
        for (int i = 0; i < 3; ++i) {
            v8::Local<v8::Value> component;
            if (!object->Get(ctx, str(isolate_, std::string(1, "rgb"[i]))).ToLocal(&component)) throw JsFailure{};
            components[i] = number(component);
        }
        return abi::TslArg::rgbOf(components[0], components[1], components[2]);
    }
    // A three VectorN or Color as an operand is its constant, as TSL's nodeObject makes of it.
    const auto lane = [&](const char* key, double& out) {
        v8::Local<v8::Value> component;
        if (!object->Get(ctx, str(isolate_, key)).ToLocal(&component)) throw JsFailure{};
        if (!component->IsNumber()) return false;
        out = component.As<v8::Number>()->Value();
        return true;
    };
    double lanes[4];
    if (lane("x", lanes[0]) && lane("y", lanes[1])) {
        uint8_t count = 2;
        if (lane("z", lanes[2])) count = lane("w", lanes[3]) ? 4 : 3;
        return abi::TslArg::vectorOf(count, lanes);
    }
    if (lane("r", lanes[0]) && lane("g", lanes[1]) && lane("b", lanes[2]))
        return abi::TslArg::rgbOf(lanes[0], lanes[1], lanes[2]);
    return abi::TslArg::other();
}

void Tsl::setNode(Wrapper* w, g::Node node) {
    if (const auto it = byNode_.find(w->node.get()); it != byNode_.end() && it->second == w) byNode_.erase(it);
    w->node = std::move(node);
    if (w->node) byNode_.try_emplace(w->node.get(), w);
}

v8::Local<v8::Object> Tsl::wrap(g::Node node) {
    if (const auto it = byNode_.find(node.get()); it != byNode_.end()) return it->second->object.Get(isolate_);
    const auto object = nodeTemplate_.Get(isolate_)->InstanceTemplate()->NewInstance(isolate_->GetCurrentContext()).ToLocalChecked();
    auto* w = new Wrapper{this, {}, {}, {}};
    setNode(w, std::move(node));
    object->SetInternalField(0, v8::External::New(isolate_, this));
    object->SetInternalField(1, v8::External::New(isolate_, w));
    w->object.Reset(isolate_, object);
    // three's ComputeNode flag, which a game (GPUParticles3D) checks before queueing the kernel.
    if (w->node && w->node->kind == g::Kind::Compute)
        object->Set(isolate_->GetCurrentContext(), str(isolate_, "isComputeNode"), v8::True(isolate_)).Check();
    wrappers_.insert(w);
    w->object.SetWeak(
        w,
        [](const v8::WeakCallbackInfo<Wrapper>& info) {
            Wrapper* w = info.GetParameter();
            w->owner->setNode(w, {});
            w->owner->wrappers_.erase(w);
            w->object.Reset();
            delete w;
        },
        v8::WeakCallbackType::kParameter);
    return object;
}

g::Node Tsl::capture(v8::Local<v8::Function> callback, v8::Local<v8::Value> argument, bool fn) {
    g::Node node;
    scopes_.call("scope:open", nullptr, fn ? std::vector<abi::TslArg>{abi::TslArg::of(std::string("Fn"))} : std::vector<abi::TslArg>{}, node);
    v8::Local<v8::Value> result;
    const auto ctx = isolate_->GetCurrentContext();
    const bool ok =
        callback
            ->Call(ctx, v8::Undefined(isolate_), argument.IsEmpty() ? 0 : 1, argument.IsEmpty() ? nullptr : &argument)
            .ToLocal(&result);
    std::vector<abi::TslArg> returned;
    if (ok && !result->IsUndefined()) returned.push_back(this->argument("scope:close", 0, 1, result));
    scopes_.call("scope:close", nullptr, returned, node);
    if (!ok)
        throw JsFailure{};
    return node;
}

v8::Local<v8::FunctionTemplate> Tsl::function(v8::Local<v8::Context> context, const char* name, bool method) {
    auto data = std::make_unique<Call>(Call{this, name, method});
    const auto fn = v8::FunctionTemplate::New(isolate_, dispatch, v8::External::New(isolate_, data.get()));
    fn->SetClassName(str(isolate_, name));
    calls_.push_back(std::move(data));
    return fn;
}

void Tsl::dispatch(const v8::FunctionCallbackInfo<v8::Value>& info) {
    const auto* call = static_cast<Call*>(info.Data().As<v8::External>()->Value());
    try {
        call->owner->call(*call, info);
    } catch (const JsFailure&) {
        // The original JS exception is still pending.
    } catch (const std::exception& error) {
        info.GetIsolate()->ThrowException(
            v8::Exception::TypeError(str(info.GetIsolate(), "TN_TSL " + call->name + ": " + error.what())));
    }
}

void Tsl::call(const Call& call, const v8::FunctionCallbackInfo<v8::Value>& info) {
    const std::string& name = call.name;
    const auto ctx = isolate_->GetCurrentContext();
    const auto arity = [&](int n) {
        if (info.Length() != n)
            throw std::runtime_error("expected " + std::to_string(n) + " arguments");
    };
    Wrapper* self = call.method ? wrapper(info.This()) : nullptr;
    if (call.method && !self)
        throw std::runtime_error("invalid TSL receiver");
    const auto arg = [&](int i) { return input(info[i]); };
    const auto lhs = [&] { return call.method ? input(info.This()) : arg(0); };
    const auto rhs = [&] { return arg(call.method ? 0 : 1); };
    const auto result = [&](g::Node node) { info.GetReturnValue().Set(wrap(std::move(node))); };

    if (name == "setName") {
        arity(1);
        const std::string label = text(isolate_, info[0]);
        if (label.empty())
            throw std::runtime_error("empty name");
        if (!self->node)
            self->storage.name = label;
        else if (self->node->kind == g::Kind::Uniform)
            setNode(self, g::uniform(label, self->node->type, self->node->values));
        else if (self->node->kind == g::Kind::Compute)  // a compute node's label names it in a refusal
            setNode(self, g::computeNode(self->node->args[0], self->node->bits, self->node->width, label));
        else
            throw std::runtime_error("setName requires a uniform, a compute node or a storage buffer");
        info.GetReturnValue().Set(info.This());
        return;
    }
    if (name == "element" && !self->node) {
        arity(1);
        if (self->attribute.kind == abi::TslArg::Kind::Object) {
            const auto element = abi::tslCall("storage:object", nullptr,
                {self->attribute, abi::TslArg::of(self->elementType), abi::TslArg::of(self->storage.name),
                 abi::TslArg::of(arg(0))}, serial_);
            auto atomic = std::make_shared<g::NodeData>(*element); atomic->atomic = self->storage.atomic;
            return result(atomic);
        }
        if (self->storage.name.empty())
            throw std::runtime_error("storage buffer needs setName");
        return result(self->storage.element(arg(0)));
    }
    // r185's toReadOnly()/toReadWrite() pick the buffer's access; the engine reads what a stage reads.
    // On a node (a storage texture) they fall through to the shared table.
    if (name == "toAtomic" || ((name == "toReadOnly" || name == "toReadWrite") && !self->node)) {
        arity(0);
        if (self->node)
            throw std::runtime_error(name + " requires a storage buffer");
        if (name == "toAtomic") {
            if (self->storage.elementType != Type::u32() && self->storage.elementType != Type::i32()) throw std::runtime_error("toAtomic requires int or uint elements");
            *self->storage.atomic = true;
        }
        info.GetReturnValue().Set(info.This());
        return;
    }
    // The statement forms run against the shared open bodies (abi::TslScopes).
    const auto scoped = [&](const char* form, const abi::TslArg* receiver, std::vector<abi::TslArg> args) {
        g::Node node;
        scopes_.call(form, receiver, args, node);
        return node;
    };
    const auto statement = [&] {
        if (scopes_.depth() == 0)
            throw std::runtime_error("statement outside Fn");
    };
    const abi::TslArg receiver = call.method ? abi::TslArg::of(self->node) : abi::TslArg{};
    if (name == "textureStore") {
        arity(3); statement();
        return result(scoped("textureStore", nullptr, {
            argument(name, 0, info.Length(), info[0]), abi::TslArg::of(arg(1)), abi::TslArg::of(arg(2))}));
    }
    if (name == "atomicAdd" || name == "atomicSub" || name == "atomicMax" || name == "atomicMin" || name == "atomicAnd" ||
        name == "atomicOr" || name == "atomicXor" || name == "atomicStore") {
        arity(2); statement();
        return result(scoped(name.c_str(), nullptr, {abi::TslArg::of(arg(0)), abi::TslArg::of(arg(1))}));
    }
    if (name == "workgroupBarrier" || name == "storageBarrier" || name == "textureBarrier") {  // textureBarrier: the shared table refuses it by name
        arity(0);
        if (name != "textureBarrier") statement();
        return result(scoped(name.c_str(), nullptr, {}));
    }
    if (name == "Break" || name == "Continue" || name == "Return") {
        if (name == "Return" && info.Length() > 0) throw std::runtime_error("Return(value) is not supported; Return() ends a compute kernel");
        arity(0); statement();
        return result(scoped(name.c_str(), nullptr, {}));
    }
    if (name == "Discard") {  // three's Discard(conditional): the fragment ends, under If(conditional) when given
        if (info.Length() > 1) throw std::runtime_error("expected an optional condition");
        statement();
        return result(scoped("Discard", nullptr, info.Length() ? std::vector<abi::TslArg>{abi::TslArg::of(arg(0))} : std::vector<abi::TslArg>{}));
    }
    if (name == "discard" && call.method) {  // three's node.discard(): Discard(node), the node as the condition
        arity(0); statement();
        return result(scoped("Discard", nullptr, {receiver}));
    }
    if (name == "increment" || name == "decrement" || name == "incrementBefore" || name == "decrementBefore") {
        arity(call.method ? 0 : 1); statement();
        return result(scoped(name.c_str(), call.method ? &receiver : nullptr,
            call.method ? std::vector<abi::TslArg>{} : std::vector<abi::TslArg>{abi::TslArg::of(arg(0))}));
    }
    if (name == "toVar") {
        if (info.Length() > 1) arity(0);  // three's toVar(name): the engine names its own variables
        // Outside a function body there is no stack to declare a variable in (rain's fragment node names its
        // terms this way); the expression itself is the value, read where it is used, as the browser back end
        // answers it (browser-tsl.ts).
        if (scopes_.depth() == 0) return result(receiver.node);
        return result(scoped("toVar", &receiver, {}));
    }
    if (name == "assign" || name == "addAssign" || name == "subAssign" || name == "mulAssign" || name == "divAssign") {
        arity(1);
        scoped(name.c_str(), &receiver, {abi::TslArg::of(arg(0))});
        info.GetReturnValue().Set(info.This());
        return;
    }
    if (name == "Else") {
        arity(1);
        statement();
        setNode(self, scoped("Else", &receiver, {abi::TslArg::of(capture(callback(info[0])))}));
        info.GetReturnValue().Set(info.This());
        return;
    }
    if (name == "ElseIf") {
        arity(2);
        statement();
        const auto condition = arg(0);
        setNode(self, scoped("ElseIf", &receiver, {abi::TslArg::of(condition), abi::TslArg::of(capture(callback(info[1])))}));
        info.GetReturnValue().Set(info.This());
        return;
    }
    if (name == "Fn") {
        arity(1);
        // three's Fn(...).setLayout({ name, type, inputs }) names a generated function; the engine inlines, so it only chains.
        const auto setLayout = [&](v8::Local<v8::Function> fn) {
            auto chain = v8::Function::New(
                ctx, [](const v8::FunctionCallbackInfo<v8::Value>& call) { call.GetReturnValue().Set(call.This()); });
            fn->Set(ctx, str(isolate_, "setLayout"), chain.ToLocalChecked()).Check();
        };
        const auto body = callback(info[0]);
        // Every call builds the body anew, inline with the caller's arguments, as upstream three builds a
        // node: three hands the callback the arguments as an array, or as one object when the caller passes
        // a plain object. A callback without parameters ignores them.
        const auto data = v8::Array::New(isolate_, 2);
        data->Set(ctx, 0, v8::External::New(isolate_, this)).Check();
        data->Set(ctx, 1, body).Check();
        const auto fn =
            v8::Function::New(
                ctx,
                [](const v8::FunctionCallbackInfo<v8::Value>& call) {
                    const auto isolate = call.GetIsolate();
                    const auto context = isolate->GetCurrentContext();
                    const auto data = call.Data().As<v8::Array>();
                    auto* tsl = static_cast<Tsl*>(data->Get(context, 0).ToLocalChecked().As<v8::External>()->Value());
                    try {
                        v8::Local<v8::Value> argument;
                        if (call.Length() == 1 && call[0]->IsObject() && !call[0]->IsArray() && !tsl->wrapper(call[0]))
                            argument = call[0];
                        else {
                            const auto list = v8::Array::New(isolate, call.Length());
                            for (int i = 0; i < call.Length(); ++i)
                                list->Set(context, i, call[i]->IsNumber() ? tsl->wrap(tsl->input(call[i])).As<v8::Value>() : call[i]).Check();
                            argument = list;
                        }
                        call.GetReturnValue().Set(
                            tsl->wrap(tsl->capture(data->Get(context, 1).ToLocalChecked().As<v8::Function>(), argument, true)));
                    } catch (const JsFailure&) {
                        // The original JS exception is still pending.
                    } catch (const std::exception& error) {
                        isolate->ThrowException(v8::Exception::TypeError(str(isolate, std::string("TN_TSL Fn: ") + error.what())));
                    }
                },
                data)
                .ToLocalChecked();
        setLayout(fn);
        info.GetReturnValue().Set(fn);
        return;
    }
    if (name == "If") {
        arity(2);
        statement();
        const auto condition = arg(0);
        return result(scoped("If", nullptr, {abi::TslArg::of(condition), abi::TslArg::of(capture(callback(info[1])))}));
    }
    if (name == "Loop") {
        if (info.Length() < 2) throw std::runtime_error("expected a loop parameter and a callback");
        statement();
        // three's Loop(...params, callback): one parameter object, or a count, per dimension, and the body
        // last. Several parameters nest one loop in the next, named i, j, k... unless a parameter names its
        // own. The browser back end nests the same way (browser-tsl.ts).
        const int dimensions = info.Length() - 1;
        const auto body = callback(info[dimensions]);
        struct Level {
            abi::TslArg end, start = abi::TslArg::of(0.0), step = abi::TslArg::of(1.0);
            bool inclusive = false;
            std::string type = "int", name;
            g::Node index;
        };
        std::vector<Level> levels;
        for (int at = 0; at < dimensions; ++at) {
            Level level;
            level.name = std::string(1, static_cast<char>('i' + std::min(at, 17)));  // three's getVarName
            const auto parameter = info[at];
            if (parameter->IsObject() && !wrapper(parameter)) {
                const auto params = parameter.As<v8::Object>();
                const auto field = [&](const char* key) {
                    v8::Local<v8::Value> value;
                    if (!params->Get(ctx, str(isolate_, key)).ToLocal(&value)) throw JsFailure{};
                    return value;
                };
                // The engine counts up while the index is below the end, by a whole step: "<" or "<=".
                if (!field("condition")->IsUndefined()) {
                    const std::string condition = text(isolate_, field("condition"));
                    if (condition != "<" && condition != "<=")
                        throw std::runtime_error("Loop condition is not supported; the loop runs while the index is below the end (\"<\" or \"<=\")");
                    level.inclusive = condition == "<=";
                }
                if (!field("update")->IsUndefined()) {
                    if (!field("update")->IsNumber())
                        throw std::runtime_error("Loop update is not supported; give a whole number step");
                    level.step = abi::TslArg::of(field("update").As<v8::Number>()->Value());
                }
                if (!field("type")->IsUndefined()) level.type = text(isolate_, field("type"));
                if (!field("name")->IsUndefined()) level.name = text(isolate_, field("name"));
                if (!field("start")->IsUndefined()) level.start = argument(name, 0, 1, field("start"));
                const auto end = field("end");
                if (end->IsUndefined()) throw std::runtime_error("Loop needs an end");
                level.end = end->IsNumber() ? abi::TslArg::of(static_cast<double>(count(end)))
                                            : argument(name, 0, 1, end);
                if (level.end.kind != abi::TslArg::Kind::Number && level.end.kind != abi::TslArg::Kind::Node)
                    throw std::runtime_error("Loop needs an end");
            } else {
                level.end = abi::TslArg::of(static_cast<double>(count(parameter)));
            }
            level.index = scoped("Loop:index", nullptr, {abi::TslArg::of(level.type)});
            levels.push_back(std::move(level));
        }
        // Every dimension's body hangs inside the next: open them all, run the game's callback once with the
        // whole index set, then close and append from the innermost loop out.
        const size_t baseline = scopes_.depth();
        g::Node loop;
        try {
            g::Node opened;
            for (int at = 0; at < dimensions; ++at) scopes_.call("scope:open", nullptr, {}, opened);
            const auto inputs = v8::Object::New(isolate_);
            for (auto& level : levels) inputs->Set(ctx, str(isolate_, level.name), wrap(level.index)).Check();
            v8::Local<v8::Value> returned;
            v8::Local<v8::Value> argumentValue = inputs;
            if (!body->Call(ctx, v8::Undefined(isolate_), 1, &argumentValue).ToLocal(&returned)) throw JsFailure{};
            std::vector<abi::TslArg> value;
            if (!returned->IsUndefined()) value.push_back(argument("scope:close", 0, 1, returned));
            for (size_t at = levels.size(); at-- > 0;) {
                g::Node closed;
                const bool innermost = at + 1 == levels.size();
                scopes_.call("scope:close", nullptr, innermost ? value : std::vector<abi::TslArg>{}, closed);
                loop = scoped("Loop", nullptr, {levels[at].end, abi::TslArg::of(levels[at].index),
                                                abi::TslArg::of(closed), levels[at].start, levels[at].step,
                                                abi::TslArg::of(levels[at].inclusive ? 1.0 : 0.0)});
            }
        } catch (...) {
            // A callback that threw finds no body of its own; the next statement starts where this one did.
            while (scopes_.depth() > baseline) {
                g::Node closed;
                scopes_.call("scope:close", nullptr, {}, closed);
            }
            throw;
        }
        return result(loop);
    }
    // TSL storage(attribute, type, count): a storage buffer over the engine BufferAttribute's data.
    if (name == "storage") {
        if (info.Length() < 2 || info.Length() > 3)
            throw std::runtime_error("expected an attribute, a type and an optional count");
        abi::TslArg attribute = argument(name, 0, info.Length(), info[0]);
        if (attribute.kind != abi::TslArg::Kind::Object)
            throw std::runtime_error("storage needs an engine BufferAttribute");
        const std::string elementType = text(isolate_, info[1]);
        const auto object = wrap({});
        Wrapper* buffer = wrapper(object);
        buffer->storage = g::storage("", type(elementType));
        buffer->attribute = std::move(attribute);
        buffer->elementType = elementType;
        info.GetReturnValue().Set(object);
        return;
    }
    if (name == "instancedArray") {
        arity(2);
        if (count(info[0]) == 0)
            throw std::runtime_error("storage count must be positive");
        const auto object = wrap({});
        wrapper(object)->storage = g::storage("nodeStorageBuffer" + std::to_string(++serial_), type(text(isolate_, info[1])));
        info.GetReturnValue().Set(object);
        return;
    }
    if (name == "setResolutionScale") {
        arity(1);
        const auto source = lhs();
        const double scale = number(info[0]);
        if (source->kind != g::Kind::RenderTexture || scale <= 0)
            throw std::runtime_error("resolution scale requires a render texture and positive scale");
        if (source->rtt) source->rtt->scale = scale;
        else {
            auto target = std::make_shared<g::NodeData>(*source);
            target->scale = scale;
            setNode(self, target);
        }
        info.GetReturnValue().Set(info.This());
        return;
    }
    // `effect.__effect(name[, value])`: a live effect's scalar uniform, which the facade publishes as
    // three's `effect.radius.value` (engine/abi/tsl_call.h tslEffectParameter).
    if (name == "__effect") {
        if (info.Length() < 1 || info.Length() > 2) throw std::runtime_error("expected a parameter name and an optional value");
        const double value = info.Length() == 2 ? number(info[1]) : 0;
        info.GetReturnValue().Set(v8::Number::New(isolate_,
            abi::tslEffectParameter(lhs(), text(isolate_, info[0]), info.Length() == 2 ? &value : nullptr)));
        return;
    }
    if (name == "setUniform") {
        // three's `uniform.value = x` (tsl-uniforms.ts): the node, then one value per lane.
        Wrapper* target = info.Length() > 0 ? wrapper(info[0]) : nullptr;
        if (!target || !target->node) throw std::runtime_error("setUniform needs a uniform node");
        std::vector<double> values;
        for (int i = 1; i < info.Length(); ++i) values.push_back(number(info[i]));
        abi::tslSetUniform(target->node, values.data(), values.size());
        return;
    }
    if (name == "setUniforms") {
        // PRD-828, as tn_tsl_set_uniforms: one sync's changed uniforms (nodes, lane counts, packed lanes) in one call.
        if (info.Length() != 3 || !info[0]->IsArray() || !info[1]->IsArray() || !info[2]->IsArray())
            throw std::runtime_error("setUniforms needs nodes, lane counts and lanes");
        const auto ctx = isolate_->GetCurrentContext();
        const auto at = [&](int arg, uint32_t i) { return info[arg].As<v8::Array>()->Get(ctx, i).ToLocalChecked(); };
        const uint32_t n = info[0].As<v8::Array>()->Length();
        if (info[1].As<v8::Array>()->Length() != n) throw std::runtime_error("setUniforms needs one lane count per node");
        std::vector<Wrapper*> targets;
        std::vector<double> lanes;
        std::vector<uint32_t> counts;
        for (uint32_t i = 0; i < n; ++i) {
            Wrapper* target = wrapper(at(0, i));
            if (!target || !target->node) throw std::runtime_error("setUniforms needs uniform nodes");
            targets.push_back(target);
            counts.push_back(static_cast<uint32_t>(count(at(1, i))));
        }
        for (uint32_t i = 0, total = info[2].As<v8::Array>()->Length(); i < total; ++i) lanes.push_back(number(at(2, i)));
        size_t offset = 0;
        for (const uint32_t c : counts) offset += c;
        if (offset != lanes.size()) throw std::runtime_error("setUniforms lane counts do not match the lanes");
        offset = 0;
        for (uint32_t i = 0; i < n; offset += counts[i++]) abi::tslSetUniform(targets[i]->node, lanes.data() + offset, counts[i]);
        return;
    }
    // Everything else is the shared table (engine/abi/tsl_call.cpp), which the Wasm back end calls too.
    std::vector<abi::TslArg> args;
    for (int i = 0; i < info.Length(); ++i) args.push_back(argument(name, i, info.Length(), info[i]));
    g::Node node = abi::tslCall(name, call.method ? &receiver : nullptr, args, serial_);
    if (!node) throw std::runtime_error("unsupported operation");
    return result(std::move(node));
}

void Tsl::install(v8::Local<v8::Context> context, v8::Local<v8::Object> target) {
    // Every node shares one prototype. As own properties the methods and the thousand swizzles cost each node 24 KB
    // and 0.1 ms.
    const auto nodeClass = v8::FunctionTemplate::New(isolate_);
    nodeClass->InstanceTemplate()->SetInternalFieldCount(2);
    const auto node = nodeClass->PrototypeTemplate();
    // three marks every node with `isNode`; framework code (Atmosphere.radiance) branches on it.
    node->Set(v8::String::NewFromUtf8Literal(isolate_, "isNode"), v8::True(isolate_), v8::ReadOnly);
    for (const char* name : {"add",
                             "sub",
                             "mul",
                             "div",
                             "negate",
                             "lessThan",
                             "greaterThan",
                             "equal",
                             "lessThanEqual",
                             "greaterThanEqual",
                             "and",
                             "or",
                             "not",
                             "all",
                             "any",
                             "toFloat",
                             "toInt",
                             "toUint",
                             "ElseIf",
                             "setName",
                             "toVar",
                             "discard",
                             "assign",
                             "element",
                             "toAtomic",
                             "toReadOnly", "toWriteOnly", "setSampler",
                             "toReadWrite",
                             "Else",
                             "abs",
                             "sin",
                             "cos",
                             "floor",
                             "fract",
                             "sqrt",
                             "exp",
                             "exp2",
                             "log2",
                             "normalize",
                             "length",
                             "min",
                             "max",
                             "pow",
                             "step",
                             "dot",
                             "distance",
                             "cross",
                             "reflect",
                             "mix",
                             "clamp",
                             "smoothstep",
                             "select",
                             "sample",
                             "setInterpolation",
                             "__rtt",
                             "setResolutionScale",
                             "__effect",
                             "oneMinus",
                             "dispose",
                             "compute",
                             "flipX",
                             "flipY",
                             "flipZ",
                             "flipW",
                             "addAssign",
                             "subAssign",
                             "mulAssign",
                             "divAssign",
                             "dFdx",
                             "dFdy",
                             "sign",
                             "cbrt",
                             "atan",
                             "mod",
                             "fwidth",
                             "transformDirection",
                             "level", "bias", "depth",
                             "lengthSq",
                             "setGroup", "textureValue",
                             "invoke",
                             "newStruct",
                             "get",
                             "renderOutput", "radians", "degrees", "log", "inverseSqrt", "ceil", "sinh", "cosh", "tan", "tanh", "asin", "asinh", "acos", "acosh", "atanh", "round", "reciprocal", "trunc", "pow2", "pow3", "pow4", "transformNormalByViewMatrix", "transformNormalByInverseViewMatrix", "refract", "faceForward", "difference", "saturate", "transpose", "determinant", "inverse", "rand", "notEqual", "xor", "bitAnd", "bitNot", "bitOr", "bitXor", "shiftLeft", "shiftRight", "incrementBefore", "decrementBefore", "increment", "decrement"})
        node->Set(str(isolate_, name), function(context, name, true));
    // three's swizzles: every 1-4 lane combination of xyzw, rgba or stpq, read as xyzw lanes.
    const std::function<void(const char*, const std::string&, const std::string&)> swizzles =
        [&](const char* set, const std::string& alias, const std::string& lanes) {
            if (!alias.empty()) {
                auto data = std::make_unique<Call>(Call{this, "swizzle:" + lanes, true});
                node->SetAccessorProperty(str(isolate_, alias),
                    v8::FunctionTemplate::New(isolate_, dispatch, v8::External::New(isolate_, data.get())));
                calls_.push_back(std::move(data));
            }
            if (alias.size() < 4)
                for (int i = 0; i < 4; ++i) swizzles(set, alias + set[i], lanes + "xyzw"[i]);
        };
    for (const char* set : {"xyzw", "rgba", "stpq"}) swizzles(set, "", "");
    nodeTemplate_.Reset(isolate_, nodeClass);
    const auto module = v8::Object::New(isolate_);
    for (const char* name : {"float",      "int",   "uint",    "vec2",      "vec3",   "vec4",     "uniform",
                             "attribute",  "uv",    "texture", "Fn",        "If",     "Loop",   "Break", "Continue", "Return", "Discard", "log",     "instancedArray", "storage",
                             "add",        "sub",   "mul",     "div",       "negate", "lessThan", "greaterThan",
                             "equal",      "lessThanEqual", "greaterThanEqual", "and", "or", "not", "all", "any", "abs",   "sin",     "cos",       "floor",  "fract",    "sqrt",
                             "exp",        "exp2",  "log2",    "normalize", "length", "atan",     "min",      "max",
                             "mod", "fwidth", "saturation", "mat2", "hash",
                             "pow",        "step",  "dot",     "distance",  "cross",  "mix",      "clamp",
                             "smoothstep", "select", "nodeObject", "color", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4", "bool", "storageTexture", "textureStore", "textureLoad", "textureSize", "reflect", "convertToTexture", "rtt", "mrt",
                             "dFdx", "dFdy", "lengthSq", "viewportSharedTexture", "viewportDepthTexture", "linearDepth",
                             "toneMappingColor", "ao", "ssr", "denoise", "smaa", "bloom", "traa", "film", "lut3D", "renderOutput", "pipelineOutput", "struct", "luminance", "viewZToOrthographicDepth", "viewZToPerspectiveDepth", "logarithmicDepthToViewZ", "oneMinus", "varying", "setUniform", "setUniforms",
                             "mx_noise_float", "mx_worley_noise_float", "mx_worley_noise_vec2", "pmremTexture", "reflector", "transformDirection",
                             "atomicAdd", "atomicSub", "atomicMax", "atomicMin", "atomicAnd", "atomicOr", "atomicXor", "atomicStore", "atomicLoad", "workgroupArray", "workgroupBarrier", "storageBarrier", "textureBarrier", "lightShadowMatrix", "lights", "wgslFunction", "texture3D", "cubeTexture", "getViewPosition", "bumpMap", "normalMap", "transformNormalToView", "property", "varyingProperty", "instanceMatrix", "radians", "degrees", "inverseSqrt", "ceil", "sinh", "cosh", "tan", "tanh", "asin", "asinh", "acos", "acosh", "atanh", "sign", "round", "reciprocal", "trunc", "transpose", "determinant", "inverse", "difference", "pow2", "pow3", "pow4", "transformNormalByViewMatrix", "transformNormalByInverseViewMatrix", "cbrt", "saturate", "refract", "faceForward", "rand", "mixElement", "smoothstepElement", "stepElement", "faceforward", "inversesqrt", "notEqual", "xor", "bitAnd", "bitNot", "bitOr", "bitXor", "shiftLeft", "shiftRight", "incrementBefore", "decrementBefore", "increment", "decrement", "mat3", "mat4"})
        module->Set(context, str(isolate_, name), function(context, name, false)->GetFunction(context).ToLocalChecked())
            .Check();
    for (auto& [name, node] : abi::tslConstants())
        module->Set(context, str(isolate_, name), wrap(std::move(node))).Check();
    // The existing V8 hosts execute bundled scripts with globals; they have no ES module resolver.
    target->Set(context, str(isolate_, "tsl"), module).Check();
}

} // namespace tn::adapters::v8adapter
