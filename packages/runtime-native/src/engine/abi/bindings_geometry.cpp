// BufferGeometry, BufferAttribute and the geometry generators in the engine's one binding registry
// (PRD-508 phase 3). Members (`attributes.position`, `index`, `boundingBox`, `boundingSphere`) are
// read as Refs to the member itself, so a caller writes through the object rather than a copy; plain
// values (`array`, `parameters`, `groups`) are getters.

#include "engine/abi/bindings.h"

#include "engine/foundation/math/Matrix.h"
#include "engine/foundation/math/Primitives.h"
#include "engine/scene/geometry.h"
#include "engine/scene/geometries.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace tn::binding {

using namespace tn::engine;

namespace {

double optional(const Args& a, size_t i, double fallback) {
    return i < a.size() ? number(a.at(i)) : fallback;
}

bool flag(const Value& v) { return v.kind == Value::Kind::Bool ? v.flag : number(v) != 0; }

bool boolean(const Args& a, size_t i, bool fallback) {
    return i < a.size() ? flag(a.at(i)) : fallback;
}

template <typename T>
T* as(void* self) {
    return static_cast<T*>(self);
}

Value numbers(const std::vector<double>& values) { return Value::list(values); }

/** Any geometry class a fixture can name, matched against one base pointer. */
BufferGeometry& geometryArg(Store& store, const Value& arg) {
    static const char* const kClasses[] = {
        "BufferGeometry", "PlaneGeometry",  "BoxGeometry",   "SphereGeometry", "CylinderGeometry",
        "ConeGeometry",   "CircleGeometry", "TorusGeometry", "RingGeometry", "RoundedBoxGeometry", "LatheGeometry",
        "TubeGeometry", "ShapeGeometry", "ExtrudeGeometry", "IcosahedronGeometry", "CapsuleGeometry",
        "DodecahedronGeometry", "OctahedronGeometry", "TorusKnotGeometry", "InstancedBufferGeometry",
        "TetrahedronGeometry", "PolyhedronGeometry", "WireframeGeometry"};
    Object* found = store.find(arg);
    if (found == nullptr) throw Unsupported{"argument is not a BufferGeometry"};
    for (const char* cls : kClasses) {
        if (found->cls == cls) return *static_cast<BufferGeometry*>(found->ptr.get());
    }
    throw Unsupported{"argument is not a BufferGeometry, it is a " + found->cls};
}

/** Any buffer attribute class a fixture can name, matched against one base pointer. */
/**
 * A JS array index: a non-negative safe integer. Anything else (a fraction, a negative number, NaN)
 * names no element, so it maps to an index past every array: reads answer undefined and writes do
 * nothing, as typed-array access does.
 */
uint64_t jsIndex(const Value& v) {
    const double i = number(v);
    if (!(i >= 0 && i <= 9007199254740991.0) || i != std::floor(i)) return UINT64_MAX;
    return static_cast<uint64_t>(i);
}

int jsComponent(const Value& v) {
    const double c = number(v);
    return (c >= 0 && c < 2147483647.0 && c == std::floor(c)) ? static_cast<int>(c) : -1;  // -1 names nothing
}

/** One component, or undefined (null) past the end of the array. */
Value component(const BufferAttribute& attribute, uint64_t index, int c) {
    if (attribute.omittedItemSize) {
        const auto scalar = attribute.store->scalar();
        return attribute.normalized && scalar != Scalar::F32 && scalar != Scalar::F64
            ? Value::of(std::numeric_limits<double>::quiet_NaN()) : Value::undefined();
    }
    uint64_t at = 0;
    return attribute.element(index, c, at) ? Value::of(attribute.getComponent(index, c)) : Value{};
}


// A generator's `parameters` as the record three gives, from the JSON text each value is stored as:
// numbers (`null` for a non-finite one), booleans and LatheGeometry's array of `{x, y}` points.
Value parameterValue(std::string_view text, size_t& at) {
    while (at < text.size() && text[at] == ' ') ++at;
    if (at >= text.size()) return Value{};
    if (text[at] == '[') {
        std::vector<Value> items;
        for (++at; at < text.size() && text[at] != ']';) {
            items.push_back(parameterValue(text, at));
            if (at < text.size() && text[at] == ',') ++at;
        }
        ++at;
        return Value::array(std::move(items));
    }
    if (text[at] == '{') {
        std::vector<std::pair<std::string, Value>> fields;
        for (++at; at < text.size() && text[at] != '}';) {
            const size_t open = text.find('"', at), close = text.find('"', open + 1);
            if (open == std::string_view::npos || close == std::string_view::npos) break;
            std::string name(text.substr(open + 1, close - open - 1));
            at = text.find(':', close) + 1;
            fields.emplace_back(std::move(name), parameterValue(text, at));
            if (at < text.size() && text[at] == ',') ++at;
        }
        ++at;
        return Value::record(std::move(fields));
    }
    const size_t end = text.find_first_of(",]}", at);
    const std::string_view word = text.substr(at, end == std::string_view::npos ? text.size() - at : end - at);
    at += word.size();
    if (word == "true" || word == "false") return Value{Value::Kind::Bool, 0, {}, word == "true"};
    if (word == "null") return Value{};
    return Value{Value::Kind::Number, std::strtod(std::string(word).c_str(), nullptr)};
}

}  // namespace

/** The caller's attribute itself (not a copy): three stores the reference it is handed. */
std::shared_ptr<BufferAttribute> sharedAttributeArg(Store& store, const Value& arg) {
    Object* found = store.find(arg);
    if (found == nullptr) throw Unsupported{"argument is not a BufferAttribute"};
    if (found->cls == "BufferAttribute" || found->cls == "Float32BufferAttribute" ||
        found->cls == "Uint16BufferAttribute" || found->cls == "Uint32BufferAttribute" ||
        found->cls == "InstancedBufferAttribute") {
        return std::static_pointer_cast<BufferAttribute>(found->ptr);
    }
    throw Unsupported{"argument is not a BufferAttribute, it is a " + found->cls};
}

size_t typedArrayElementBytes(std::string_view type) {
    if (type == "Float32Array" || type == "Int32Array" || type == "Uint32Array") return 4;
    if (type == "Uint16Array" || type == "Int16Array") return 2;
    if (type == "Uint8Array" || type == "Int8Array" || type == "Uint8ClampedArray") return 1;
    return type == "Float64Array" ? 8 : 0;
}

namespace {
template <class T>
std::vector<double> widen(std::string_view bytes) {
    std::vector<double> out(bytes.size() / sizeof(T));
    for (size_t i = 0; i < out.size(); ++i) {
        T value;
        std::memcpy(&value, bytes.data() + i * sizeof(T), sizeof(T));  // the bytes need not be aligned
        out[i] = static_cast<double>(value);
    }
    return out;
}
}  // namespace

std::vector<double> typedArrayNumbers(std::string_view type, std::string_view bytes) {
    if (type == "Float32Array") return widen<float>(bytes);
    if (type == "Float64Array") return widen<double>(bytes);
    if (type == "Int32Array") return widen<int32_t>(bytes);
    if (type == "Uint32Array") return widen<uint32_t>(bytes);
    if (type == "Int16Array") return widen<int16_t>(bytes);
    if (type == "Uint16Array") return widen<uint16_t>(bytes);
    if (type == "Int8Array") return widen<int8_t>(bytes);
    return widen<uint8_t>(bytes);  // Uint8Array, Uint8ClampedArray
}

namespace {

BufferAttribute& attributeArg(Store& store, const Value& arg) {
    Object* found = store.find(arg);
    if (found == nullptr) throw Unsupported{"argument is not a BufferAttribute"};
    if (found->cls == "BufferAttribute" || found->cls == "Float32BufferAttribute" ||
        found->cls == "Uint16BufferAttribute" || found->cls == "Uint32BufferAttribute" ||
        found->cls == "InstancedBufferAttribute") {
        return *static_cast<BufferAttribute*>(found->ptr.get());
    }
    throw Unsupported{"argument is not a BufferAttribute, it is a " + found->cls};
}

Value string(std::string text) { return Value{Value::Kind::String, 0, std::move(text)}; }

// Float data shares as three's Float32BufferAttribute, so an `instanceof` test answers the array
// type without copying the array out of the engine.
Value shareAttribute(Store& store, const std::shared_ptr<BufferAttribute>& attribute) {
    const bool float32 = attribute != nullptr && !attribute->perInstance && attribute->store->scalar() == Scalar::F32;
    return store.share(float32 ? "Float32BufferAttribute" : "BufferAttribute", attribute);
}

double publicCount(const BufferAttribute& attribute) {
    if (attribute.nanCount) return std::numeric_limits<double>::quiet_NaN();
    return attribute.omittedItemSize ? double(attribute.countLimit) : double(attribute.count());
}

// The packed numeric shape uses NaN for a missing itemSize. Explicit widths are positive integers.
Value shapeOf(const BufferAttribute& attribute) {
    const double width = attribute.omittedItemSize ? std::numeric_limits<double>::quiet_NaN() : double(attribute.itemSize);
    return numbers({publicCount(attribute), width, attribute.normalized ? 1.0 : 0.0,
                    double(attribute.gpuType)});
}

}  // namespace

/** `updateRanges` as canonical JSON (`[{"count":N,"start":M}, ...]`), three's array of records. */
Value updateRangesJson(std::span<const UpdateRange> ranges) {
    std::string json = "[";
    bool first = true;
    for (const UpdateRange& range : ranges) {
        if (!first) json += ",";
        first = false;
        json += "{\"count\":" + std::to_string(range.count) + ",\"start\":" +
                std::to_string(range.start) + "}";
    }
    json += "]";
    return string(std::move(json));
}

namespace {

Value attributeArray(const BufferGeometry& geometry, const char* name) {
    const std::shared_ptr<BufferAttribute> attribute = geometry.getAttribute(name);
    if (attribute == nullptr) throw Unsupported{std::string("this geometry has no ") + name + " attribute"};
    return numbers(attribute->toNumbers());
}


// ---------------------------------------------------------------- world instance records (PRD-879)

namespace {

/** A float range of `values` that must lie inside `length`, or the whole call is refused. */
void recordSpan(double at, double count, uint64_t length, const char* what) {
    if (!(at >= 0 && count >= 0 && at == std::floor(at) && count == std::floor(count) && at + count <= double(length)))
        throw Unsupported{std::string("__tnRecords: ") + what + " [" + std::to_string(at) + ", " +
                          std::to_string(at + count) + ") is outside " + std::to_string(length) + " floats"};
}

float* recordFloats(BufferAttribute& attribute) {
    if (attribute.store->scalar() != Scalar::F32) throw Unsupported{"__tnRecords: the attribute is not Float32"};
    return reinterpret_cast<float*>(attribute.store->data());
}

/**
 * The ops core's `world-cell-records.ts` queues for one frame of world instance records, applied to the
 * engine's own buffers in order (the twin of its `applyRecords`). Answers each BOX op's seven numbers.
 */
std::vector<double> applyRecords(const std::vector<BufferAttribute*>& attributes, const std::vector<double>& ops,
                                 const std::vector<float>& payload) {
    std::vector<double> boxes;
    std::vector<float> scratch;
    const auto attributeAt = [&](double slot) -> BufferAttribute& {
        if (!(slot >= 0 && slot < double(attributes.size()))) throw Unsupported{"__tnRecords: an op names no attribute"};
        return *attributes[static_cast<size_t>(slot)];
    };
    const auto arg = [&](size_t at) {
        if (at >= ops.size()) throw Unsupported{"__tnRecords: an op is cut short"};
        return ops[at];
    };
    size_t at = 0;
    while (at < ops.size()) {
        const double code = ops[at];
        BufferAttribute& attribute = attributeAt(arg(at + 1));
        const uint64_t length = attribute.store->count();
        if (code == 1) {  // WRITE at count payloadAt
            const double to = arg(at + 2), count = arg(at + 3), from = arg(at + 4);
            recordSpan(to, count, length, "write");
            recordSpan(from, count, payload.size(), "payload");
            std::memcpy(recordFloats(attribute) + size_t(to), payload.data() + size_t(from), size_t(count) * sizeof(float));
            at += 5;
        } else if (code == 2) {  // FILL at count
            const double from = arg(at + 2), count = arg(at + 3);
            recordSpan(from, count, length, "fill");
            std::fill_n(recordFloats(attribute) + size_t(from), size_t(count), 0.0f);
            at += 4;
        } else if (code == 3) {  // MOVE from to count
            const double from = arg(at + 2), to = arg(at + 3), count = arg(at + 4);
            recordSpan(from, count, length, "move source");
            recordSpan(to, count, length, "move target");
            float* values = recordFloats(attribute);
            std::memmove(values + size_t(to), values + size_t(from), size_t(count) * sizeof(float));
            at += 5;
        } else if (code == 4) {  // COPY source count
            BufferAttribute& source = attributeAt(arg(at + 2));
            const double count = arg(at + 3);
            recordSpan(0, count, length, "copy target");
            recordSpan(0, count, source.store->count(), "copy source");
            const float* from = recordFloats(source);
            std::memmove(recordFloats(attribute), from, size_t(count) * sizeof(float));
            at += 4;
        } else if (code == 5) {  // GATHER stride blocks [from count]...
            const double stride = arg(at + 2), blocks = arg(at + 3);
            if (!(stride >= 1 && blocks >= 0 && blocks == std::floor(blocks))) throw Unsupported{"__tnRecords: a bad gather"};
            const float* values = recordFloats(attribute);
            scratch.clear();
            for (size_t block = 0; block < size_t(blocks); ++block) {
                const double from = arg(at + 4 + block * 2) * stride, count = arg(at + 5 + block * 2) * stride;
                recordSpan(from, count, length, "gather");
                scratch.insert(scratch.end(), values + size_t(from), values + size_t(from + count));
            }
            recordSpan(0, double(scratch.size()), length, "gather target");
            std::copy(scratch.begin(), scratch.end(), recordFloats(attribute));
            at += 4 + size_t(blocks) * 2;
        } else if (code == 6) {  // UPLOAD from count (0: the whole array)
            const double from = arg(at + 2), count = arg(at + 3);
            recordSpan(from, count, length, "upload");
            attribute.clearUpdateRanges();
            if (count > 0) attribute.addUpdateRange(uint64_t(from), uint64_t(count));
            attribute.setNeedsUpdate();
            at += 4;
        } else if (code == 7) {  // BOX fromRecord records payloadAt
            const double first = arg(at + 2), records = arg(at + 3), local = arg(at + 4);
            recordSpan(first * 16, records * 16, length, "box");
            recordSpan(local, 6, payload.size(), "box payload");
            const float* m = reinterpret_cast<const float*>(std::as_const(*attribute.store).data());
            const float* l = payload.data() + size_t(local);
            double lo[3] = {INFINITY, INFINITY, INFINITY}, hi[3] = {-INFINITY, -INFINITY, -INFINITY}, scale = 0;
            for (size_t index = size_t(first); index < size_t(first + records); ++index) {
                const float* e = m + index * 16;
                for (int axis = 0; axis < 3; ++axis) {
                    // Column-major: row `axis` of the basis is e[axis], e[4 + axis], e[8 + axis].
                    const double p = double(e[axis]) * l[0] + double(e[4 + axis]) * l[1] + double(e[8 + axis]) * l[2] + e[12 + axis];
                    const double x = std::abs(double(e[axis])) * l[3] + std::abs(double(e[4 + axis])) * l[4] +
                                     std::abs(double(e[8 + axis])) * l[5];
                    lo[axis] = std::min(lo[axis], p - x);
                    hi[axis] = std::max(hi[axis], p + x);
                }
                for (int column = 0; column < 3; ++column)
                    scale = std::max(scale, std::hypot(double(e[column * 4]), double(e[column * 4 + 1]), double(e[column * 4 + 2])));
            }
            boxes.insert(boxes.end(), {lo[0], lo[1], lo[2], hi[0], hi[1], hi[2], scale});
            at += 5;
        } else if (code == 8) {  // LANES stride lanes values...
            const double stride = arg(at + 2), lanes = arg(at + 3);
            if (!(stride >= 1 && lanes >= 0 && lanes <= stride && stride == std::floor(stride) && lanes == std::floor(lanes)))
                throw Unsupported{"__tnRecords: lanes wider than the record"};
            float* values = recordFloats(attribute);
            for (uint64_t record = 0; record + uint64_t(stride) <= length; record += uint64_t(stride))
                for (size_t lane = 0; lane < size_t(lanes); ++lane) values[record + lane] = float(arg(at + 4 + lane));
            at += 4 + size_t(lanes);
        } else {
            throw Unsupported{"__tnRecords: unknown op " + std::to_string(code)};
        }
    }
    return boxes;
}

std::vector<float> recordPayload(const Value& value) {
    if (value.text == "Float32Array" && !value.bytes.empty()) {
        std::vector<float> out(value.bytes.size() / sizeof(float));
        std::memcpy(out.data(), value.bytes.data(), out.size() * sizeof(float));
        return out;
    }
    const std::vector<double> numbers = value.bytes.empty() ? value.numbers : typedArrayNumbers(value.text, value.bytes);
    return std::vector<float>(numbers.begin(), numbers.end());
}

}  // namespace

// ---------------------------------------------------------------- BufferAttribute

void registerBufferAttribute(ClassBinding& b, const char* cls) {
    registerEventBindings(b, [](void* self) -> EventDispatcher* { return as<BufferAttribute>(self); }, {"dispose"});
    b.methods["dispose"] = [](void* self, const Args&, Store&) {
        as<BufferAttribute>(self)->dispose();
        return Value{Value::Kind::Undefined};
    };
    b.ctorTakesBytes = true;
    b.ctor = [cls](const Args& a, Store&) {
        // fromDoubles reads the list in place; copying a vertex buffer here cost a malloc and a memcpy.
        static const std::vector<double> none;
        const bool list = !a.empty() && a.at(0).kind == Value::Kind::Numbers;
        const std::string_view bytes = list ? a.at(0).bytes : std::string_view();
        const bool omitted = list && (a.size() == 1 || a[1].kind == Value::Kind::Undefined);
        const double itemSize = omitted ? 1 : optional(a, 1, 1);
        if (!(itemSize >= 1 && itemSize <= 65536) || itemSize != std::floor(itemSize)) throw Unsupported{"itemSize must be a positive integer"};
        const bool normalized = a.size() > 2 && a[2].kind != Value::Kind::Undefined && flag(a[2]);
        // The typed array it was given decides the storage, as three keeps the array it is handed.
        const std::string& array = a.empty() ? std::string() : a.at(0).text;
        // Uint8ClampedArray stores as U8: its clamping is a write-time rule, and the values it holds are bytes.
        const Scalar scalar = array == "Int8Array"      ? Scalar::I8
                              : array == "Uint8Array" || array == "Uint8ClampedArray" ? Scalar::U8
                              : array == "Int16Array"  ? Scalar::I16
                              : array == "Uint16Array" ? Scalar::U16
                              : array == "Int32Array"  ? Scalar::I32
                              : array == "Uint32Array" ? Scalar::U32
                                                       : Scalar::F32;
        // A typed array whose storage is its own type is copied as it is; any other is read as numbers.
        const bool same = scalar != Scalar::F32 || array == "Float32Array";
        // A count with no bytes or numbers: the caller writes the contents later (tnw_attribute_defer).
        const double deferred = list && bytes.empty() && a.at(0).numbers.empty() ? a.at(0).number : 0;
        if (deferred > 0 && !same) throw Unsupported{"deferred contents need storage of the array's own type"};
        std::shared_ptr<BufferAttribute> attribute;
        const bool clamped = array == "Uint8ClampedArray";
        if (deferred > 0) {
            attribute = std::make_shared<BufferAttribute>(scalar, static_cast<uint64_t>(deferred), static_cast<int>(itemSize), normalized);
        } else if (same && !bytes.empty()) {
            attribute = std::make_shared<BufferAttribute>(scalar, bytes.size() / typedArrayElementBytes(array),
                                                          static_cast<int>(itemSize), normalized);
            attribute->store->write(0, bytes.data(), bytes.size());
        } else if (clamped && list) {
            attribute = std::make_shared<BufferAttribute>(scalar, a.at(0).numbers.size(), static_cast<int>(itemSize), normalized);
        } else if (!bytes.empty()) {
            attribute = BufferAttribute::fromDoubles(scalar, typedArrayNumbers(array, bytes), static_cast<int>(itemSize), normalized);
        } else {
            attribute = BufferAttribute::fromDoubles(scalar, list ? a.at(0).numbers : none, static_cast<int>(itemSize), normalized);
        }
        if (clamped) {
            attribute->store->setClamped(true);
            if (list && bytes.empty() && !a.at(0).numbers.empty()) attribute->set(a.at(0).numbers);
        }
        attribute->perInstance = std::string_view(cls) == "InstancedBufferAttribute";
        attribute->omittedItemSize = attribute->nanCount = omitted;
        if (attribute->perInstance && a.size() > 3 && a[3].kind != Value::Kind::Undefined)
            attribute->meshPerAttribute = number(a[3]);
        return std::static_pointer_cast<void>(attribute);
    };
    b.getters["array"] = [](void* self) { return numbers(as<BufferAttribute>(self)->toNumbers()); };
    // Internal: store write counter so a JS cache of `array` knows when to refresh.
    b.getters["__arrayWrites"] = [](void* self) { return Value::of(static_cast<double>(as<BufferAttribute>(self)->store->writes())); };
    b.getters["array.length"] = [](void* self) {
        return Value::of(double(as<BufferAttribute>(self)->store->count()));
    };
    b.getters["count"] = [](void* self) { return Value::of(publicCount(*as<BufferAttribute>(self))); };
    b.getters["itemSize"] = [](void* self) {
        const auto& attribute = *as<BufferAttribute>(self);
        return attribute.omittedItemSize ? Value::undefined() : Value::of(double(attribute.itemSize));
    };
    b.getters["normalized"] = [](void* self) { return Value::of(as<BufferAttribute>(self)->normalized); };
    // Plain fields in three. The array is the engine's, so `count` can only shrink what is drawn, and
    // `itemSize` regroups the elements (and resets `count`, which follows the array).
    b.setters["count"] = [](void* self, const Value& v) {
        auto& attribute = *as<BufferAttribute>(self);
        const double items = number(v);
        if (!(items >= 0) || items != std::floor(items) ||
            items > 9007199254740991.0 ||
            (!attribute.omittedItemSize &&
             items > static_cast<double>(attribute.store->count() / static_cast<uint64_t>(attribute.itemSize))))
            throw Unsupported{"count must be an integer from 0 to the items the array holds"};
        attribute.setCount(static_cast<uint64_t>(items));
    };
    b.setters["itemSize"] = [](void* self, const Value& v) {
        const double size = number(v);
        if (!(size >= 1 && size <= 65536) || size != std::floor(size)) throw Unsupported{"itemSize must be a positive integer"};
        as<BufferAttribute>(self)->setItemSize(static_cast<int>(size));
    };
    b.setters["normalized"] = [](void* self, const Value& v) {
        if (v.kind != Value::Kind::Bool) throw Unsupported{"normalized must be a boolean"};
        as<BufferAttribute>(self)->normalized = v.flag;
    };
    b.getters["__shape"] = [](void* self) { return shapeOf(*as<BufferAttribute>(self)); };
    b.getters["usage"] = [](void* self) { return Value::of(double(as<BufferAttribute>(self)->usage)); };
    // three's usage is a hint the WebGPU backend keeps and the engine uploads on needsUpdate either
    // way; a value that is none of three's nine *Usage constants is refused.
    const auto setUsage = [](void* self, const Value& v) {
        const double usage = number(v);
        if (usage < 35040 || usage > 35050 || usage == 35043 || usage == 35047 || usage != std::floor(usage))
            throw Unsupported{"usage must be one of three's *DrawUsage, *ReadUsage or *CopyUsage constants"};
        as<BufferAttribute>(self)->usage = static_cast<uint32_t>(usage);
    };
    b.setters["usage"] = setUsage;
    b.methods["setUsage"] = [setUsage](void* self, const Args& a, Store&) {
        setUsage(self, a.at(0));
        return chain();
    };
    b.getters["gpuType"] = [](void* self) { return Value::of(double(as<BufferAttribute>(self)->gpuType)); };
    b.getters["version"] = [](void* self) { return Value::of(double(as<BufferAttribute>(self)->version())); };
    // three's version is a plain counter that needsUpdate bumps; the engine's is an unsigned 32-bit one.
    b.setters["version"] = [](void* self, const Value& v) {
        const double version = number(v);
        if (!(version >= 0 && version <= 4294967295.0) || version != std::floor(version))
            throw Unsupported{"version must be an integer from 0 to 4294967295"};
        as<BufferAttribute>(self)->store->setVersion(static_cast<uint32_t>(version));
    };
    b.getters["updateRanges"] = [](void* self) { return updateRangesJson(as<BufferAttribute>(self)->updateRanges()); };
    b.getters["id"] = [](void* self) { return Value::of(double(as<BufferAttribute>(self)->id)); };
    b.getters["name"] = [](void* self) { return string(as<BufferAttribute>(self)->name); };
    b.setters["name"] = [](void* self, const Value& v) {
        if (v.kind != Value::Kind::String) throw Unsupported{"name must be a string"};
        as<BufferAttribute>(self)->name = v.text;
    };
    b.setters["needsUpdate"] = [](void* self, const Value& v) {
        if (v.kind == Value::Kind::Bool && v.flag) as<BufferAttribute>(self)->setNeedsUpdate();
    };

    // three's copy(source): this attribute takes a copy of the source's array and settings.
    b.methods["copy"] = [](void* self, const Args& a, Store& store) {
        as<BufferAttribute>(self)->copy(attributeArg(store, a.at(0)));
        return chain();
    };

    // three's clone(): an attribute of the same class holding a copy of the array.
    b.methods["clone"] = [cls](void* self, const Args&, Store& store) {
        return store.adopt(cls, std::static_pointer_cast<void>(as<BufferAttribute>(self)->clone()));
    };
    b.methods["getX"] = [](void* self, const Args& a, Store&) {
        return component(*as<BufferAttribute>(self), jsIndex(a.at(0)), 0);
    };
    b.methods["getY"] = [](void* self, const Args& a, Store&) {
        return component(*as<BufferAttribute>(self), jsIndex(a.at(0)), 1);
    };
    b.methods["getZ"] = [](void* self, const Args& a, Store&) {
        return component(*as<BufferAttribute>(self), jsIndex(a.at(0)), 2);
    };
    b.methods["getW"] = [](void* self, const Args& a, Store&) {
        return component(*as<BufferAttribute>(self), jsIndex(a.at(0)), 3);
    };
    b.methods["getComponent"] = [](void* self, const Args& a, Store&) {
        const double c = number(a.at(1));
        if (!(c >= 0 && c < 2147483647.0) || c != std::floor(c)) return Value{};
        return component(*as<BufferAttribute>(self), jsIndex(a.at(0)), static_cast<int>(c));
    };
    b.methods["addUpdateRange"] = [](void* self, const Args& a, Store&) {
        const uint64_t start = jsIndex(a.at(0));
        const uint64_t count = jsIndex(a.at(1));
        if (start == UINT64_MAX || count == UINT64_MAX)
            throw Unsupported{"addUpdateRange takes a non-negative integer start and count"};
        as<BufferAttribute>(self)->addUpdateRange(start, count);
        return Value::undefined();
    };
    b.methods["__tnMergeUpdateRange"] = [](void* self, const Args& a, Store&) {
        const uint64_t start = jsIndex(a.at(0));
        const uint64_t count = jsIndex(a.at(1));
        if (start == UINT64_MAX || count == UINT64_MAX)
            throw Unsupported{"__tnMergeUpdateRange takes a non-negative integer start and count"};
        as<BufferAttribute>(self)->mergeUpdateRange(start, count);
        return Value::undefined();
    };
    b.methods["clearUpdateRanges"] = [](void* self, const Args&, Store&) {
        as<BufferAttribute>(self)->clearUpdateRanges();
        return Value::undefined();
    };
    b.methods["setComponent"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setComponent(jsIndex(a.at(0)),
                                                jsComponent(a.at(1)), number(a.at(2)));
        return chain();
    };
    b.methods["setX"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setX(jsIndex(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.methods["setY"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setY(jsIndex(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.methods["setZ"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setZ(jsIndex(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.methods["setW"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setW(jsIndex(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.methods["setXY"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setXY(jsIndex(a.at(0)), number(a.at(1)),
                                         number(a.at(2)));
        return chain();
    };
    b.methods["setXYZ"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setXYZ(jsIndex(a.at(0)), number(a.at(1)),
                                          number(a.at(2)), number(a.at(3)));
        return chain();
    };
    b.methods["setXYZW"] = [](void* self, const Args& a, Store&) {
        as<BufferAttribute>(self)->setXYZW(jsIndex(a.at(0)), number(a.at(1)),
                                           number(a.at(2)), number(a.at(3)), number(a.at(4)));
        return chain();
    };
    for (const bool copy : {false, true}) {
        b.methods[copy ? "copyArray" : "set"] = [copy](void* self, const Args& a, Store&) {
            auto& attribute = *as<BufferAttribute>(self);
            const Value& source = a.at(0);
            if (source.kind != Value::Kind::Numbers) throw Unsupported{"expected an array of numbers"};
            // TypedArray.set converts the offset to an integer, with NaN becoming zero.
            const double start = copy ? 0 : std::trunc(optional(a, 1, 0));
            if (start < 0 || start > double(attribute.store->count())) throw Unsupported{"offset outside attribute"};
            const uint64_t offset = std::isnan(start) ? 0 : static_cast<uint64_t>(start);
            const auto write = [&](std::span<const double> values) {
                return copy ? attribute.copyArray(values) : attribute.set(values, offset);
            };
            if (!(source.bytes.empty() ? write(source.numbers) : write(typedArrayNumbers(source.text, source.bytes))))
                throw Unsupported{"source exceeds attribute length"};
            return chain();
        };
    }
    b.methods["copyAt"] = [](void* self, const Args& a, Store& store) {
        as<BufferAttribute>(self)->copyAt(jsIndex(a.at(0)),
                                          attributeArg(store, a.at(1)), jsIndex(a.at(2)));
        return chain();
    };
    b.methods["applyMatrix3"] = [](void* self, const Args& a, Store& store) {
        as<BufferAttribute>(self)->applyMatrix3(store.ref<Matrix3>(a.at(0), "Matrix3"));
        return chain();
    };
    b.methods["applyMatrix4"] = [](void* self, const Args& a, Store& store) {
        as<BufferAttribute>(self)->applyMatrix4(store.ref<Matrix4>(a.at(0), "Matrix4"));
        return chain();
    };
    b.methods["applyNormalMatrix"] = [](void* self, const Args& a, Store& store) {
        as<BufferAttribute>(self)->applyNormalMatrix(store.ref<Matrix3>(a.at(0), "Matrix3"));
        return chain();
    };
    b.methods["transformDirection"] = [](void* self, const Args& a, Store& store) {
        as<BufferAttribute>(self)->transformDirection(store.ref<Matrix4>(a.at(0), "Matrix4"));
        return chain();
    };
}

// ----------------------------------------------------------------- BufferGeometry

IndirectOffset indirectOffsetOf(const Value& value) {
    if (value.kind == Value::Kind::Number) return value.number;
    if (value.kind == Value::Kind::Numbers) return IndirectOffset(value.numbers);
    if (value.kind == Value::Kind::Array) {
        std::vector<double> offsets;
        for (const auto& item : value.items) offsets.push_back(number(item));
        return IndirectOffset(std::move(offsets));
    }
    throw Unsupported{"indirectOffset requires a number or an array of numbers"};
}

void registerBufferGeometry(ClassBinding& b) {
    b.ctor = [](const Args&, Store&) {
        return std::static_pointer_cast<void>(std::make_shared<BufferGeometry>());
    };
    b.getters["type"] = [](void* self) { return string(as<BufferGeometry>(self)->type); };
    b.getters["name"] = [](void* self) { return string(as<BufferGeometry>(self)->name); };
    b.setters["name"] = [](void* self, const Value& v) { as<BufferGeometry>(self)->name = v.text; };
    b.getters["id"] = [](void* self) { return Value::of(double(as<BufferGeometry>(self)->id)); };
    b.getters["uuid"] = [](void* self) { return string(as<BufferGeometry>(self)->uuid); };
    b.getters["revision"] = [](void* self) { return Value::of(double(as<BufferGeometry>(self)->revision())); };
    b.getters["drawRange.start"] = [](void* self) { return Value::of(as<BufferGeometry>(self)->drawRange.start); };
    b.getters["drawRange.count"] = [](void* self) { return Value::of(as<BufferGeometry>(self)->drawRange.count); };
    // Flat triples preserve non-finite counts that the JSON fixture view cannot encode.
    b.getters["__tnGroups"] = [](void* self) { return Value::list(as<BufferGeometry>(self)->groupValues()); };
    b.setters["__tnGroups"] = [](void* self, const Value& value) {
        if (value.kind != Value::Kind::Numbers || !value.bytes.empty() ||
            !as<BufferGeometry>(self)->setGroupValues(value.numbers))
            throw Unsupported{"__tnGroups requires numeric start, count, materialIndex triples"};
    };
    b.getters["groups"] = [](void* self) { return string(as<BufferGeometry>(self)->groupsJson()); };
    // Every attribute name, one per line: the web surface lists `attributes` with one call.
    b.getters["__attributeNames"] = [](void* self) {
        std::string names;
        bool first = true;
        const auto& order = as<BufferGeometry>(self)->attributeOrder;
        for (const auto& name : order) {
            // Empty and multiline keys cannot be represented by the compact wire format.
            if (name.empty() || name.find('\n') != std::string::npos) {
                std::vector<Value> keys;
                for (const auto& key : order) keys.push_back(string(key));
                return Value::array(std::move(keys));
            }
            if (!first) names += '\n';
            names += name;
            first = false;
        }
        return string(std::move(names));
    };
    // Every attribute by name as [attribute, its `__shape`]: the web surface answers a geometry's
    // getAttribute, hasAttribute and shape reads with one call.
    b.members["__attributes"] = [](void* self, const Args&, Store& store) {
        std::vector<std::pair<std::string, Value>> attributes;
        for (const auto& [name, attribute] : as<BufferGeometry>(self)->attributes)
            attributes.emplace_back(name, Value::array({shareAttribute(store, attribute), shapeOf(*attribute)}));
        return Value::record(std::move(attributes));
    };
    b.setters["attributes"] = [](void* self, const Value& v, Store& store) {
        if (v.kind != Value::Kind::Record) throw Unsupported{"geometry.attributes must be an object"};
        auto* geometry = as<BufferGeometry>(self);
        std::map<std::string, std::shared_ptr<BufferAttribute>> attributes;
        std::vector<std::string> order;
        for (const auto& [name, attribute] : v.fields) {
            if (!attributes.contains(name)) order.push_back(name);
            attributes[name] = sharedAttributeArg(store, attribute);
        }
        geometry->attributes = std::move(attributes);
        geometry->attributeOrder = std::move(order);
        geometry->bumpRevision();
    };
    b.getters["parameters"] = [](void* self) {
        const std::string json = as<BufferGeometry>(self)->parametersJson();
        if (json.empty() && as<BufferGeometry>(self)->type == "BufferGeometry") return Value::undefined();
        if (json.empty()) throw Unsupported{"this geometry has no parameters"};
        size_t at = 0;
        return parameterValue(json, at);
    };
    for (const char* field : {"width", "height", "depth", "widthSegments", "heightSegments", "depthSegments",
                              "radius", "radiusTop", "radiusBottom", "radialSegments", "segments",
                              "openEnded", "phiStart", "phiLength", "thetaStart", "thetaLength",
                              "thetaSegments", "phiSegments", "innerRadius", "outerRadius", "tube",
                              "tubularSegments", "arc", "detail", "capSegments", "points", "p", "q"}) {
        b.getters[std::string("parameters.") + field] = [field](void* self) {
            const auto& parameters = as<BufferGeometry>(self)->parameters;
            const auto found = parameters.find(field);
            if (found == parameters.end()) return Value{};
            size_t at = 0;
            return parameterValue(found->second, at);
        };
    }
    b.getters["attributes.position.array"] = [](void* self) {
        return attributeArray(*as<BufferGeometry>(self), "position");
    };
    b.getters["attributes.normal.array"] = [](void* self) {
        return attributeArray(*as<BufferGeometry>(self), "normal");
    };
    b.getters["attributes.uv.array"] = [](void* self) {
        return attributeArray(*as<BufferGeometry>(self), "uv");
    };
    b.getters["attributes.color.array"] = [](void* self) {
        return attributeArray(*as<BufferGeometry>(self), "color");
    };
    b.getters["index.array"] = [](void* self) {
        const std::shared_ptr<BufferAttribute> index = as<BufferGeometry>(self)->index;
        if (index == nullptr) throw Unsupported{"this geometry has no index"};
        return numbers(index->toNumbers());
    };
    b.getters["boundingSphere.radius"] = [](void* self) {
        const std::shared_ptr<Sphere> sphere = as<BufferGeometry>(self)->boundingSphere;
        if (sphere == nullptr) throw Unsupported{"computeBoundingSphere() has not run"};
        return Value::of(sphere->radius);
    };
    b.getters["boundingSphere.center.x"] = [](void* self) {
        const std::shared_ptr<Sphere> sphere = as<BufferGeometry>(self)->boundingSphere;
        if (sphere == nullptr) throw Unsupported{"computeBoundingSphere() has not run"};
        return Value::of(sphere->center.x);
    };
    b.getters["boundingSphere.center.y"] = [](void* self) {
        const std::shared_ptr<Sphere> sphere = as<BufferGeometry>(self)->boundingSphere;
        if (sphere == nullptr) throw Unsupported{"computeBoundingSphere() has not run"};
        return Value::of(sphere->center.y);
    };
    b.getters["boundingSphere.center.z"] = [](void* self) {
        const std::shared_ptr<Sphere> sphere = as<BufferGeometry>(self)->boundingSphere;
        if (sphere == nullptr) throw Unsupported{"computeBoundingSphere() has not run"};
        return Value::of(sphere->center.z);
    };
    for (int i = 0; i < 3; ++i) {
        b.getters[std::string("boundingBox.min.") + "xyz"[i]] = [i](void* self) {
            const std::shared_ptr<Box3> box = as<BufferGeometry>(self)->boundingBox;
            if (box == nullptr) throw Unsupported{"computeBoundingBox() has not run"};
            return Value::of(i == 0 ? box->min.x : (i == 1 ? box->min.y : box->min.z));
        };
        b.getters[std::string("boundingBox.max.") + "xyz"[i]] = [i](void* self) {
            const std::shared_ptr<Box3> box = as<BufferGeometry>(self)->boundingBox;
            if (box == nullptr) throw Unsupported{"computeBoundingBox() has not run"};
            return Value::of(i == 0 ? box->max.x : (i == 1 ? box->max.y : box->max.z));
        };
    }

    b.members["attributes.position"] = [](void* self, const Args&, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        return shareAttribute(store, geometry->getAttribute("position"));
    };
    b.members["attributes.normal"] = [](void* self, const Args&, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        return shareAttribute(store, geometry->getAttribute("normal"));
    };
    b.members["attributes.uv"] = [](void* self, const Args&, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        return shareAttribute(store, geometry->getAttribute("uv"));
    };
    b.members["index"] = [](void* self, const Args&, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        return shareAttribute(store, geometry->index);
    };
    b.members["indirect"] = [](void* self, const Args&, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        return shareAttribute(store, geometry->indirect);
    };
    b.getters["indirectOffset"] = [](void* self) {
        const auto& offset = as<BufferGeometry>(self)->indirectOffset;
        return offset.list ? Value::list(*offset.list) : Value::of(offset.scalar);
    };
    // three keeps both fields writable; a game that assigns either reaches the engine as setIndirect does.
    b.setters["indirect"] = [](void* self, const Value& value, Store& store) {
        as<BufferGeometry>(self)->indirect = value.kind == Value::Kind::Ref ? sharedAttributeArg(store, value) : nullptr;
    };
    b.setters["indirectOffset"] = [](void* self, const Value& value) {
        as<BufferGeometry>(self)->indirectOffset = indirectOffsetOf(value);
    };
    b.members["boundingBox"] = [](void* self, const Args&, Store& store) {
        return store.share("Box3", as<BufferGeometry>(self)->boundingBox);
    };
    b.members["boundingSphere"] = [](void* self, const Args&, Store& store) {
        return store.share("Sphere", as<BufferGeometry>(self)->boundingSphere);
    };
    // three lets a game assign (or clear) either bound: a particle cloud sets the box it measured.
    b.setters["boundingBox"] = [](void* self, const Value& value, Store& store) {
        as<BufferGeometry>(self)->boundingBox = value.kind == Value::Kind::Null ? nullptr : store.shared<Box3>(value, "Box3");
    };
    b.setters["boundingSphere"] = [](void* self, const Value& value, Store& store) {
        as<BufferGeometry>(self)->boundingSphere = value.kind == Value::Kind::Null ? nullptr : store.shared<Sphere>(value, "Sphere");
    };

    b.methods["setIndex"] = [](void* self, const Args& a, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        if (!a.empty() && a.at(0).kind == Value::Kind::Ref) {
            geometry->setIndex(sharedAttributeArg(store, a.at(0)));
        } else if (!a.empty() && a.at(0).kind == Value::Kind::Numbers) {
            geometry->setIndex(BufferAttribute::fromIndexNumbers(a.at(0).numbers));
        } else if (!a.empty() && a.at(0).kind == Value::Kind::Null) {
            geometry->setIndex(nullptr);  // three: setIndex(null) removes the index
        } else {
            throw Unsupported{"setIndex needs a BufferAttribute, an array or null"};
        }
        return chain();
    };
    b.methods["getIndex"] = [](void* self, const Args&, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        if (geometry->index == nullptr) return Value{};
        return shareAttribute(store, geometry->index);
    };
    // morphAttributes.position / .normal as an array of attributes, and morphTargetsRelative.
    for (const bool normals : {false, true}) {
        b.setters[normals ? "morphAttributes.normal" : "morphAttributes.position"] =
            [normals](void* self, const Value& v, Store& store) {
                std::vector<std::shared_ptr<BufferAttribute>> targets;
                for (const Value& ref : refsOf(v)) targets.push_back(sharedAttributeArg(store, ref));
                BufferGeometry* geometry = as<BufferGeometry>(self);
                (normals ? geometry->morphNormals : geometry->morphPositions) = std::move(targets);
                geometry->bumpRevision();  // a render cache held for the revision reads the morph lists
            };
    }
    b.getters["morphTargetsRelative"] = [](void* self) { return Value::of(as<BufferGeometry>(self)->morphTargetsRelative); };
    b.setters["morphTargetsRelative"] = [](void* self, const Value& v) {
        as<BufferGeometry>(self)->morphTargetsRelative = v.kind == Value::Kind::Bool ? v.flag : number(v) != 0;
    };
    // three's setFromPoints: Vector3 or Vector2 points (z reads 0) fill `position`, or overwrite the
    // positions already there up to the shorter of the two.
    b.methods["setFromPoints"] = [](void* self, const Args& a, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        std::vector<double> xyz;
        for (const Value& ref : refsOf(a.at(0))) {
            Object* found = store.find(ref);
            if (found != nullptr && found->cls == "Vector3") {
                const auto* point = static_cast<const Vector3*>(found->ptr.get());
                xyz.insert(xyz.end(), {point->x, point->y, point->z});
            } else if (found != nullptr && found->cls == "Vector2") {
                const auto* point = static_cast<const Vector2*>(found->ptr.get());
                xyz.insert(xyz.end(), {point->x, point->y, 0.0});
            } else {
                throw Unsupported{"setFromPoints needs Vector3 or Vector2 points"};
            }
        }
        const std::shared_ptr<BufferAttribute> position = geometry->getAttribute("position");
        if (position == nullptr) {
            geometry->setAttribute("position", BufferAttribute::fromDoubles(Scalar::F32, xyz, 3));
        } else {
            const uint64_t shared = std::min<uint64_t>(xyz.size() / 3, position->count());
            for (uint64_t i = 0; i < shared; ++i) position->setXYZ(i, xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]);
            position->setNeedsUpdate();
        }
        return chain();
    };
    b.methods["setAttribute"] = [](void* self, const Args& a, Store& store) {
        if (a.at(0).kind != Value::Kind::String) throw Unsupported{"setAttribute needs a name"};
        as<BufferGeometry>(self)->setAttribute(a.at(0).text, sharedAttributeArg(store, a.at(1)));
        return chain();
    };
    b.methods["copyAttributesFrom"] = [](void* self, const Args& a, Store& store) {
        if (a.empty()) throw Unsupported{"copyAttributesFrom needs a BufferGeometry"};
        Object* found = store.find(a.at(0));
        if (found == nullptr || found->cls != "BufferGeometry") throw Unsupported{"argument is not a BufferGeometry"};
        auto* geometry = as<BufferGeometry>(self);
        const auto& source = *static_cast<BufferGeometry*>(found->ptr.get());
        geometry->attributes = source.attributes;
        geometry->attributeOrder = source.attributeOrder;
        geometry->bumpRevision();
        return Value::undefined();
    };
    // mergeGeometries' index and attributes in one call: (parts, indexed, attribute names), and
    // BufferGeometry::mergeFrom's answer. A merge in JS reads each part's arrays across the boundary.
    b.methods["__mergeFrom"] = [](void* self, const Args& a, Store& store) {
        std::vector<const BufferGeometry*> parts;
        for (const Value& ref : refsOf(a.at(0))) parts.push_back(&geometryArg(store, ref));
        std::vector<std::string> names;
        for (const Value& name : a.at(2).items) {
            if (name.kind != Value::Kind::String) throw Unsupported{"__mergeFrom needs attribute names"};
            names.push_back(name.text);
        }
        if (parts.empty() || names.empty()) return string("?");
        return string(as<BufferGeometry>(self)->mergeFrom(parts, a.at(1).flag, names));
    };
    b.methods["getAttribute"] = [](void* self, const Args& a, Store& store) {
        const std::shared_ptr<BufferAttribute> attribute = as<BufferGeometry>(self)->getAttribute(a.at(0).text);
        if (attribute == nullptr) return Value{};
        return shareAttribute(store, attribute);
    };
    b.methods["deleteAttribute"] = [](void* self, const Args& a, Store&) {
        as<BufferGeometry>(self)->deleteAttribute(a.at(0).text);
        return chain();
    };
    b.methods["hasAttribute"] = [](void* self, const Args& a, Store&) {
        return Value::of(as<BufferGeometry>(self)->hasAttribute(a.at(0).text));
    };
    b.methods["addGroup"] = [](void* self, const Args& a, Store&) {
        // addGroup( start, count, materialIndex = 0 ); a missing count is Infinity in practice (three
        // passes it through), and the numbers stay JS numbers.
        as<BufferGeometry>(self)->addGroup(number(a.at(0)), optional(a, 1, std::numeric_limits<double>::infinity()),
                                           optional(a, 2, 0));
        return Value::undefined();
    };
    b.methods["clearGroups"] = [](void* self, const Args&, Store&) {
        as<BufferGeometry>(self)->clearGroups();
        return Value::undefined();
    };
    b.methods["setDrawRange"] = [](void* self, const Args& a, Store&) {
        as<BufferGeometry>(self)->setDrawRange(number(a.at(0)), number(a.at(1)));
        return Value::undefined();
    };
    b.methods["setIndirect"] = [](void* self, const Args& a, Store& store) {
        BufferGeometry* geometry = as<BufferGeometry>(self);
        const Value& attribute = a.at(0);
        geometry->setIndirect(attribute.kind == Value::Kind::Ref ? sharedAttributeArg(store, attribute) : nullptr,
                              a.size() < 2 || a[1].kind == Value::Kind::Undefined ? IndirectOffset{} : indirectOffsetOf(a[1]));
        return chain();
    };
    b.methods["getIndirect"] = [](void* self, const Args&, Store& store) {
        return shareAttribute(store, as<BufferGeometry>(self)->indirect);
    };
    b.methods["computeBoundingBox"] = [](void* self, const Args&, Store&) {
        as<BufferGeometry>(self)->computeBoundingBox();
        return Value::undefined();
    };
    b.methods["computeBoundingSphere"] = [](void* self, const Args&, Store&) {
        as<BufferGeometry>(self)->computeBoundingSphere();
        return Value::undefined();
    };
    b.methods["computeTangents"] = [](void* self, const Args&, Store&) {
        const auto result = as<BufferGeometry>(self)->computeTangents();
        if (result == BufferGeometry::TangentResult::InvalidIndex)
            throw Unsupported{"computeTangents needs complete triangles with valid vertex indices"};
        // The public facade reports missing inputs on the host console, as three does.
        if (result == BufferGeometry::TangentResult::MissingAttributes) return Value::of(false);
        return Value::undefined();
    };
    b.methods["computeVertexNormals"] = [](void* self, const Args&, Store&) {
        as<BufferGeometry>(self)->computeVertexNormals();
        return Value::undefined();
    };
    b.methods["normalizeNormals"] = [](void* self, const Args&, Store&) {
        as<BufferGeometry>(self)->normalizeNormals();
        return Value::undefined();
    };
    b.methods["applyMatrix4"] = [](void* self, const Args& a, Store& store) {
        as<BufferGeometry>(self)->applyMatrix4(store.ref<Matrix4>(a.at(0), "Matrix4"));
        return chain();
    };
    b.methods["applyQuaternion"] = [](void* self, const Args& a, Store& store) {
        Matrix4 matrix;
        matrix.makeRotationFromQuaternion(store.ref<Quaternion>(a.at(0), "Quaternion"));
        as<BufferGeometry>(self)->applyMatrix4(matrix);
        return chain();
    };
    // three's lookAt(vector): an Object3D at the origin looks at the vector, and its matrix is applied.
    b.methods["lookAt"] = [](void* self, const Args& a, Store& store) {
        Matrix4 look;
        look.lookAt(store.ref<Vector3>(a.at(0), "Vector3"), Vector3(), Vector3(0, 1, 0));
        Quaternion rotation;
        rotation.setFromRotationMatrix(look);
        Matrix4 matrix;
        matrix.compose(Vector3(), rotation, Vector3(1, 1, 1));
        as<BufferGeometry>(self)->applyMatrix4(matrix);
        return chain();
    };
    b.methods["copy"] = [](void* self, const Args& a, Store& store) {
        const Object* found = store.find(a.at(0));
        if (found == nullptr || !found->cls.ends_with("Geometry")) throw Unsupported{"copy takes a BufferGeometry"};
        const auto& source = *static_cast<const BufferGeometry*>(found->ptr.get());
        auto& geometry = *as<BufferGeometry>(self);
        if (geometry.type == "WireframeGeometry") {
            for (auto* input = source.wireSource.get(); input; input = input->wireSource.get())
                if (input == &geometry) throw Unsupported{"cyclic WireframeGeometry parameters"};
            geometry.wireSource = source.wireSource;
        }
        geometry.lathePoints = source.lathePoints;
        geometry.copy(source);
        geometry.parameters = source.parameters;  // a generator's copy() keeps its parameters
        geometry.shapeParameters = source.shapeParameters;
        geometry.extrudeParameters = source.extrudeParameters;
        geometry.tubeData = source.tubeData;
        return chain();
    };
    b.methods["translate"] = [](void* self, const Args& a, Store&) {
        as<BufferGeometry>(self)->translate(number(a.at(0)), number(a.at(1)), number(a.at(2)));
        return chain();
    };
    b.methods["rotateX"] = [](void* self, const Args& a, Store&) {
        as<BufferGeometry>(self)->rotateX(number(a.at(0)));
        return chain();
    };
    b.methods["rotateY"] = [](void* self, const Args& a, Store&) {
        as<BufferGeometry>(self)->rotateY(number(a.at(0)));
        return chain();
    };
    b.methods["rotateZ"] = [](void* self, const Args& a, Store&) {
        as<BufferGeometry>(self)->rotateZ(number(a.at(0)));
        return chain();
    };
    b.methods["scale"] = [](void* self, const Args& a, Store&) {
        as<BufferGeometry>(self)->scale(number(a.at(0)), number(a.at(1)), number(a.at(2)));
        return chain();
    };
    b.methods["center"] = [](void* self, const Args&, Store&) {
        as<BufferGeometry>(self)->center();
        return chain();
    };
    b.methods["toNonIndexed"] = [](void* self, const Args&, Store& store) {
        std::shared_ptr<BufferGeometry> nonIndexed = as<BufferGeometry>(self)->toNonIndexed();
        if (nonIndexed == nullptr) return chain();
        return store.adopt("BufferGeometry", std::static_pointer_cast<void>(nonIndexed));
    };
    // three's clone(): a geometry of the same class and parameters holding copies of every array.
    b.methods["clone"] = [](void* self, const Args&, Store& store) {
        std::shared_ptr<BufferGeometry> copy = as<BufferGeometry>(self)->clone();
        const std::string type = copy->type;
        return store.adopt(type, std::static_pointer_cast<void>(copy));
    };
    b.methods["dispose"] = [](void* self, const Args&, Store&) {
        as<BufferGeometry>(self)->dispose();
        return Value{Value::Kind::Undefined};
    };
    // three's BufferGeometry extends EventDispatcher and dispatches `dispose`; a game hooks it to free
    // whatever it derived from the geometry, which the engine cannot know about.
    registerEventBindings(
        b, [](void* self) -> EventDispatcher* { return static_cast<EventDispatcher*>(as<BufferGeometry>(self)); },
        {"dispose"});
    // morphAttributes.position / .normal read back as three's arrays of the attributes themselves.
    for (const bool normals : {false, true}) {
        b.members[normals ? "morphAttributes.normal" : "morphAttributes.position"] =
            [normals](void* self, const Args&, Store& store) {
                std::vector<Value> targets;
                const BufferGeometry* geometry = as<BufferGeometry>(self);
                for (const auto& target : normals ? geometry->morphNormals : geometry->morphPositions)
                    targets.push_back(shareAttribute(store, target));
                return Value::array(std::move(targets));
            };
    }
}

// -------------------------------------------------------------------- generators

template <typename Make>
void registerGenerator(Registry& classes, const char* name, Make make) {
    ClassBinding& b = classes[name];
    // A generator is a BufferGeometry in three, so it carries every base getter and method.
    registerBufferGeometry(b);
    b.ctor = [make](const Args& a, Store&) { return std::static_pointer_cast<void>(make(a)); };
}

void registerGeometryGenerators(Registry& classes) {
    registerGenerator(classes, "PlaneGeometry", [](const Args& a) {
        return makePlaneGeometry(optional(a, 0, 1), optional(a, 1, 1), optional(a, 2, 1),
                                 optional(a, 3, 1));
    });
    registerGenerator(classes, "BoxGeometry", [](const Args& a) {
        return makeBoxGeometry(optional(a, 0, 1), optional(a, 1, 1), optional(a, 2, 1), optional(a, 3, 1),
                               optional(a, 4, 1), optional(a, 5, 1));
    });
    registerGenerator(classes, "RoundedBoxGeometry", [](const Args& a) {
        return makeRoundedBoxGeometry(optional(a, 0, 1), optional(a, 1, 1), optional(a, 2, 1), optional(a, 3, 2),
                                      optional(a, 4, 0.1));
    });
    registerGenerator(classes, "SphereGeometry", [](const Args& a) {
        return makeSphereGeometry(optional(a, 0, 1), optional(a, 1, 32), optional(a, 2, 16),
                                  optional(a, 3, 0), optional(a, 4, 6.283185307179586),
                                  optional(a, 5, 0), optional(a, 6, 3.141592653589793));
    });
    registerGenerator(classes, "CylinderGeometry", [](const Args& a) {
        return makeCylinderGeometry(optional(a, 0, 1), optional(a, 1, 1), optional(a, 2, 1),
                                    optional(a, 3, 32), optional(a, 4, 1), boolean(a, 5, false),
                                    optional(a, 6, 0), optional(a, 7, 6.283185307179586));
    });
    registerGenerator(classes, "ConeGeometry", [](const Args& a) {
        return makeConeGeometry(optional(a, 0, 1), optional(a, 1, 1), optional(a, 2, 32),
                                optional(a, 3, 1), boolean(a, 4, false), optional(a, 5, 0),
                                optional(a, 6, 6.283185307179586));
    });
    registerGenerator(classes, "CircleGeometry", [](const Args& a) {
        return makeCircleGeometry(optional(a, 0, 1), optional(a, 1, 32), optional(a, 2, 0),
                                  optional(a, 3, 6.283185307179586));
    });
    registerGenerator(classes, "IcosahedronGeometry", [](const Args& a) {
        return makeIcosahedronGeometry(optional(a, 0, 1), optional(a, 1, 0));
    });
    registerGenerator(classes, "CapsuleGeometry", [](const Args& a) {
        return makeCapsuleGeometry(optional(a, 0, 1), optional(a, 1, 1), optional(a, 2, 4),
                                   optional(a, 3, 8), optional(a, 4, 1));
    });
    registerGenerator(classes, "DodecahedronGeometry", [](const Args& a) {
        return makeDodecahedronGeometry(optional(a, 0, 1), optional(a, 1, 0));
    });
    registerGenerator(classes, "OctahedronGeometry", [](const Args& a) {
        return makeOctahedronGeometry(optional(a, 0, 1), optional(a, 1, 0));
    });
    registerGenerator(classes, "TetrahedronGeometry", [](const Args& a) {
        return makeTetrahedronGeometry(optional(a, 0, 1), optional(a, 1, 0));
    });
    // three's PolyhedronGeometry(vertices, indices, radius, detail): flat arrays, three numbers a vertex and
    // three indices a face. three reads NaN for a short array or an index past the vertices; the engine refuses it.
    registerGenerator(classes, "PolyhedronGeometry", [](const Args& a) {
        const auto listOf = [&a](size_t at) {
            static const std::vector<double> none;
            return a.size() > at && a.at(at).kind == Value::Kind::Numbers ? a.at(at).numbers : none;
        };
        const std::vector<double> vertices = listOf(0), faces = listOf(1);
        if (vertices.size() % 3 != 0 || faces.size() % 3 != 0)
            throw Unsupported{"PolyhedronGeometry needs vertices and indices in groups of three"};
        std::vector<uint32_t> indices;
        for (const double index : faces) {
            if (!(index >= 0 && index < static_cast<double>(vertices.size() / 3)) || index != std::floor(index))
                throw Unsupported{"PolyhedronGeometry has an index that names no vertex"};
            indices.push_back(static_cast<uint32_t>(index));
        }
        auto geometry = makePolyhedronGeometry(vertices, indices, optional(a, 2, 1), optional(a, 3, 0));
        const auto json = [](const std::vector<double>& values) {
            std::string out = "[";
            for (size_t i = 0; i < values.size(); ++i) out += (i ? "," : "") + jsNumber(values[i]);
            return out + "]";
        };
        geometry->parameters["vertices"] = json(vertices);
        geometry->parameters["indices"] = json(faces);
        return geometry;
    });
    // three's WireframeGeometry(geometry): the edges of the geometry's triangles, each once, drawn as lines.
    ClassBinding& wireframe = classes["WireframeGeometry"];
    registerBufferGeometry(wireframe);
    wireframe.ctor = [](const Args& a, Store& store) {
        if (a.empty() || a.at(0).kind == Value::Kind::Undefined || a.at(0).kind == Value::Kind::Null)
            return std::static_pointer_cast<void>(makeWireframeGeometry(nullptr));
        const BufferGeometry& source = geometryArg(store, a.at(0));
        if (!source.getAttribute("position")) throw Unsupported{"WireframeGeometry needs a geometry with a position attribute"};
        auto geometry = makeWireframeGeometry(&source);
        geometry->wireSource = std::static_pointer_cast<BufferGeometry>(store.find(a.at(0))->ptr);
        return std::static_pointer_cast<void>(geometry);
    };
    wireframe.getters.erase("parameters");
    wireframe.members["parameters"] = [](void* self, const Args&, Store& store) {
        const auto& source = as<BufferGeometry>(self)->wireSource;
        return Value::record({{"geometry", source ? store.share(source->type, source) : Value{}}});
    };
    registerGenerator(classes, "TorusGeometry", [](const Args& a) {
        return makeTorusGeometry(optional(a, 0, 1), optional(a, 1, 0.4), optional(a, 2, 12),
                                 optional(a, 3, 48), optional(a, 4, 6.283185307179586),
                                 optional(a, 5, 0), optional(a, 6, 6.283185307179586));
    });
    registerGenerator(classes, "TorusKnotGeometry", [](const Args& a) {
        return makeTorusKnotGeometry(optional(a, 0, 1), optional(a, 1, 0.4), optional(a, 2, 64),
                                     optional(a, 3, 8), optional(a, 4, 2), optional(a, 5, 3));
    });
    registerGenerator(classes, "RingGeometry", [](const Args& a) {
        return makeRingGeometry(optional(a, 0, 0.5), optional(a, 1, 1), optional(a, 2, 32),
                                optional(a, 3, 1), optional(a, 4, 0), optional(a, 5, 6.283185307179586));
    });
    // three's LatheGeometry(points, segments, phiStart, phiLength): points is an array of Vector2. A
    // one-point profile reads past its end in three, so it is refused rather than guessed.
    ClassBinding& lathe = classes["LatheGeometry"];
    registerBufferGeometry(lathe);
    lathe.ctor = [](const Args& a, Store& store) {
        auto refs = std::make_shared<std::vector<std::shared_ptr<Vector2>>>();
        if (a.empty() || a.at(0).kind == Value::Kind::Undefined) {
            for (Vector2 point : {Vector2{0, -0.5}, Vector2{0.5, 0}, Vector2{0, 0.5}})
                refs->push_back(std::make_shared<Vector2>(point));
        } else {
            for (const Value& ref : refsOf(a.at(0))) refs->push_back(store.shared<Vector2>(ref, "Vector2"));
            if (refs->size() == 1) throw Unsupported{"LatheGeometry needs at least two points"};
        }
        std::vector<Vector2> points;
        for (const auto& point : *refs) points.push_back(*point);
        auto geometry = makeLatheGeometry(points, optional(a, 1, 12), optional(a, 2, 0), optional(a, 3, 6.283185307179586));
        geometry->lathePoints = refs;
        return std::static_pointer_cast<void>(geometry);
    };
    lathe.getters.erase("parameters");
    lathe.members["parameters"] = [](void* self, const Args&, Store& store) {
        const auto& geometry = *as<BufferGeometry>(self);
        if (!geometry.lathePoints) throw Unsupported{"missing LatheGeometry profile"};
        std::vector<Value> points;
        for (const auto& point : *geometry.lathePoints) points.push_back(store.share("Vector2", point));
        auto params = Value::record({});
        for (const auto& [key, text] : geometry.parameters) {
            size_t at = 0;
            params.fields.emplace_back(key, key == "points" ? Value::array(std::move(points)) : parameterValue(text, at));
        }
        return params;
    };
}

// -------------------------------------------------------------------------------- curves

/** A Vector3 answer: written into the caller's target and returned, as three does, or a new one. */
Value vectorAnswer(const Vector3& value, const Args& a, size_t target, Store& store) {
    if (target < a.size() && a.at(target).kind != Value::Kind::Undefined && a.at(target).kind != Value::Kind::Null) {
        store.ref<Vector3>(a.at(target), "Vector3").copy(value);
        return a.at(target);
    }
    return store.adopt("Vector3", std::make_shared<Vector3>(value));
}

Value vectorList(const std::vector<Vector3>& values, Store& store) {
    std::vector<Value> out;
    for (const Vector3& value : values) out.push_back(store.adopt("Vector3", std::make_shared<Vector3>(value)));
    return Value::array(std::move(out));
}

std::string curveTypeArg(const Value& v) {
    if (v.kind != Value::Kind::String || (v.text != "centripetal" && v.text != "chordal" && v.text != "catmullrom"))
        throw Unsupported{"curveType must be centripetal, chordal or catmullrom"};
    return v.text;
}

template <typename C>
void bindArcCache(ClassBinding& b) {
    b.getters["__arcRevision"] = [](void* self) { return Value::of(double(as<C>(self)->arcRevision())); };
    b.getters["cacheArcLengths"] = [](void* self) {
        auto* curve = as<C>(self);
        return curve->arcRevision() ? Value::list(curve->cachedArcLengths()) : Value{};
    };
    b.methods["__editArcLengths"] = [](void* self, const Args& args, Store&) {
        const auto& v = args.at(0);
        if (!as<C>(self)->arcRevision() || v.kind != Value::Kind::Numbers || !v.bytes.empty())
            throw Unsupported{"expected a current arc-length cache and numeric array"};
        as<C>(self)->editArcLengths(v.numbers);
        return Value{};
    };
}

template <typename CurveType>
void registerCurve3(ClassBinding& b) {
    b.getters["type"] = [](void* self) { return string(as<CurveType>(self)->type); };
    b.getters["arcLengthDivisions"] = [](void* self) { return Value::of(as<CurveType>(self)->arcLengthDivisions); };
    b.setters["arcLengthDivisions"] = [](void* self, const Value& v) {
        as<CurveType>(self)->arcLengthDivisions = number(v);
    };
    b.getters["needsUpdate"] = [](void* self) { return Value::of(as<CurveType>(self)->needsUpdate); };
    b.setters["needsUpdate"] = [](void* self, const Value& v) { as<CurveType>(self)->needsUpdate = flag(v); };
    bindArcCache<CurveType>(b);
    b.methods["getPoint"] = [](void* self, const Args& a, Store& store) {
        return vectorAnswer(as<CurveType>(self)->getPoint(number(a.at(0))), a, 1, store);
    };
    b.methods["getPointAt"] = [](void* self, const Args& a, Store& store) {
        return vectorAnswer(as<CurveType>(self)->getPointAt(number(a.at(0))), a, 1, store);
    };
    b.methods["getTangent"] = [](void* self, const Args& a, Store& store) {
        return vectorAnswer(as<CurveType>(self)->getTangent(number(a.at(0))), a, 1, store);
    };
    b.methods["getTangentAt"] = [](void* self, const Args& a, Store& store) {
        return vectorAnswer(as<CurveType>(self)->getTangentAt(number(a.at(0))), a, 1, store);
    };
    // three's Curve.computeFrenetFrames(segments, closed): {tangents, normals, binormals}.
    b.methods["computeFrenetFrames"] = [](void* self, const Args& a, Store& store) {
        const FrenetFrames frames = computeFrenetFrames(*as<CurveType>(self), number(a.at(0)), boolean(a, 1, false));
        return Value::record({{"tangents", vectorList(frames.tangents, store)},
                              {"normals", vectorList(frames.normals, store)},
                              {"binormals", vectorList(frames.binormals, store)}});
    };
    b.methods["getPoints"] = [](void* self, const Args& a, Store& store) {
        return vectorList(as<CurveType>(self)->getPoints(optional(a, 0, 5)), store);
    };
    b.methods["getSpacedPoints"] = [](void* self, const Args& a, Store& store) {
        return vectorList(as<CurveType>(self)->getSpacedPoints(optional(a, 0, 5)), store);
    };
    b.methods["getLength"] = [](void* self, const Args&, Store&) {
        return Value::of(as<CurveType>(self)->getLength());
    };
    b.methods["getLengths"] = [](void* self, const Args& a, Store&) {
        const auto* curve = as<CurveType>(self);
        return numbers(curve->getLengths(optional(a, 0, curve->arcLengthDivisions)));
    };
    b.methods["updateArcLengths"] = [](void* self, const Args&, Store&) {
        as<CurveType>(self)->updateArcLengths();
        return Value::undefined();
    };
    b.methods["getUtoTmapping"] = [](void* self, const Args& a, Store&) {
        const double distance = a.size() > 1 && a.at(1).kind == Value::Kind::Number ? a.at(1).number : 0;
        return Value::of(as<CurveType>(self)->getUtoTmapping(number(a.at(0)), distance));
    };
}

// three's CatmullRomCurve3(points, closed, curveType, tension) and the Curve methods it inherits.
// Fewer than two points read past the array in three, so they are refused.
void registerCatmullRomCurve3(ClassBinding& b) {
    b.ctor = [](const Args& a, Store& store) {
        std::vector<std::shared_ptr<Vector3>> points;
        if (!a.empty() && a.at(0).kind != Value::Kind::Undefined)
            for (const Value& ref : refsOf(a.at(0))) points.push_back(store.shared<Vector3>(ref, "Vector3"));
        if (points.size() < 2) throw Unsupported{"CatmullRomCurve3 needs at least two points"};
        const bool closed = boolean(a, 1, false);
        const std::string curveType =
            a.size() > 2 && a.at(2).kind != Value::Kind::Undefined ? curveTypeArg(a.at(2)) : "centripetal";
        return std::static_pointer_cast<void>(
            std::make_shared<CatmullRomCurve3>(std::move(points), closed, curveType, optional(a, 3, 0.5)));
    };
    registerCurve3<CatmullRomCurve3>(b);
    b.getters["closed"] = [](void* self) { return Value::of(as<CatmullRomCurve3>(self)->closed); };
    b.setters["closed"] = [](void* self, const Value& v) { as<CatmullRomCurve3>(self)->closed = flag(v); };
    b.getters["curveType"] = [](void* self) { return string(as<CatmullRomCurve3>(self)->curveType); };
    b.setters["curveType"] = [](void* self, const Value& v) { as<CatmullRomCurve3>(self)->curveType = curveTypeArg(v); };
    b.getters["tension"] = [](void* self) { return Value::of(as<CatmullRomCurve3>(self)->tension); };
    b.setters["tension"] = [](void* self, const Value& v) { as<CatmullRomCurve3>(self)->tension = number(v); };
    b.members["points"] = [](void* self, const Args&, Store& store) {
        std::vector<Value> points;
        for (const auto& point : as<CatmullRomCurve3>(self)->points) points.push_back(store.share("Vector3", point));
        return Value::array(std::move(points));
    };
    // three's Curve.clone(): a new curve over copies of the points, not the same Vector3s.
    b.methods["clone"] = [](void* self, const Args&, Store& store) {
        const auto* curve = as<CatmullRomCurve3>(self);
        std::vector<std::shared_ptr<Vector3>> points;
        for (const auto& point : curve->points) points.push_back(std::make_shared<Vector3>(*point));
        auto copy = std::make_shared<CatmullRomCurve3>(std::move(points), curve->closed, curve->curveType, curve->tension);
        copy->arcLengthDivisions = curve->arcLengthDivisions;
        return store.adopt("CatmullRomCurve3", copy);
    };
}

/** A control point a 3D curve keeps as the caller's own Vector3, read and replaced as three's `curve.v0` is. */
template <typename C>
void bindPoint3(ClassBinding& b, const char* name, std::shared_ptr<Vector3> C::*point) {
    b.members[name] = [point](void* self, const Args&, Store& store) { return store.share("Vector3", as<C>(self)->*point); };
    b.setters[name] = [point](void* self, const Value& value, Store& store) {
        as<C>(self)->*point = store.shared<Vector3>(value, "Vector3");
    };
    for (int i = 0; i < 3; ++i) {
        const std::string path = std::string(name) + "." + "xyz"[i];
        b.getters[path] = [point, i, name](void* self) {
            const auto& pt = as<C>(self)->*point;
            if (!pt) throw Unsupported{std::string(name) + " is null"};
            return Value::of(i == 0 ? pt->x : (i == 1 ? pt->y : pt->z));
        };
        b.setters[path] = [point, i, name](void* self, const Value& value) {
            const auto& pt = as<C>(self)->*point;
            if (!pt) throw Unsupported{std::string(name) + " is null"};
            (i == 0 ? pt->x : (i == 1 ? pt->y : pt->z)) = number(value);
        };
    }
}

/** The Vector3 argument `index` of a 3D curve's constructor, or the new default three gives it. */
std::shared_ptr<Vector3> pointArg(const Args& a, size_t index, Store& store) {
    return index < a.size() && a.at(index).kind != Value::Kind::Undefined ? store.shared<Vector3>(a.at(index), "Vector3")
                                                                          : std::make_shared<Vector3>();
}

/** three's Curve.clone() for a curve over Vector3 control points: new curve, copied points. */
template <typename C, typename Make>
void cloneCurve3(ClassBinding& b, const char* cls, Make make) {
    b.methods["clone"] = [cls, make](void* self, const Args&, Store& store) {
        auto copy = make(*as<C>(self));
        copy->arcLengthDivisions = as<C>(self)->arcLengthDivisions;
        return store.adopt(cls, copy);
    };
}

std::shared_ptr<Vector3> copyOf(const std::shared_ptr<Vector3>& point) { return std::make_shared<Vector3>(*point); }

void registerQuadraticBezierCurve3(ClassBinding& b) {
    registerCurve3<QuadraticBezierCurve3>(b);
    b.getters["isQuadraticBezierCurve3"] = [](void*) { return Value::of(true); };
    b.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(
            std::make_shared<QuadraticBezierCurve3>(pointArg(a, 0, store), pointArg(a, 1, store), pointArg(a, 2, store)));
    };
    bindPoint3<QuadraticBezierCurve3>(b, "v0", &QuadraticBezierCurve3::v0);
    bindPoint3<QuadraticBezierCurve3>(b, "v1", &QuadraticBezierCurve3::v1);
    bindPoint3<QuadraticBezierCurve3>(b, "v2", &QuadraticBezierCurve3::v2);
    cloneCurve3<QuadraticBezierCurve3>(b, "QuadraticBezierCurve3", [](const QuadraticBezierCurve3& c) {
        return std::make_shared<QuadraticBezierCurve3>(copyOf(c.v0), copyOf(c.v1), copyOf(c.v2));
    });
}

void registerLineCurve3(ClassBinding& b) {
    registerCurve3<LineCurve3>(b);
    b.getters["isLineCurve3"] = [](void*) { return Value::of(true); };
    b.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(std::make_shared<LineCurve3>(pointArg(a, 0, store), pointArg(a, 1, store)));
    };
    bindPoint3<LineCurve3>(b, "v1", &LineCurve3::v1);
    bindPoint3<LineCurve3>(b, "v2", &LineCurve3::v2);
    cloneCurve3<LineCurve3>(b, "LineCurve3", [](const LineCurve3& c) {
        return std::make_shared<LineCurve3>(copyOf(c.v1), copyOf(c.v2));
    });
}

void registerCubicBezierCurve3(ClassBinding& b) {
    registerCurve3<CubicBezierCurve3>(b);
    b.getters["isCubicBezierCurve3"] = [](void*) { return Value::of(true); };
    b.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(std::make_shared<CubicBezierCurve3>(
            pointArg(a, 0, store), pointArg(a, 1, store), pointArg(a, 2, store), pointArg(a, 3, store)));
    };
    bindPoint3<CubicBezierCurve3>(b, "v0", &CubicBezierCurve3::v0);
    bindPoint3<CubicBezierCurve3>(b, "v1", &CubicBezierCurve3::v1);
    bindPoint3<CubicBezierCurve3>(b, "v2", &CubicBezierCurve3::v2);
    bindPoint3<CubicBezierCurve3>(b, "v3", &CubicBezierCurve3::v3);
    cloneCurve3<CubicBezierCurve3>(b, "CubicBezierCurve3", [](const CubicBezierCurve3& c) {
        return std::make_shared<CubicBezierCurve3>(copyOf(c.v0), copyOf(c.v1), copyOf(c.v2), copyOf(c.v3));
    });
}

// ------------------------------------------------------------------------------ Path, Shape

std::vector<Vector2> vector2s(const Value& v, Store& store) {
    std::vector<Vector2> points;
    for (const Value& ref : refsOf(v)) points.push_back(store.ref<Vector2>(ref, "Vector2"));
    return points;
}

/** A Path or a Shape argument, as the Path it is. */
std::shared_ptr<Path> pathArg(Store& store, const Value& v) {
    Object* found = store.find(v);
    if (found != nullptr && found->cls == "Shape") return std::static_pointer_cast<Shape>(found->ptr);
    if (found != nullptr && found->cls == "Path") return std::static_pointer_cast<Path>(found->ptr);
    throw Unsupported{"argument is not a Path or a Shape"};
}

// three's Path and Shape: the drawing commands, autoClose and getPoints. Shape adds `holes`, the
// caller's own paths. The commands take numbers, as three's do; a profile with no points is refused,
// as three reads its first point.
template <class P>
void bindCurvePath(ClassBinding& b);

// Generated clients access a Vector2 through its owner's component paths.
template <typename C>
void bindPointComponents(ClassBinding& b, const char* name, Vector2 C::*point) {
    for (auto lane : {&Vector2::x, &Vector2::y}) {
        const std::string path = std::string(name) + (lane == &Vector2::x ? ".x" : ".y");
        b.getters[path] = [point, lane](void* self) { return Value::of((as<C>(self)->*point).*lane); };
        b.setters[path] = [point, lane](void* self, const Value& value) { (as<C>(self)->*point).*lane = number(value); };
    }
}

template <class P>
void registerPath(ClassBinding& b) {
    bindCurvePath<P>(b);
    b.ctor = [](const Args& a, Store& store) {
        if (a.empty() || a.at(0).kind == Value::Kind::Undefined || a.at(0).kind == Value::Kind::Null)
            return std::static_pointer_cast<void>(std::make_shared<P>());
        const std::vector<Vector2> points = vector2s(a.at(0), store);
        if (points.empty()) throw Unsupported{"a Path's points must not be empty"};
        return std::static_pointer_cast<void>(std::make_shared<P>(points));
    };
    b.getters["type"] = [](void* self) { return string(as<P>(self)->type); };
    b.getters["autoClose"] = [](void* self) { return Value::of(as<P>(self)->autoClose); };
    b.setters["autoClose"] = [](void* self, const Value& v) { as<P>(self)->autoClose = flag(v); };
    b.methods["moveTo"] = [](void* self, const Args& a, Store&) {
        as<P>(self)->moveTo(number(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.methods["lineTo"] = [](void* self, const Args& a, Store&) {
        as<P>(self)->lineTo(number(a.at(0)), number(a.at(1)));
        return chain();
    };
    b.methods["quadraticCurveTo"] = [](void* self, const Args& a, Store&) {
        as<P>(self)->quadraticCurveTo(number(a.at(0)), number(a.at(1)), number(a.at(2)), number(a.at(3)));
        return chain();
    };
    b.methods["bezierCurveTo"] = [](void* self, const Args& a, Store&) {
        as<P>(self)->bezierCurveTo(number(a.at(0)), number(a.at(1)), number(a.at(2)), number(a.at(3)), number(a.at(4)),
                                   number(a.at(5)));
        return chain();
    };
    b.methods["splineThru"] = [](void* self, const Args& a, Store& store) {
        const std::vector<Vector2> points = vector2s(a.at(0), store);
        if (points.empty()) throw Unsupported{"splineThru needs points"};
        as<P>(self)->splineThru(points);
        return chain();
    };
    b.methods["setFromPoints"] = [](void* self, const Args& a, Store& store) {
        const std::vector<Vector2> points = vector2s(a.at(0), store);
        if (points.empty()) throw Unsupported{"setFromPoints needs points"};
        as<P>(self)->setFromPoints(points);
        return chain();
    };
    const auto supplied = [](const Args& a, size_t i) {
        return i < a.size() && a.at(i).kind != Value::Kind::Undefined;
    };
    const auto scalar = [supplied](const Args& a, size_t i, double fallback) {
        return supplied(a, i) ? number(a.at(i)) : fallback;
    };
    // Relative centers are added to currentPoint before EllipseCurve supplies defaults.
    constexpr double missing = std::numeric_limits<double>::quiet_NaN();
    constexpr double turn = 6.283185307179586;
    b.methods["arc"] = [scalar, supplied](void* self, const Args& a, Store&) {
        as<P>(self)->arc(scalar(a, 0, missing), scalar(a, 1, missing), scalar(a, 2, 1),
                         scalar(a, 3, 0), scalar(a, 4, turn), supplied(a, 5) && flag(a.at(5)));
        return chain();
    };
    b.methods["absarc"] = [scalar, supplied](void* self, const Args& a, Store&) {
        as<P>(self)->absarc(scalar(a, 0, 0), scalar(a, 1, 0), scalar(a, 2, 1),
                            scalar(a, 3, 0), scalar(a, 4, turn), supplied(a, 5) && flag(a.at(5)));
        return chain();
    };
    b.methods["ellipse"] = [scalar, supplied](void* self, const Args& a, Store&) {
        as<P>(self)->ellipse(scalar(a, 0, missing), scalar(a, 1, missing), scalar(a, 2, 1),
                             scalar(a, 3, 1), scalar(a, 4, 0), scalar(a, 5, turn),
                             supplied(a, 6) && flag(a.at(6)), scalar(a, 7, 0));
        return chain();
    };
    b.methods["absellipse"] = [scalar, supplied](void* self, const Args& a, Store&) {
        as<P>(self)->absellipse(scalar(a, 0, 0), scalar(a, 1, 0), scalar(a, 2, 1),
                                scalar(a, 3, 1), scalar(a, 4, 0), scalar(a, 5, turn),
                                supplied(a, 6) && flag(a.at(6)), scalar(a, 7, 0));
        return chain();
    };
    b.methods["closePath"] = [](void* self, const Args&, Store&) {
        if (as<P>(self)->curves.empty()) throw Unsupported{"closePath on a path with no curves"};
        as<P>(self)->closePath();
        return chain();
    };
    bindPointComponents<P>(b, "currentPoint", &P::currentPoint);
    fixedMember(b, "currentPoint", [](void* self, const Args&, Store& store) {
        return store.adoptAlias("Vector2", &as<P>(self)->currentPoint, self);
    });
}

void registerShape(ClassBinding& b) {
    registerPath<Shape>(b);
    b.members["holes"] = [](void* self, const Args&, Store& store) {
        std::vector<Value> holes;
        for (const auto& hole : as<Shape>(self)->holes)
            holes.push_back(store.share(dynamic_cast<Shape*>(hole.get()) ? "Shape" : "Path", hole));
        return Value::array(std::move(holes));
    };
    b.setters["holes"] = [](void* self, const Value& v, Store& store) {
        std::vector<std::shared_ptr<Path>> holes;
        for (const Value& ref : refsOf(v)) holes.push_back(pathArg(store, ref));
        as<Shape>(self)->holes = std::move(holes);
    };
}

// ---------------------------------------------------------------- 2D curves, CurvePath

/** A Vector2 answer: written into the caller's target and returned, as three does, or a new one. */
Value vector2Answer(const Vector2& value, const Args& a, size_t target, Store& store) {
    if (target < a.size() && a.at(target).kind != Value::Kind::Undefined && a.at(target).kind != Value::Kind::Null) {
        store.ref<Vector2>(a.at(target), "Vector2").copy(value);
        return a.at(target);
    }
    return store.adopt("Vector2", std::make_shared<Vector2>(value));
}

Value vector2List(const std::vector<Vector2>& values, Store& store) {
    std::vector<Value> out;
    for (const Vector2& value : values) out.push_back(store.adopt("Vector2", std::make_shared<Vector2>(value)));
    return Value::array(std::move(out));
}

// The Curve methods over Vector2: three's Curve is one class over both, so these are registerCurve3's twins.
template <typename C>
void registerCurve2(ClassBinding& b) {
    b.getters["type"] = [](void* self) { return string(as<C>(self)->type); };
    b.getters["arcLengthDivisions"] = [](void* self) { return Value::of(as<C>(self)->arcLengthDivisions); };
    b.setters["arcLengthDivisions"] = [](void* self, const Value& v) { as<C>(self)->arcLengthDivisions = number(v); };
    b.getters["needsUpdate"] = [](void* self) { return Value::of(as<C>(self)->needsUpdate); };
    b.setters["needsUpdate"] = [](void* self, const Value& v) { as<C>(self)->needsUpdate = flag(v); };
    bindArcCache<C>(b);
    b.methods["getPoint"] = [](void* self, const Args& a, Store& store) {
        return vector2Answer(as<C>(self)->getPoint(number(a.at(0))), a, 1, store);
    };
    b.methods["getPointAt"] = [](void* self, const Args& a, Store& store) {
        return vector2Answer(as<C>(self)->getPointAt(number(a.at(0))), a, 1, store);
    };
    b.methods["getTangent"] = [](void* self, const Args& a, Store& store) {
        return vector2Answer(as<C>(self)->getTangent(number(a.at(0))), a, 1, store);
    };
    b.methods["getTangentAt"] = [](void* self, const Args& a, Store& store) {
        return vector2Answer(as<C>(self)->getTangentAt(number(a.at(0))), a, 1, store);
    };
    b.methods["getPoints"] = [](void* self, const Args& a, Store& store) {
        return vector2List(as<C>(self)->getPoints(optional(a, 0, 5)), store);
    };
    b.methods["getSpacedPoints"] = [](void* self, const Args& a, Store& store) {
        return vector2List(as<C>(self)->getSpacedPoints(optional(a, 0, 5)), store);
    };
    b.methods["getLength"] = [](void* self, const Args&, Store&) { return Value::of(as<C>(self)->getLength()); };
    b.methods["getLengths"] = [](void* self, const Args& a, Store&) {
        const auto* curve = as<C>(self);
        return numbers(curve->getLengths(optional(a, 0, curve->arcLengthDivisions)));
    };
    b.methods["updateArcLengths"] = [](void* self, const Args&, Store&) {
        as<C>(self)->updateArcLengths();
        return Value::undefined();
    };
    b.methods["getUtoTmapping"] = [](void* self, const Args& a, Store&) {
        const double distance = a.size() > 1 && a.at(1).kind == Value::Kind::Number ? a.at(1).number : 0;
        return Value::of(as<C>(self)->getUtoTmapping(number(a.at(0)), distance));
    };
}

/** A Vector2 control point, which the curve holds by value: `curve.v1.x = 2` writes through, `curve.v1 = p` copies in. */
template <typename C>
void bindPoint2(ClassBinding& b, const char* name, Vector2 C::*point) {
    bindPointComponents(b, name, point);
    fixedMember(b, name, [point](void* self, const Args&, Store& store) {
        return store.adoptAlias("Vector2", &(as<C>(self)->*point), self);
    });
    b.setters[name] = [point](void* self, const Value& value, Store& store) {
        as<C>(self)->*point = store.ref<Vector2>(value, "Vector2");
    };
}

template <typename C>
void bindNumber(ClassBinding& b, const char* name, double C::*field) {
    b.getters[name] = [field](void* self) { return Value::of(as<C>(self)->*field); };
    b.setters[name] = [field](void* self, const Value& v) { as<C>(self)->*field = number(v); };
}

/** The constructor's Vector2 argument `index`, copied in (the curve holds its points by value), or three's default. */
Vector2 vector2Arg(const Args& a, size_t index, Store& store) {
    return index < a.size() && a.at(index).kind != Value::Kind::Undefined ? store.ref<Vector2>(a.at(index), "Vector2")
                                                                          : Vector2();
}

/** three's Curve.clone() for a curve over Vector2 control points: a new curve with its own copies. */
template <typename C, typename Make>
void cloneCurve2(ClassBinding& b, Make make) {
    b.methods["clone"] = [make](void* self, const Args&, Store& store) {
        auto copy = make(*as<C>(self));
        copy->arcLengthDivisions = as<C>(self)->arcLengthDivisions;
        return store.adopt(copy->type, copy);
    };
}

void registerLineCurve(ClassBinding& b) {
    registerCurve2<LineCurve>(b);
    b.getters["isLineCurve"] = [](void*) { return Value::of(true); };
    b.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(std::make_shared<LineCurve>(vector2Arg(a, 0, store), vector2Arg(a, 1, store)));
    };
    bindPoint2<LineCurve>(b, "v1", &LineCurve::v1);
    bindPoint2<LineCurve>(b, "v2", &LineCurve::v2);
    cloneCurve2<LineCurve>(b, [](const LineCurve& c) { return std::make_shared<LineCurve>(c.v1, c.v2); });
}

void registerQuadraticBezierCurve(ClassBinding& b) {
    registerCurve2<QuadraticBezierCurve>(b);
    b.getters["isQuadraticBezierCurve"] = [](void*) { return Value::of(true); };
    b.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(std::make_shared<QuadraticBezierCurve>(
            vector2Arg(a, 0, store), vector2Arg(a, 1, store), vector2Arg(a, 2, store)));
    };
    bindPoint2<QuadraticBezierCurve>(b, "v0", &QuadraticBezierCurve::v0);
    bindPoint2<QuadraticBezierCurve>(b, "v1", &QuadraticBezierCurve::v1);
    bindPoint2<QuadraticBezierCurve>(b, "v2", &QuadraticBezierCurve::v2);
    cloneCurve2<QuadraticBezierCurve>(b, [](const QuadraticBezierCurve& c) {
        return std::make_shared<QuadraticBezierCurve>(c.v0, c.v1, c.v2);
    });
}

void registerCubicBezierCurve(ClassBinding& b) {
    registerCurve2<CubicBezierCurve>(b);
    b.getters["isCubicBezierCurve"] = [](void*) { return Value::of(true); };
    b.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(std::make_shared<CubicBezierCurve>(
            vector2Arg(a, 0, store), vector2Arg(a, 1, store), vector2Arg(a, 2, store), vector2Arg(a, 3, store)));
    };
    bindPoint2<CubicBezierCurve>(b, "v0", &CubicBezierCurve::v0);
    bindPoint2<CubicBezierCurve>(b, "v1", &CubicBezierCurve::v1);
    bindPoint2<CubicBezierCurve>(b, "v2", &CubicBezierCurve::v2);
    bindPoint2<CubicBezierCurve>(b, "v3", &CubicBezierCurve::v3);
    cloneCurve2<CubicBezierCurve>(b, [](const CubicBezierCurve& c) {
        return std::make_shared<CubicBezierCurve>(c.v0, c.v1, c.v2, c.v3);
    });
}

// ArcCurve is an EllipseCurve with one radius: the same object, named ArcCurve (three's `type`).
void registerEllipseCurve(ClassBinding& b, bool arc) {
    registerCurve2<EllipseCurve>(b);
    b.getters["isEllipseCurve"] = [](void*) { return Value::of(true); };
    if (arc) b.getters["isArcCurve"] = [](void*) { return Value::of(true); };
    constexpr double twoPi = 6.283185307179586;
    if (arc) {
        b.ctor = [](const Args& a, Store&) {
            const double radius = optional(a, 2, 1);
            auto curve = std::make_shared<EllipseCurve>(optional(a, 0, 0), optional(a, 1, 0), radius, radius,
                                                        optional(a, 3, 0), optional(a, 4, twoPi), boolean(a, 5, false), 0);
            curve->type = "ArcCurve";
            return std::static_pointer_cast<void>(curve);
        };
    } else {
        b.ctor = [](const Args& a, Store&) {
            return std::static_pointer_cast<void>(std::make_shared<EllipseCurve>(
                optional(a, 0, 0), optional(a, 1, 0), optional(a, 2, 1), optional(a, 3, 1), optional(a, 4, 0),
                optional(a, 5, twoPi), boolean(a, 6, false), optional(a, 7, 0)));
        };
    }
    bindNumber<EllipseCurve>(b, "aX", &EllipseCurve::aX);
    bindNumber<EllipseCurve>(b, "aY", &EllipseCurve::aY);
    bindNumber<EllipseCurve>(b, "xRadius", &EllipseCurve::xRadius);
    bindNumber<EllipseCurve>(b, "yRadius", &EllipseCurve::yRadius);
    bindNumber<EllipseCurve>(b, "aStartAngle", &EllipseCurve::aStartAngle);
    bindNumber<EllipseCurve>(b, "aEndAngle", &EllipseCurve::aEndAngle);
    bindNumber<EllipseCurve>(b, "aRotation", &EllipseCurve::aRotation);
    b.getters["aClockwise"] = [](void* self) { return Value::of(as<EllipseCurve>(self)->aClockwise); };
    b.setters["aClockwise"] = [](void* self, const Value& v) { as<EllipseCurve>(self)->aClockwise = flag(v); };
    cloneCurve2<EllipseCurve>(b, [](const EllipseCurve& c) {
        auto copy = std::make_shared<EllipseCurve>(c.aX, c.aY, c.xRadius, c.yRadius, c.aStartAngle, c.aEndAngle,
                                                   c.aClockwise, c.aRotation);
        copy->type = c.type;
        return copy;
    });
}

void registerSplineCurve(ClassBinding& b) {
    registerCurve2<SplineCurve>(b);
    b.getters["isSplineCurve"] = [](void*) { return Value::of(true); };
    b.ctor = [](const Args& a, Store& store) {
        return std::static_pointer_cast<void>(std::make_shared<SplineCurve>(
            a.empty() || a.at(0).kind == Value::Kind::Undefined ? std::vector<Vector2>{} : vector2s(a.at(0), store)));
    };
    // ponytail: the spline holds its points by value, so `points` answers aliases that a reassignment of
    // `points` leaves dangling; hold them as shared Vector2s if a game keeps the old ones.
    b.members["points"] = [](void* self, const Args&, Store& store) {
        std::vector<Value> points;
        for (Vector2& point : as<SplineCurve>(self)->points) points.push_back(store.adoptAlias("Vector2", &point, self));
        return Value::array(std::move(points));
    };
    b.setters["points"] = [](void* self, const Value& v, Store& store) {
        as<SplineCurve>(self)->points = vector2s(v, store);
    };
    cloneCurve2<SplineCurve>(b, [](const SplineCurve& c) { return std::make_shared<SplineCurve>(c.points); });
}

/** A 2D curve argument, as the Curve2 it is: any 2D curve class, a Path or a Shape. */
std::shared_ptr<Curve2> curve2Arg(Store& store, const Value& v) {
    Object* found = store.find(v);
    if (found == nullptr) throw Unsupported{"argument is not a 2D curve"};
    const std::string& cls = found->cls;
    if (cls == "LineCurve") return std::static_pointer_cast<LineCurve>(found->ptr);
    if (cls == "QuadraticBezierCurve") return std::static_pointer_cast<QuadraticBezierCurve>(found->ptr);
    if (cls == "CubicBezierCurve") return std::static_pointer_cast<CubicBezierCurve>(found->ptr);
    if (cls == "EllipseCurve" || cls == "ArcCurve") return std::static_pointer_cast<EllipseCurve>(found->ptr);
    if (cls == "SplineCurve") return std::static_pointer_cast<SplineCurve>(found->ptr);
    if (cls == "Path" || cls == "CurvePath") return std::static_pointer_cast<Path>(found->ptr);
    if (cls == "Shape") return std::static_pointer_cast<Shape>(found->ptr);
    throw Unsupported{"argument is not a 2D curve (CurvePath holds 2D curves only)"};
}

/** A copy of a 2D curve with its own points, as three's Curve.clone() makes one. */
std::shared_ptr<Curve2> cloneCurve2Value(const Curve2& curve);

std::shared_ptr<Path> clonePath(const Path& source) {
    std::shared_ptr<Path> copy;
    if (const auto* shape = dynamic_cast<const Shape*>(&source)) {
        auto shapeCopy = std::make_shared<Shape>();
        for (const auto& hole : shape->holes) shapeCopy->holes.push_back(clonePath(*hole));
        copy = shapeCopy;
    } else {
        copy = std::make_shared<Path>();
    }
    copy->type = source.type;
    copy->autoClose = source.autoClose;
    copy->currentPoint = source.currentPoint;
    copy->arcLengthDivisions = source.arcLengthDivisions;
    for (const auto& curve : source.curves) copy->curves.push_back(cloneCurve2Value(*curve));
    return copy;
}

std::shared_ptr<Curve2> cloneCurve2Value(const Curve2& curve) {
    std::shared_ptr<Curve2> copy;
    if (const auto* path = dynamic_cast<const Path*>(&curve)) return clonePath(*path);
    if (const auto* c = dynamic_cast<const LineCurve*>(&curve)) copy = std::make_shared<LineCurve>(c->v1, c->v2);
    else if (const auto* c = dynamic_cast<const QuadraticBezierCurve*>(&curve))
        copy = std::make_shared<QuadraticBezierCurve>(c->v0, c->v1, c->v2);
    else if (const auto* c = dynamic_cast<const CubicBezierCurve*>(&curve))
        copy = std::make_shared<CubicBezierCurve>(c->v0, c->v1, c->v2, c->v3);
    else if (const auto* c = dynamic_cast<const EllipseCurve*>(&curve))
        copy = std::make_shared<EllipseCurve>(c->aX, c->aY, c->xRadius, c->yRadius, c->aStartAngle, c->aEndAngle,
                                              c->aClockwise, c->aRotation);
    else if (const auto* c = dynamic_cast<const SplineCurve*>(&curve)) copy = std::make_shared<SplineCurve>(c->points);
    else throw Unsupported{"cannot clone a " + curve.type};
    copy->type = curve.type;
    copy->arcLengthDivisions = curve.arcLengthDivisions;
    return copy;
}

// The CurvePath surface (Curve's methods over Vector2, the curve list, add, the length caches) that Path and
// Shape inherit in three. Path's drawing commands are registered after it, and answer the same names themselves.
template <class P>
void bindCurvePath(ClassBinding& b) {
    registerCurve2<P>(b);
    b.getters["autoClose"] = [](void* self) { return Value::of(as<P>(self)->autoClose); };
    b.setters["autoClose"] = [](void* self, const Value& v) { as<P>(self)->autoClose = flag(v); };
    b.members["curves"] = [](void* self, const Args&, Store& store) {
        std::vector<Value> curves;
        for (const auto& curve : as<P>(self)->curves) curves.push_back(store.share(curve->type, curve));
        return Value::array(std::move(curves));
    };
    b.getters["cacheLengths"] = [](void* self) {
        const auto& cache = as<P>(self)->cachedCurveLengths();
        return cache ? Value::list(*cache) : Value{};
    };
    b.methods["getLength"] = [](void* self, const Args&, Store&) {
        const auto* path = as<P>(self);
        const double length = path->getLength();
        return path->curves.empty() ? Value::undefined() : Value::of(length);
    };
    b.methods["add"] = [](void* self, const Args& a, Store& store) {
        as<P>(self)->curves.push_back(curve2Arg(store, a.at(0)));
        return Value{};
    };
    b.methods["clone"] = [](void* self, const Args&, Store& store) {
        auto copy = clonePath(*as<P>(self));
        return store.adopt(copy->type, copy);
    };
    // three answers null past the end of the path (and for an empty one); Path::getPoint refuses it.
    b.methods["getPoint"] = [](void* self, const Args& a, Store& store) {
        try {
            return vector2Answer(as<P>(self)->getPoint(number(a.at(0))), a, 1, store);
        } catch (const std::out_of_range&) {
            return Value{};
        }
    };
    b.methods["getCurveLengths"] = [](void* self, const Args&, Store&) { return numbers(as<P>(self)->getCurveLengths()); };
    // Curve.getLengths reads getPoint(0) first, which three answers null for an empty path: with no division
    // to walk it still answers [0]; with one it throws on that null, as the refusal here does.
    b.methods["getLengths"] = [](void* self, const Args& a, Store&) {
        const auto* path = as<P>(self);
        const double divisions = optional(a, 0, path->arcLengthDivisions);
        if (path->curves.empty() && !(divisions >= 1)) (void)path->getCurveLengths();
        return numbers(path->getLengths(divisions));
    };
    b.methods["getPoints"] = [](void* self, const Args& a, Store& store) {
        bool appendedFirst;
        auto points = as<P>(self)->getPoints(optional(a, 0, 12), appendedFirst);
        if (appendedFirst) points.pop_back();
        auto result = vector2List(points, store);
        if (appendedFirst) result.items.push_back(result.items.front());
        return result;
    };
    b.methods["getSpacedPoints"] = [](void* self, const Args& a, Store& store) {
        // three pushes null for a point past the path, so an empty path answers nulls, not a refusal.
        const auto* path = as<P>(self);
        std::vector<bool> missing;
        const auto points = path->getSpacedPoints(optional(a, 0, 40), &missing);
        std::vector<Value> out;
        for (size_t i = 0; i < points.size(); ++i) {
            if (path->autoClose && i + 1 == points.size()) out.push_back(out.front());
            else if (missing[i]) out.push_back(Value{});
            else out.push_back(store.adopt("Vector2", std::make_shared<Vector2>(points[i])));
        }
        return Value::array(std::move(out));
    };
}

// three's CurvePath over 2D curves: the engine's Path without the drawing commands. A 3D curve is refused by
// name; three's own CurvePath accepts both.
void registerCurvePath(ClassBinding& b) {
    bindCurvePath<Path>(b);
    b.ctor = [](const Args&, Store&) {
        auto path = std::make_shared<Path>();
        path->type = "CurvePath";
        return std::static_pointer_cast<void>(path);
    };
    b.methods["closePath"] = [](void* self, const Args&, Store&) {
        if (as<Path>(self)->curves.empty()) throw Unsupported{"closePath on a path with no curves"};
        as<Path>(self)->closePath();
        return chain();
    };
}

/** One Shape, or an array of them, as ShapeGeometry and ExtrudeGeometry take; none is three's default. */
std::vector<std::shared_ptr<Shape>> shapesArg(const Args& a, Store& store, bool& asArray, std::vector<Vector2> fallback) {
    asArray = false;
    if (a.empty() || a.at(0).kind == Value::Kind::Undefined) return {std::make_shared<Shape>(fallback)};
    if (a.at(0).kind == Value::Kind::Ref) return {store.shared<Shape>(a.at(0), "Shape")};
    asArray = true;
    std::vector<std::shared_ptr<Shape>> shapes;
    for (const Value& ref : refsOf(a.at(0))) shapes.push_back(store.shared<Shape>(ref, "Shape"));
    return shapes;
}

ExtrudeOptions extrudeOptions(const Value& v) {
    ExtrudeOptions options;
    if (v.kind == Value::Kind::Undefined || v.kind == Value::Kind::Null) return options;
    if (v.kind != Value::Kind::Record) throw Unsupported{"ExtrudeGeometry options must be an object"};
    for (const auto& [key, value] : v.fields) {
        if (key == "curveSegments") options.curveSegments = number(value);
        else if (key == "steps") options.steps = number(value);
        else if (key == "depth") options.depth = number(value);
        else if (key == "bevelEnabled") options.bevelEnabled = flag(value);
        else if (key == "bevelThickness") options.bevelThickness = number(value);
        else if (key == "bevelSize") options.bevelSize = number(value);
        else if (key == "bevelOffset") options.bevelOffset = number(value);
        else if (key == "bevelSegments") options.bevelSegments = number(value);
        else if (key == "extrudePath" || key == "UVGenerator")
            throw Unsupported{"ExtrudeGeometry " + key + " is not supported natively"};
        // three reads only the keys above, so any other key is ignored there too.
    }
    return options;
}

}  // namespace

void registerGeometryBindings(Registry& classes) {
    // three's Vector{2,3,4}.fromBufferAttribute(attribute, index): the item's components by getX/Y/Z/W,
    // NaN past the array as three's undefined typed-array reads give.
    const auto read = [](Store& store, const Args& a, int c) {
        const Value v = component(attributeArg(store, a.at(0)), jsIndex(a.at(1)), c);
        return v.kind == Value::Kind::Number ? v.number : std::nan("");
    };
    classes["Vector2"].methods["fromBufferAttribute"] = [read](void* self, const Args& a, Store& store) {
        auto& v = *static_cast<Vector2*>(self);
        v.x = read(store, a, 0), v.y = read(store, a, 1);
        return chain();
    };
    classes["Vector3"].methods["fromBufferAttribute"] = [read](void* self, const Args& a, Store& store) {
        auto& v = *static_cast<Vector3*>(self);
        v.x = read(store, a, 0), v.y = read(store, a, 1), v.z = read(store, a, 2);
        return chain();
    };
    classes["Vector4"].methods["fromBufferAttribute"] = [read](void* self, const Args& a, Store& store) {
        auto& v = *static_cast<Vector4*>(self);
        v.x = read(store, a, 0), v.y = read(store, a, 1), v.z = read(store, a, 2), v.w = read(store, a, 3);
        return chain();
    };
    classes["Triangle"].methods["setFromAttributeAndIndices"] = [read](void* self, const Args& a, Store& store) {
        auto& triangle = *static_cast<Triangle*>(self);
        for (int i = 0; i < 3; ++i) {
            Vector3& corner = i == 0 ? triangle.a : (i == 1 ? triangle.b : triangle.c);
            const Args item{a.at(0), a.at(1 + i)};
            corner.x = read(store, item, 0), corner.y = read(store, item, 1), corner.z = read(store, item, 2);
        }
        return chain();
    };
    classes["Box3"].methods["setFromBufferAttribute"] = [](void* self, const Args& a, Store& store) {
        as<Box3>(self)->setFromBufferAttribute(*sharedAttributeArg(store, a.at(0)));
        return chain();
    };
    registerBufferAttribute(classes["BufferAttribute"], "BufferAttribute");
    classes["BufferAttribute"].getters["__indexClassBits"] = [](void* self) {
        return Value::of(double(as<BufferAttribute>(self)->indexClassBits));
    };
    // three's InstancedBufferAttribute: a BufferAttribute read once per instance (InstancedMesh's
    // instanceMatrix and instanceColor). InstancedMesh uses a divisor of one.
    ClassBinding& instanced = classes["InstancedBufferAttribute"];
    registerBufferAttribute(instanced, "InstancedBufferAttribute");
    instanced.getters["meshPerAttribute"] = [](void* self) {
        const auto divisor = as<BufferAttribute>(self)->meshPerAttribute;
        return divisor ? Value::of(*divisor) : Value::undefined();
    };
    instanced.setters["meshPerAttribute"] = [](void* self, const Value& v) {
        auto& divisor = as<BufferAttribute>(self)->meshPerAttribute;
        if (v.kind == Value::Kind::Undefined) divisor.reset();
        else divisor = number(v);
    };
    // PRD-879: one frame of core's world instance records (world-cell-records.ts) in one call, written to
    // the engine's own buffers: `__tnRecords(attributes, ops, payload)` answers each BOX op's seven numbers.
    instanced.methods["__tnRecords"] = [](void*, const Args& a, Store& store) {
        std::vector<BufferAttribute*> attributes;
        for (const Value& ref : refsOf(a.at(0))) attributes.push_back(&attributeArg(store, ref));
        const Value& packed = a.at(1);
        const std::vector<double> ops = packed.bytes.empty() ? packed.numbers : typedArrayNumbers(packed.text, packed.bytes);
        return Value::list(applyRecords(attributes, ops, recordPayload(a.at(2))));
    };
    // three's Float32BufferAttribute: the same attribute, but its constructor wraps whatever it is
    // given in a Float32Array, so the storage is F32 and each value rounds once to binary32.
    ClassBinding& float32 = classes["Float32BufferAttribute"];
    registerBufferAttribute(float32, "Float32BufferAttribute");
    float32.ctorTakesBytes = false;  // its constructor reads numbers
    float32.ctor = [](const Args& a, Store&) {
        // fromDoubles reads the list in place; copying a vertex buffer here cost a malloc and a memcpy.
        static const std::vector<double> none;
        const std::vector<double>& values = !a.empty() && a.at(0).kind == Value::Kind::Numbers ? a.at(0).numbers : none;
        const double itemSize = optional(a, 1, 1);
        if (!(itemSize >= 1 && itemSize <= 65536) || itemSize != std::floor(itemSize))
            throw Unsupported{"itemSize must be a positive integer"};
        const bool normalized = a.size() > 2 && flag(a.at(2));
        return std::static_pointer_cast<void>(
            BufferAttribute::fromDoubles(Scalar::F32, values, static_cast<int>(itemSize), normalized));
    };
    registerBufferGeometry(classes["BufferGeometry"]);
    // three's InstancedBufferGeometry: a BufferGeometry drawn instanceCount times, its
    // InstancedBufferAttributes read once per instance.
    ClassBinding& instancedGeometry = classes["InstancedBufferGeometry"];
    registerBufferGeometry(instancedGeometry);
    instancedGeometry.ctor = [](const Args&, Store&) {
        auto geometry = std::make_shared<BufferGeometry>();
        geometry->type = "InstancedBufferGeometry";
        geometry->instanced = true;
        return std::static_pointer_cast<void>(geometry);
    };
    instancedGeometry.getters["instanceCount"] = [](void* self) {
        return Value::of(as<BufferGeometry>(self)->instanceCount);
    };
    instancedGeometry.setters["instanceCount"] = [](void* self, const Value& v) {
        const double count = number(v);
        if (!(count >= 0) || (count != std::floor(count) && !std::isinf(count)))
            throw Unsupported{"instanceCount must be a whole number of instances or Infinity"};
        as<BufferGeometry>(self)->instanceCount = count;
    };
    registerGeometryGenerators(classes);
    registerCatmullRomCurve3(classes["CatmullRomCurve3"]);
    registerQuadraticBezierCurve3(classes["QuadraticBezierCurve3"]);
    registerLineCurve3(classes["LineCurve3"]);
    registerCubicBezierCurve3(classes["CubicBezierCurve3"]);
    registerLineCurve(classes["LineCurve"]);
    registerQuadraticBezierCurve(classes["QuadraticBezierCurve"]);
    registerCubicBezierCurve(classes["CubicBezierCurve"]);
    registerEllipseCurve(classes["EllipseCurve"], false);
    registerEllipseCurve(classes["ArcCurve"], true);
    registerSplineCurve(classes["SplineCurve"]);
    registerCurvePath(classes["CurvePath"]);
    registerPath<Path>(classes["Path"]);
    registerShape(classes["Shape"]);
    ClassBinding& shapeGeometry = classes["ShapeGeometry"];
    registerBufferGeometry(shapeGeometry);
    shapeGeometry.ctor = [](const Args& a, Store& store) {
        bool asArray = false;
        const auto shapes = shapesArg(a, store, asArray, {{0, 0.5}, {-0.5, -0.5}, {0.5, -0.5}});
        return std::static_pointer_cast<void>(makeShapeGeometry(shapes, asArray, optional(a, 1, 12)));
    };
    const auto shapesValue = [](const std::vector<std::shared_ptr<Shape>>& shapes, bool asArray, Store& store) {
        if (!asArray) return store.share("Shape", shapes.at(0));
        std::vector<Value> list;
        list.reserve(shapes.size());
        for (const auto& s : shapes) list.push_back(store.share("Shape", s));
        return Value::array(std::move(list));
    };
    shapeGeometry.getters.erase("parameters");
    shapeGeometry.members["parameters"] = [shapesValue](void* self, const Args&, Store& store) {
        const auto& params = as<BufferGeometry>(self)->shapeParameters;
        if (!params) throw Unsupported{"this geometry has no parameters"};
        return Value::record({{"shapes", shapesValue(params->shapes, params->asArray, store)},
                              {"curveSegments", Value::of(params->curveSegments)}});
    };
    ClassBinding& extrude = classes["ExtrudeGeometry"];
    registerBufferGeometry(extrude);
    extrude.ctor = [](const Args& a, Store& store) {
        bool asArray = false;
        const auto shapes = shapesArg(a, store, asArray, {{0.5, 0.5}, {-0.5, 0.5}, {-0.5, -0.5}, {0.5, -0.5}});
        return std::static_pointer_cast<void>(
            makeExtrudeGeometry(shapes, asArray, extrudeOptions(constructorOptions(a, 1))));
    };
    extrude.getters.erase("parameters");
    extrude.members["parameters"] = [shapesValue](void* self, const Args&, Store& store) {
        const auto& params = as<BufferGeometry>(self)->extrudeParameters;
        if (!params) throw Unsupported{"this geometry has no parameters"};
        std::vector<std::pair<std::string, Value>> opts;
        const auto& o = params->options;
        if (o.curveSegments) opts.emplace_back("curveSegments", Value::of(*o.curveSegments));
        if (o.steps) opts.emplace_back("steps", Value::of(*o.steps));
        if (o.depth) opts.emplace_back("depth", Value::of(*o.depth));
        if (o.bevelEnabled) opts.emplace_back("bevelEnabled", Value::of(*o.bevelEnabled));
        if (o.bevelThickness) opts.emplace_back("bevelThickness", Value::of(*o.bevelThickness));
        if (o.bevelSize) opts.emplace_back("bevelSize", Value::of(*o.bevelSize));
        if (o.bevelOffset) opts.emplace_back("bevelOffset", Value::of(*o.bevelOffset));
        if (o.bevelSegments) opts.emplace_back("bevelSegments", Value::of(*o.bevelSegments));
        return Value::record(
            {{"shapes", shapesValue(params->shapes, params->asArray, store)}, {"options", Value::record(std::move(opts))}});
    };
    ClassBinding& tube = classes["TubeGeometry"];
    registerBufferGeometry(tube);
    tube.ctor = [](const Args& a, Store& store) {
        const auto makeTube = [&](std::shared_ptr<Curve> path) {
            return std::static_pointer_cast<void>(makeTubeGeometry(std::move(path), optional(a, 1, 64), optional(a, 2, 1),
                                                                   optional(a, 3, 8), boolean(a, 4, false)));
        };
        if (a.empty() || a.at(0).kind == Value::Kind::Undefined)
            return makeTube(std::make_shared<QuadraticBezierCurve3>(std::make_shared<Vector3>(-1, -1, 0),
                                                                    std::make_shared<Vector3>(-1, 1, 0),
                                                                    std::make_shared<Vector3>(1, 1, 0)));
        const auto& arg = a.at(0);
        const auto* object = store.find(arg);
        if (object && object->cls == "QuadraticBezierCurve3")
            return makeTube(store.shared<QuadraticBezierCurve3>(arg, "QuadraticBezierCurve3"));
        if (object && object->cls == "LineCurve3")
            return makeTube(store.shared<LineCurve3>(arg, "LineCurve3"));
        if (object && object->cls == "CubicBezierCurve3")
            return makeTube(store.shared<CubicBezierCurve3>(arg, "CubicBezierCurve3"));
        return makeTube(store.shared<CatmullRomCurve3>(arg, "CatmullRomCurve3"));
    };
    tube.getters.erase("parameters");
    tube.members["parameters"] = [](void* self, const Args&, Store& store) {
        const auto& data = as<BufferGeometry>(self)->tubeData;
        if (!data) throw Unsupported{"this geometry has no parameters"};
        return Value::record({{"path", store.share(data->path->type, data->path)},
                              {"tubularSegments", Value::of(data->tubularSegments)},
                              {"radius", Value::of(data->radius)},
                              {"radialSegments", Value::of(data->radialSegments)},
                              {"closed", Value::of(data->closed)}});
    };
    const auto shareVecList = [](const std::vector<std::shared_ptr<Vector3>>& list, Store& store) {
        std::vector<Value> out;
        out.reserve(list.size());
        for (const auto& v : list) out.push_back(store.share("Vector3", v));
        return Value::array(std::move(out));
    };
    tube.members["tangents"] = [shareVecList](void* self, const Args&, Store& store) {
        const auto& data = as<BufferGeometry>(self)->tubeData;
        return shareVecList(data ? data->tangents : std::vector<std::shared_ptr<Vector3>>{}, store);
    };
    tube.members["normals"] = [shareVecList](void* self, const Args&, Store& store) {
        const auto& data = as<BufferGeometry>(self)->tubeData;
        return shareVecList(data ? data->normals : std::vector<std::shared_ptr<Vector3>>{}, store);
    };
    tube.members["binormals"] = [shareVecList](void* self, const Args&, Store& store) {
        const auto& data = as<BufferGeometry>(self)->tubeData;
        return shareVecList(data ? data->binormals : std::vector<std::shared_ptr<Vector3>>{}, store);
    };
}

}  // namespace tn::binding
