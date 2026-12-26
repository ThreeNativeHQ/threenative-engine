// BufferAttribute and BufferGeometry, ported from three@0.185.1 src/core/BufferAttribute.js and
// src/core/BufferGeometry.js. Every mutation keeps three's operation order; the array data lives in
// a BufferStore (PRD-504) so `needsUpdate` and `version` are the store's and the renderer uploads
// from it directly.

#include "engine/foundation/operation_trace.h"
#include "engine/scene/geometry.h"

#include <algorithm>
#include <atomic>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstring>
#include <limits>
#include <stdexcept>
#include <type_traits>
#include <utility>
#if defined(__SSE2__) || defined(_M_X64)
#include <emmintrin.h>
#endif

namespace tn::engine {

namespace {

uint64_t nextAttributeId() {
    static std::atomic<uint64_t> id{0};  // the web host's glTF loader thread allocates too (PRD-860)
    return id++;
}

/** three's `arrayNeedsUint32`: the index buffer is Uint32 only when a value reaches 65535. */
bool arrayNeedsUint32(const std::vector<uint32_t>& values) {
    for (uint32_t value : values) {
        if (value >= 65535) return true;
    }
    return false;
}

}  // namespace

// ECMAScript Number::toString(10) over the shortest round-trip digits: `100000` and `1e-7`, where
// std::to_chars alone writes `1e+05` and `1e-07`.
std::string jsNumber(double value) {
    if (std::isnan(value)) return "NaN";
    if (value == 0) return "0";  // -0 too
    if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
    if (value < 0) return "-" + jsNumber(-value);
    char buffer[40];
    const auto result = std::to_chars(buffer, buffer + sizeof buffer, value, std::chars_format::scientific);
    const std::string text(buffer, result.ptr);           // "d.ddde+XX" or "de-XX"
    const size_t e = text.find('e');
    std::string digits = text.substr(0, e);
    digits.erase(std::remove(digits.begin(), digits.end(), '.'), digits.end());
    const int k = static_cast<int>(digits.size());
    const int n = std::stoi(text.substr(e + 1)) + 1;     // value = 0.digits x 10^n
    if (k <= n && n <= 21) return digits + std::string(static_cast<size_t>(n - k), '0');
    if (0 < n && n <= 21) return digits.substr(0, static_cast<size_t>(n)) + "." + digits.substr(static_cast<size_t>(n));
    if (-6 < n && n <= 0) return "0." + std::string(static_cast<size_t>(-n), '0') + digits;
    const int exponent = n - 1;
    const std::string mantissa = k == 1 ? digits : digits.substr(0, 1) + "." + digits.substr(1);
    return mantissa + "e" + (exponent < 0 ? "-" : "+") + std::to_string(std::abs(exponent));
}

namespace {

/** JSON.stringify's number form: Number::toString, and null for NaN and the infinities. */
std::string jsonNumber(double value) {
    return std::isfinite(value) ? jsNumber(value) : "null";
}

}  // namespace

// ------------------------------------------------------------------- BufferAttribute

BufferAttribute::BufferAttribute(Scalar scalar, uint64_t count, int itemSize, bool normalized)
    : store(std::make_shared<BufferStore>(scalar, count)),
      itemSize(itemSize),
      normalized(normalized),
      id(nextAttributeId()) {}

std::shared_ptr<BufferAttribute> BufferAttribute::fromFloats(const std::vector<double>& values,
                                                             int itemSize, bool normalized) {
    return fromDoubles(Scalar::F32, values, itemSize, normalized);
}

namespace {

/** ECMAScript ToInt8/16/32 and ToUint8/16/32: truncate, wrap modulo 2^bits, then read as signed. */
int64_t jsToInteger(double value, int bits, bool isSigned) {
    // In range, truncation is the whole conversion; NaN fails both comparisons and falls through.
    const double lo = isSigned ? -std::ldexp(1.0, bits - 1) : 0.0;
    const double hi = isSigned ? std::ldexp(1.0, bits - 1) : std::ldexp(1.0, bits);
    if (value > lo - 1 && value < hi) return static_cast<int64_t>(value);
    if (!std::isfinite(value)) return 0;
    const double modulus = std::ldexp(1.0, bits);
    double wrapped = std::fmod(std::trunc(value), modulus);
    if (wrapped < 0) wrapped += modulus;
    if (isSigned && wrapped >= modulus / 2) wrapped -= modulus;
    return static_cast<int64_t>(wrapped);
}

// ECMAScript ToUint8Clamp rounds exact halves to even, independent of the host rounding mode.
uint8_t jsToUint8Clamp(double value) {
    if (!(value > 0)) return 0;  // includes NaN
    if (value >= 255) return 255;
    const auto lower = static_cast<uint8_t>(value);
    const double midpoint = lower + 0.5;
    return static_cast<uint8_t>(lower + (value > midpoint || (value == midpoint && (lower & 1))));
}

// One typed write loop for a freshly sized store: `values.size()` equals the store's count, so
// the per-element bounds check and validate of `setRaw` are dead weight over a million elements.
template <typename T, typename Source, typename Convert>
void fillStore(BufferStore& store, const std::vector<Source>& values, Convert convert) {
    std::byte* out = store.data();
    for (size_t i = 0; i < values.size(); ++i) {
        const T value = convert(values[i]);
        std::memcpy(out + i * sizeof(T), &value, sizeof(T));
    }
}

template <typename T>
T load(const BufferStore& store, uint64_t element) {
    T value{};
    store.read(element * sizeof(T), &value, sizeof(T));
    return value;
}

template <typename T>
void storeValue(BufferStore& store, uint64_t element, T value) {
    store.write(element * sizeof(T), &value, sizeof(T));
}

// One item's three elements read and written in place, with the conversions `raw` and `setRaw` make.
// The element path validated, pulled and recorded a dirty range per element: a quantized (Int16/Int8)
// attribute's transform cost 10x a Float32 one's, the airframe LOD build on Midway's title screen.
template <typename T>
void readThree(const std::byte* at, double out[3]) {
    T values[3];
    std::memcpy(values, at, sizeof(values));
    for (int i = 0; i < 3; ++i) out[i] = static_cast<double>(values[i]);
}

template <typename T>
void writeThree(std::byte* at, const double in[3]) {
    T values[3];
    for (int i = 0; i < 3; ++i) {
        if constexpr (std::is_floating_point_v<T>) values[i] = static_cast<T>(in[i]);
        else values[i] = static_cast<T>(jsToInteger(in[i], int(sizeof(T) * 8), std::is_signed_v<T>));
    }
    std::memcpy(at, values, sizeof(values));
}

void readThree(Scalar scalar, const std::byte* at, double out[3]) {
    switch (scalar) {
        case Scalar::F32: return readThree<float>(at, out);
        case Scalar::F64: return readThree<double>(at, out);
        case Scalar::I8: return readThree<int8_t>(at, out);
        case Scalar::U8: return readThree<uint8_t>(at, out);
        case Scalar::I16: return readThree<int16_t>(at, out);
        case Scalar::U16: return readThree<uint16_t>(at, out);
        case Scalar::I32: return readThree<int32_t>(at, out);
        case Scalar::U32: return readThree<uint32_t>(at, out);
    }
}

void writeThree(Scalar scalar, std::byte* at, const double in[3]) {
    switch (scalar) {
        case Scalar::F32: return writeThree<float>(at, in);
        case Scalar::F64: return writeThree<double>(at, in);
        case Scalar::I8: return writeThree<int8_t>(at, in);
        case Scalar::U8: return writeThree<uint8_t>(at, in);
        case Scalar::I16: return writeThree<int16_t>(at, in);
        case Scalar::U16: return writeThree<uint16_t>(at, in);
        case Scalar::I32: return writeThree<int32_t>(at, in);
        case Scalar::U32: return writeThree<uint32_t>(at, in);
    }
}

// The byte offset of an in-range item of itemSize >= 3, else npos: past the end keeps the element path's NaN.
constexpr uint64_t kNoItem = std::numeric_limits<uint64_t>::max();
uint64_t itemOffset(const BufferStore& store, int itemSize, uint64_t index) {
    if (itemSize < 3) return kNoItem;
    const uint64_t stride = static_cast<uint64_t>(itemSize) * scalarSize(store.scalar());
    return index < store.byteLength() / stride ? index * stride : kNoItem;
}

}  // namespace

std::shared_ptr<BufferAttribute> BufferAttribute::fromDoubles(Scalar scalar,
                                                              const std::vector<double>& values,
                                                              int itemSize, bool normalized) {
    auto attribute = std::make_shared<BufferAttribute>(scalar, values.size(), itemSize, normalized);
    BufferStore& store = *attribute->store;
    switch (scalar) {
        case Scalar::F32: fillStore<float>(store, values, [](double v) { return static_cast<float>(v); }); break;
        case Scalar::F64: fillStore<double>(store, values, [](double v) { return v; }); break;
        case Scalar::I8: fillStore<int8_t>(store, values, [](double v) { return static_cast<int8_t>(jsToInteger(v, 8, true)); }); break;
        case Scalar::U8: fillStore<uint8_t>(store, values, [](double v) { return static_cast<uint8_t>(jsToInteger(v, 8, false)); }); break;
        case Scalar::I16: fillStore<int16_t>(store, values, [](double v) { return static_cast<int16_t>(jsToInteger(v, 16, true)); }); break;
        case Scalar::U16: fillStore<uint16_t>(store, values, [](double v) { return static_cast<uint16_t>(jsToInteger(v, 16, false)); }); break;
        case Scalar::I32: fillStore<int32_t>(store, values, [](double v) { return static_cast<int32_t>(jsToInteger(v, 32, true)); }); break;
        case Scalar::U32: fillStore<uint32_t>(store, values, [](double v) { return static_cast<uint32_t>(jsToInteger(v, 32, false)); }); break;
    }
    return attribute;
}

std::shared_ptr<BufferAttribute> BufferAttribute::fromIndices(const std::vector<uint32_t>& values) {
    const Scalar scalar = arrayNeedsUint32(values) ? Scalar::U32 : Scalar::U16;
    auto attribute = std::make_shared<BufferAttribute>(scalar, values.size(), 1);
    attribute->indexClassBits = scalar == Scalar::U32 ? 32 : 16;
    BufferStore& store = *attribute->store;
    if (scalar == Scalar::U32) fillStore<uint32_t>(store, values, [](uint32_t v) { return v; });
    else fillStore<uint16_t>(store, values, [](uint32_t v) { return static_cast<uint16_t>(v); });
    return attribute;
}

std::shared_ptr<BufferAttribute> BufferAttribute::fromIndexNumbers(const std::vector<double>& values) {
    // Choose the width before typed-array conversion. 65535 is reserved for primitive restart.
    const bool wide = std::any_of(values.begin(), values.end(), [](double v) { return v >= 65535; });
    auto attribute = fromDoubles(wide ? Scalar::U32 : Scalar::U16, values, 1);
    attribute->indexClassBits = wide ? 32 : 16;
    return attribute;
}

// A typed array read: NaN past the end (where JS reads `undefined`, which arithmetic turns to NaN),
// never uninitialised bytes.
double BufferAttribute::raw(uint64_t elementIndex) const {
    if (elementIndex >= store->count()) return std::numeric_limits<double>::quiet_NaN();
    switch (store->scalar()) {
        case Scalar::F32: return load<float>(*store, elementIndex);
        case Scalar::F64: return load<double>(*store, elementIndex);
        case Scalar::I8: return load<int8_t>(*store, elementIndex);
        case Scalar::U8: return load<uint8_t>(*store, elementIndex);
        case Scalar::I16: return load<int16_t>(*store, elementIndex);
        case Scalar::U16: return load<uint16_t>(*store, elementIndex);
        case Scalar::I32: return load<int32_t>(*store, elementIndex);
        case Scalar::U32: return load<uint32_t>(*store, elementIndex);
    }
    return std::numeric_limits<double>::quiet_NaN();
}

// A typed array write: Math.fround for Float32, ToIntN wrapping for the integer arrays, and a
// write past the end is ignored, as JS ignores it.
void BufferAttribute::setRaw(uint64_t elementIndex, double value) {
    if (elementIndex >= store->count()) return;
    switch (store->scalar()) {
        case Scalar::F32: return storeValue(*store, elementIndex, static_cast<float>(value));
        case Scalar::F64: return storeValue(*store, elementIndex, value);
        case Scalar::I8: return storeValue(*store, elementIndex, static_cast<int8_t>(jsToInteger(value, 8, true)));
        case Scalar::U8:
            return storeValue(*store, elementIndex, store->clamped() ? jsToUint8Clamp(value)
                                                                    : static_cast<uint8_t>(jsToInteger(value, 8, false)));
        case Scalar::I16: return storeValue(*store, elementIndex, static_cast<int16_t>(jsToInteger(value, 16, true)));
        case Scalar::U16: return storeValue(*store, elementIndex, static_cast<uint16_t>(jsToInteger(value, 16, false)));
        case Scalar::I32: return storeValue(*store, elementIndex, static_cast<int32_t>(jsToInteger(value, 32, true)));
        case Scalar::U32: return storeValue(*store, elementIndex, static_cast<uint32_t>(jsToInteger(value, 32, false)));
    }
}

// three's MathUtils.denormalize / normalize for each typed array a normalized attribute may use.
double BufferAttribute::denormalize(double value) const {
    if (!normalized) return value;
    switch (store->scalar()) {
        case Scalar::U32: return value / 4294967295.0;
        case Scalar::U16: return value / 65535.0;
        case Scalar::U8: return value / 255.0;
        case Scalar::I32: return std::max(value / 2147483647.0, -1.0);
        case Scalar::I16: return std::max(value / 32767.0, -1.0);
        case Scalar::I8: return std::max(value / 127.0, -1.0);
        default: return value;  // Float32Array; Float64Array is refused when an attribute is made
    }
}

double BufferAttribute::normalize(double value) const {
    if (!normalized) return value;
    switch (store->scalar()) {
        case Scalar::U32: return jsRound(value * 4294967295.0);
        case Scalar::U16: return jsRound(value * 65535.0);
        case Scalar::U8: return jsRound(value * 255.0);
        case Scalar::I32: return jsRound(value * 2147483647.0);
        case Scalar::I16: return jsRound(value * 32767.0);
        case Scalar::I8: return jsRound(value * 127.0);
        default: return value;
    }
}

// One loop per array type. An element at a time, a colour attribute of a large mesh validated and pulled its
// store 4 times per vertex, and the first frame that drew such meshes waited 60 to 90 ms for it.
template <typename T>
static void dequantize(const std::byte* in, std::vector<float>& out, double scale) {
    for (size_t i = 0; i < out.size(); ++i) {
        T value;
        std::memcpy(&value, in + i * sizeof(T), sizeof(T));
        double number = static_cast<double>(value);
        if (scale != 0) {
            number /= scale;
            if constexpr (std::is_signed_v<T>) number = std::max(number, -1.0);
        }
        out[i] = static_cast<float>(number);
    }
}

std::vector<float> BufferAttribute::toFloats() const {
    std::vector<float> out(count() * static_cast<uint64_t>(itemSize));
    const std::byte* in = std::as_const(*store).data();
    const auto scale = [this](double most) { return normalized ? most : 0.0; };
    switch (store->scalar()) {
        case Scalar::F32: dequantize<float>(in, out, 0); break;
        case Scalar::F64: dequantize<double>(in, out, 0); break;
        case Scalar::I8: dequantize<int8_t>(in, out, scale(127)); break;
        case Scalar::U8: dequantize<uint8_t>(in, out, scale(255)); break;
        case Scalar::I16: dequantize<int16_t>(in, out, scale(32767)); break;
        case Scalar::U16: dequantize<uint16_t>(in, out, scale(65535)); break;
        case Scalar::I32: dequantize<int32_t>(in, out, scale(2147483647)); break;
        case Scalar::U32: dequantize<uint32_t>(in, out, scale(4294967295)); break;
    }
    return out;
}

// index * itemSize + component without wrapping: a caller-supplied index can be anything, and a
// product that wrapped would land back inside the array.
bool BufferAttribute::element(uint64_t index, int component, uint64_t& out) const {
    if (omittedItemSize || component < 0 || itemSize <= 0) return false;
    const uint64_t max = std::numeric_limits<uint64_t>::max();
    if (index > max / static_cast<uint64_t>(itemSize)) return false;
    const uint64_t scaled = index * static_cast<uint64_t>(itemSize);
    if (static_cast<uint64_t>(component) > max - scaled) return false;
    out = scaled + static_cast<uint64_t>(component);
    return out < store->count();
}

double BufferAttribute::getComponent(uint64_t index, int component) const {
    uint64_t at = 0;
    return element(index, component, at) ? denormalize(raw(at)) : std::numeric_limits<double>::quiet_NaN();
}

BufferAttribute& BufferAttribute::setComponent(uint64_t index, int component, double value) {
    TN_TRACE_OPERATION();
    uint64_t at = 0;
    if (element(index, component, at)) setRaw(at, normalize(value));
    return *this;
}

double BufferAttribute::getX(uint64_t index) const { return getComponent(index, 0); }
double BufferAttribute::getY(uint64_t index) const { return getComponent(index, 1); }
double BufferAttribute::getZ(uint64_t index) const { return getComponent(index, 2); }
double BufferAttribute::getW(uint64_t index) const { return getComponent(index, 3); }

BufferAttribute& BufferAttribute::setX(uint64_t index, double x) {
    TN_TRACE_OPERATION();
    return setComponent(index, 0, x);
}
BufferAttribute& BufferAttribute::setY(uint64_t index, double y) {
    TN_TRACE_OPERATION();
    return setComponent(index, 1, y);
}
BufferAttribute& BufferAttribute::setZ(uint64_t index, double z) {
    TN_TRACE_OPERATION();
    return setComponent(index, 2, z);
}
BufferAttribute& BufferAttribute::setW(uint64_t index, double w) {
    TN_TRACE_OPERATION();
    return setComponent(index, 3, w);
}

BufferAttribute& BufferAttribute::setXY(uint64_t index, double x, double y) {
    TN_TRACE_OPERATION();
    if (omittedItemSize) return *this;
    index *= static_cast<uint64_t>(itemSize);
    setRaw(index + 0, normalize(x));
    setRaw(index + 1, normalize(y));
    return *this;
}

BufferAttribute& BufferAttribute::setXYZ(uint64_t index, double x, double y, double z) {
    TN_TRACE_OPERATION();
    if (omittedItemSize) return *this;
    if (float* at = floatXYZ(index)) {
        const float xyz[3] = {static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)};
        std::memcpy(at, xyz, sizeof(xyz));
        return *this;
    }
    if (const uint64_t offset = itemOffset(*store, itemSize, index); offset != kNoItem) {
        const double xyz[3] = {normalize(x), normalize(y), normalize(z)};
        if (store->clamped()) {
            const uint8_t bytes[3] = {jsToUint8Clamp(xyz[0]), jsToUint8Clamp(xyz[1]), jsToUint8Clamp(xyz[2])};
            std::memcpy(store->data() + offset, bytes, sizeof(bytes));
        } else {
            writeThree(store->scalar(), store->data() + offset, xyz);
        }
        return *this;
    }
    index *= static_cast<uint64_t>(itemSize);
    setRaw(index + 0, normalize(x));
    setRaw(index + 1, normalize(y));
    setRaw(index + 2, normalize(z));
    return *this;
}

BufferAttribute& BufferAttribute::setXYZW(uint64_t index, double x, double y, double z, double w) {
    TN_TRACE_OPERATION();
    if (omittedItemSize) return *this;
    index *= static_cast<uint64_t>(itemSize);
    setRaw(index + 0, normalize(x));
    setRaw(index + 1, normalize(y));
    setRaw(index + 2, normalize(z));
    setRaw(index + 3, normalize(w));
    return *this;
}

// The three floats of an in-range item of a Float32, unnormalized attribute with itemSize >= 3 (the
// position and normal layout): the element path converts these exactly as a direct float read does.
// The const form reads, so the store's write count holds; the other is a write and moves it.
const float* BufferAttribute::floatXYZ(uint64_t index) const {
    if (store->scalar() != Scalar::F32 || normalized || itemSize < 3) return nullptr;
    const uint64_t stride = static_cast<uint64_t>(itemSize) * sizeof(float);
    if (index >= store->byteLength() / stride) return nullptr;
    return reinterpret_cast<const float*>(std::as_const(*store).data() + index * stride);
}

float* BufferAttribute::floatXYZ(uint64_t index) {
    const float* at = std::as_const(*this).floatXYZ(index);
    if (at != nullptr) (void)store->data();
    return const_cast<float*>(at);
}

Vector3& BufferAttribute::getXYZ(uint64_t index, Vector3& target) const {
    if (const float* at = floatXYZ(index)) {
        float xyz[3];
        std::memcpy(xyz, at, sizeof(xyz));
        target.x = xyz[0];
        target.y = xyz[1];
        target.z = xyz[2];
        return target;
    }
    if (const uint64_t offset = itemOffset(*store, itemSize, index); offset != kNoItem) {
        double xyz[3];
        readThree(store->scalar(), std::as_const(*store).data() + offset, xyz);
        target.x = denormalize(xyz[0]);
        target.y = denormalize(xyz[1]);
        target.z = denormalize(xyz[2]);
        return target;
    }
    target.x = getX(index);
    target.y = getY(index);
    target.z = getZ(index);
    return target;
}

bool BufferAttribute::set(std::span<const double> values, uint64_t offset) {
    TN_TRACE_OPERATION();
    if (offset > store->count() || values.size() > store->count() - offset) return false;
    for (const double value : values) setRaw(offset++, value);
    return true;
}

bool BufferAttribute::copyArray(std::span<const double> values) {
    TN_TRACE_OPERATION();
    return set(values);
}

BufferAttribute& BufferAttribute::copyAt(uint64_t index1, const BufferAttribute& attribute,
                                         uint64_t index2) {
    TN_TRACE_OPERATION();
    if (omittedItemSize) return *this;
    for (int i = 0; i < itemSize; ++i) {
        uint64_t dst, src;
        if (!element(index1, i, dst)) break;
        // Reading an absent JS element stores NaN in floats and zero in integer arrays.
        setRaw(dst, attribute.element(index2, i, src) ? attribute.raw(src) : std::numeric_limits<double>::quiet_NaN());
    }
    return *this;
}

BufferAttribute& BufferAttribute::applyMatrix3(const Matrix3& m) {
    Vector3 vector;
    if (itemSize == 2) {
        for (uint64_t i = 0; i < count(); ++i) {
            Vector2 v2(getX(i), getY(i));
            v2.applyMatrix3(m);
            setXY(i, v2.x, v2.y);
        }
    } else if (itemSize == 3) {
        for (uint64_t i = 0; i < count(); ++i) {
            getXYZ(i, vector).applyMatrix3(m);
            setXYZ(i, vector.x, vector.y, vector.z);
        }
    }
    return *this;
}

BufferAttribute& BufferAttribute::applyMatrix4(const Matrix4& m) {
    Vector3 vector;
    for (uint64_t i = 0, n = count(); i < n; ++i) {
        getXYZ(i, vector).applyMatrix4(m);
        setXYZ(i, vector.x, vector.y, vector.z);
    }
    return *this;
}

BufferAttribute& BufferAttribute::applyNormalMatrix(const Matrix3& m) {
    Vector3 vector;
    for (uint64_t i = 0, n = count(); i < n; ++i) {
        getXYZ(i, vector).applyNormalMatrix(m);
        setXYZ(i, vector.x, vector.y, vector.z);
    }
    return *this;
}

BufferAttribute& BufferAttribute::transformDirection(const Matrix4& m) {
    Vector3 vector;
    for (uint64_t i = 0, n = count(); i < n; ++i) {
        getXYZ(i, vector).transformDirection(m);
        setXYZ(i, vector.x, vector.y, vector.z);
    }
    return *this;
}

namespace {

// The caller has already bounded the complete window against its store. Resolve the deferred
// bytes once, dispatch on the scalar once, and keep the same element-to-double conversion.
template <typename T, typename Convert>
void appendNumbers(std::vector<double>& values, const std::byte* bytes, uint64_t count, Convert convert) {
    for (uint64_t i = 0; i < count; ++i) {
        T value;
        std::memcpy(&value, bytes + i * sizeof(T), sizeof(T));
        values.push_back(convert(static_cast<double>(value)));
    }
}

}  // namespace

std::vector<double> BufferAttribute::toNumbers() const {
    std::vector<double> values;
    const uint64_t count = store->count();
    if (count == 0) return values;
    values.reserve(count);
    const std::byte* bytes = std::as_const(*store).data();
    const auto rawNumber = [](double value) { return value; };
    switch (store->scalar()) {
        case Scalar::F32: appendNumbers<float>(values, bytes, count, rawNumber); break;
        case Scalar::F64: appendNumbers<double>(values, bytes, count, rawNumber); break;
        case Scalar::I8: appendNumbers<int8_t>(values, bytes, count, rawNumber); break;
        case Scalar::U8: appendNumbers<uint8_t>(values, bytes, count, rawNumber); break;
        case Scalar::I16: appendNumbers<int16_t>(values, bytes, count, rawNumber); break;
        case Scalar::U16: appendNumbers<uint16_t>(values, bytes, count, rawNumber); break;
        case Scalar::I32: appendNumbers<int32_t>(values, bytes, count, rawNumber); break;
        case Scalar::U32: appendNumbers<uint32_t>(values, bytes, count, rawNumber); break;
    }
    return values;
}

// -------------------------------------------------------------------- BufferGeometry

uint64_t BufferGeometry::nextId() {
    static std::atomic<uint64_t> id{0};  // the web host's glTF loader thread allocates too (PRD-860)
    return id++;
}

bool IndirectOffset::valid(uint64_t bytes, bool indexed) const {
    const uint64_t record = indexed ? 20 : 16;
    if (size() > UINT32_MAX) return false;
    for (size_t i = 0; i < size(); ++i) {
        const double offset = (*this)[i];
        if (!(offset >= 0 && offset < 0x1p64 && std::fmod(offset, 4) == 0)) return false;
        if (bytes < record || static_cast<uint64_t>(offset) > bytes - record) return false;
    }
    return true;
}

void BufferGeometry::setIndirect(const std::shared_ptr<BufferAttribute>& attribute, IndirectOffset offset) {
    TN_TRACE_OPERATION();
    indirect = attribute;
    indirectOffset = std::move(offset);
}

void BufferGeometry::setIndex(const std::shared_ptr<BufferAttribute>& attribute) {
    TN_TRACE_OPERATION();
    index = attribute;
    bumpRevision();
}

void BufferGeometry::setIndexFromArray(const std::vector<uint32_t>& values) {
    setIndex(BufferAttribute::fromIndices(values));
}

void BufferGeometry::setAttribute(const std::string& name, std::shared_ptr<BufferAttribute> attribute) {
    TN_TRACE_OPERATION();
    if (!attributes.contains(name)) attributeOrder.push_back(name);
    attributes[name] = std::move(attribute);
    bumpRevision();
}

std::shared_ptr<BufferAttribute> BufferGeometry::getAttribute(const std::string& name) const {
    TN_TRACE_OPERATION();
    const auto it = attributes.find(name);
    return it == attributes.end() ? nullptr : it->second;
}

bool BufferGeometry::deleteAttribute(const std::string& name) {
    TN_TRACE_OPERATION();
    const auto it = attributes.find(name);
    if (it == attributes.end()) return false;
    std::erase(attributeOrder, it->first);
    attributes.erase(it);
    bumpRevision();
    return true;
}

bool BufferGeometry::hasAttribute(const std::string& name) const {
    TN_TRACE_OPERATION();
    return attributes.find(name) != attributes.end();
}

void BufferGeometry::addGroup(double start, double count, double materialIndex) {
    TN_TRACE_OPERATION();
    groups.push_back(GeometryGroup{start, count, materialIndex});
    bumpRevision();
}

std::vector<double> BufferGeometry::groupValues() const {
    TN_TRACE_OPERATION();
    std::vector<double> values;
    values.reserve(groups.size() * 3);
    for (const auto& group : groups) {
        values.insert(values.end(), {group.start, group.count, group.materialIndex});
    }
    return values;
}

bool BufferGeometry::setGroupValues(std::span<const double> values) {
    TN_TRACE_OPERATION();
    if (values.size() % 3 != 0) return false;
    groups.resize(values.size() / 3);
    for (size_t i = 0; i < groups.size(); ++i) {
        groups[i] = {values[i * 3], values[i * 3 + 1], values[i * 3 + 2]};
    }
    bumpRevision();
    return true;
}

void BufferGeometry::clearGroups() {
    TN_TRACE_OPERATION();
    groups.clear();
    bumpRevision();
}

void BufferGeometry::setDrawRange(double start, double count) {
    TN_TRACE_OPERATION();
    drawRange.start = start;
    drawRange.count = count;
    bumpRevision();
}

DrawRange::Span DrawRange::clip(uint32_t total) const {
    if (full()) return {0, total};
    const double first = std::clamp(start, 0.0, double(total));
    const double last = std::min(start + count, double(total));
    if (!(last >= first)) return {0, 0};
    return {uint32_t(first), uint32_t(last - first)};
}

// The floats of a plain float32 position list, or null: a level scans millions of them while it loads.
static const float* plainPositions(const BufferAttribute& attribute) {
    if (attribute.store->scalar() != Scalar::F32 || attribute.normalized || attribute.itemSize < 3) return nullptr;
    return reinterpret_cast<const float*>(std::as_const(*attribute.store).data());
}

Box3& Box3::setFromBufferAttribute(const BufferAttribute& attribute) {
    makeEmpty();
    if (const float* at = plainPositions(attribute); at != nullptr && attribute.count() > 0) {
        float lo[3] = {at[0], at[1], at[2]}, hi[3] = {at[0], at[1], at[2]};
        bool finite = true;
        uint64_t i = 0, n = attribute.count();
#if defined(__SSE2__) || defined(_M_X64)
        // Process the three axes together. MINPS/MAXPS choose their second argument on
        // ties, preserving the first occurrence (including the sign of zero).
        auto low = _mm_set_ps(0, lo[2], lo[1], lo[0]);
        auto high = low;
        auto nonfinite = _mm_setzero_si128();
        const auto exponent = _mm_set1_epi32(0x7f800000);
        const auto xyzMask = _mm_castsi128_ps(_mm_set_epi32(0, -1, -1, -1));
        // The ignored fourth lane reads the next vertex or this vertex's padding.
        // Leave the last vertex to the scalar loop, so no read can cross the store.
        for (; i + 1 < n; ++i, at += attribute.itemSize) {
            const auto xyz = _mm_and_ps(_mm_loadu_ps(at), xyzMask);
            low = _mm_min_ps(xyz, low);
            high = _mm_max_ps(xyz, high);
            nonfinite = _mm_or_si128(nonfinite, _mm_cmpeq_epi32(
                _mm_and_si128(_mm_castps_si128(xyz), exponent), exponent));
        }
        finite = (_mm_movemask_ps(_mm_castsi128_ps(nonfinite)) & 7) == 0;
        alignas(16) float lowLanes[4], highLanes[4];
        _mm_store_ps(lowLanes, low);
        _mm_store_ps(highLanes, high);
        for (int k = 0; k < 3; ++k) { lo[k] = lowLanes[k]; hi[k] = highLanes[k]; }
#endif
        for (; i < n; ++i, at += attribute.itemSize)
            for (int k = 0; k < 3; ++k) {
                finite &= at[k] - at[k] == 0;
                lo[k] = at[k] < lo[k] ? at[k] : lo[k];
                hi[k] = at[k] > hi[k] ? at[k] : hi[k];
            }
        // NaN and infinity keep the rules of Math.min below.
        if (finite) {
            min.set(lo[0], lo[1], lo[2]);
            max.set(hi[0], hi[1], hi[2]);
            return *this;
        }
    }
    Vector3 point;
    for (uint64_t i = 0, n = attribute.count(); i < n; ++i) expandByPoint(attribute.getXYZ(i, point));
    return *this;
}

// three's BufferGeometry.computeBoundingBox: the positions' box, grown by each morph target's.
static void boxWithMorphs(const BufferGeometry& geometry, const BufferAttribute& position, Box3& box) {
    box.setFromBufferAttribute(position);
    Vector3 min, max;
    Box3 morphBox;
    for (const auto& morph : geometry.morphPositions) {
        morphBox.setFromBufferAttribute(*morph);
        if (geometry.morphTargetsRelative) {
            // Both corners come from the box before it grows (three 0.188.0: src/core/BufferGeometry.js:685-689).
            min.addVectors(box.min, morphBox.min);
            max.addVectors(box.max, morphBox.max);
            box.expandByPoint(min);
            box.expandByPoint(max);
        } else {
            box.expandByPoint(morphBox.min);
            box.expandByPoint(morphBox.max);
        }
    }
}

void BufferGeometry::computeBoundingBox() {
    TN_TRACE_OPERATION();
    if (boundingBox == nullptr) boundingBox = std::make_shared<Box3>();
    boundingBox->makeEmpty();
    const std::shared_ptr<BufferAttribute> position = getAttribute("position");
    if (position == nullptr) return;
    boxWithMorphs(*this, *position, *boundingBox);
}

const Box3& BufferGeometry::morphReachBox() const {
    const std::shared_ptr<BufferAttribute> position = getAttribute("position");
    const auto at = [](const std::shared_ptr<BufferAttribute>& attribute) {
        return std::pair<const BufferAttribute*, uint32_t>{attribute.get(), attribute ? attribute->version() : 0};
    };
    bool fresh = morphReachRevision_ == revision_ && morphReachAt_.size() == 1 + morphPositions.size() && morphReachAt_[0] == at(position);
    for (std::size_t i = 0; fresh && i < morphPositions.size(); ++i) fresh = morphReachAt_[1 + i] == at(morphPositions[i]);
    if (fresh) return morphReachBox_;
    morphReachBox_.makeEmpty();
    if (position) boxWithMorphs(*this, *position, morphReachBox_);
    morphReachRevision_ = revision_;
    morphReachAt_.clear();
    morphReachAt_.push_back(at(position));
    for (const auto& morph : morphPositions) morphReachAt_.push_back(at(morph));
    return morphReachBox_;
}

void BufferGeometry::computeBoundingSphere() {
    TN_TRACE_OPERATION();
    if (boundingSphere == nullptr) boundingSphere = std::make_shared<Sphere>();
    const std::shared_ptr<BufferAttribute> position = getAttribute("position");
    if (position == nullptr) return;
    Vector3& center = boundingSphere->center;
    Box3 box;
    boxWithMorphs(*this, *position, box);
    Vector3 point;
    const uint64_t vertices = position->count();
    box.getCenter(center);
    double maxRadiusSq = 0;
    if (const float* at = plainPositions(*position); at != nullptr && vertices > 0 &&
                                                     morphPositions.empty() && std::isfinite(center.x + center.y + center.z)) {
        const double cx = center.x, cy = center.y, cz = center.z;
        for (uint64_t i = 0; i < vertices; ++i, at += position->itemSize) {
            const double dx = cx - at[0], dy = cy - at[1], dz = cz - at[2], d = dx * dx + dy * dy + dz * dz;
            maxRadiusSq = d > maxRadiusSq ? d : maxRadiusSq;
        }
        boundingSphere->radius = std::sqrt(maxRadiusSq);
        return;
    }
    const auto includePoint = [&] {
        // Math.max propagates NaN; std::max would drop it and report a finite radius.
        const double d = center.distanceToSquared(point);
        maxRadiusSq = std::isnan(maxRadiusSq) || std::isnan(d) ? std::numeric_limits<double>::quiet_NaN() : std::max(maxRadiusSq, d);
    };
    for (uint64_t i = 0; i < vertices; ++i) {
        position->getXYZ(i, point);
        includePoint();
    }
    Vector3 offset;
    for (const auto& morph : morphPositions) {
        for (uint64_t i = 0; i < morph->count(); ++i) {
            morph->getXYZ(i, point);
            if (morphTargetsRelative) point.add(position->getXYZ(i, offset));
            includePoint();
        }
    }
    boundingSphere->radius = std::sqrt(maxRadiusSq);
}

bool BufferGeometry::growBoundingSphere(uint32_t version) {
    if (morphTargetsRelative && !morphPositions.empty()) return false;
    const std::shared_ptr<BufferAttribute> position = getAttribute("position");
    if (boundingSphere == nullptr || position == nullptr || position->itemSize != 3 || position->version() != version + 1) return false;
    const auto ranges = position->updateRanges();
    if (ranges.empty()) return false;
    double radiusSq = boundingSphere->radius * boundingSphere->radius;
    Vector3 point;
    for (const UpdateRange& range : ranges) {
        const uint64_t end = std::min(position->count(), (range.start + range.count + 2) / 3);
        for (uint64_t i = range.start / 3; i < end; ++i) {
            const double d = boundingSphere->center.distanceToSquared(position->getXYZ(i, point));
            if (std::isnan(d)) return false;
            radiusSq = std::max(radiusSq, d);
        }
    }
    boundingSphere->radius = std::sqrt(radiusSq);
    return true;
}

// three r188 BufferGeometry.computeTangents: accumulate the two UV derivatives, then
// orthogonalize once per referenced vertex. Existing unused tangent entries stay intact.
BufferGeometry::TangentResult BufferGeometry::computeTangents() {
    TN_TRACE_OPERATION();
    const auto position = getAttribute("position");
    const auto normal = getAttribute("normal");
    const auto uv = getAttribute("uv");
    if (!index || !position || !normal || !uv) return TangentResult::MissingAttributes;

    struct Directions {
        Vector3 s, t;
        bool used = false;
    };
    const uint64_t count = position->count();
    std::vector<Directions> directions(count);
    const uint64_t total = index->count();
    const auto accumulate = [&](double start, double length) {
        const double end = std::min(static_cast<double>(total), start + length);
        if (!(start < end) || std::isnan(length)) return true;
        if (start < 0 || std::floor(start) != start) return false;
        for (uint64_t j = static_cast<uint64_t>(start); static_cast<double>(j) < end; j += 3) {
            if (total - j < 3) return false;
            uint64_t vertices[3];
            for (unsigned k = 0; k < 3; ++k) {
                const double v = index->getX(j + k);
                if (!(v >= 0 && v < static_cast<double>(count)) || std::floor(v) != v) return false;
                vertices[k] = static_cast<uint64_t>(v);
                directions[vertices[k]].used = true;
            }
            const auto [a, b, c] = vertices;
            const double u = uv->getX(a), v = uv->getY(a);
            const double ub = uv->getX(b) - u, vb = uv->getY(b) - v;
            const double uc = uv->getX(c) - u, vc = uv->getY(c) - v;
            const double r = 1.0 / (ub * vc - uc * vb);
            if (!std::isfinite(r)) continue;
            Vector3 origin, ab, ac, s, t;
            position->getXYZ(a, origin);
            position->getXYZ(b, ab).sub(origin);
            position->getXYZ(c, ac).sub(origin);
            s.copy(ab).multiplyScalar(vc).addScaledVector(ac, -vb).multiplyScalar(r);
            t.copy(ac).multiplyScalar(ub).addScaledVector(ab, -uc).multiplyScalar(r);
            for (const auto vertex : vertices) {
                directions[vertex].s.add(s);
                directions[vertex].t.add(t);
            }
        }
        return true;
    };
    if (groups.empty()) {
        if (!accumulate(0, static_cast<double>(total))) return TangentResult::InvalidIndex;
    } else {
        for (const auto& group : groups)
            if (!accumulate(group.start, group.count)) return TangentResult::InvalidIndex;
    }

    auto tangent = getAttribute("tangent");
    if (!tangent || tangent->count() != count) {
        tangent = std::make_shared<BufferAttribute>(Scalar::F32, 4 * count, 4);
        setAttribute("tangent", tangent);
    }
    for (uint64_t i = 0; i < count; ++i) {
        const auto& d = directions[i];
        if (!d.used) continue;
        Vector3 n, axis, cross;
        normal->getXYZ(i, n);
        axis.copy(d.s).addScaledVector(n, -n.dot(d.s)).normalize();
        if (axis.lengthSq() == 0) {
            const Vector3 basis = std::abs(n.x) < 0.9 ? Vector3(1, 0, 0) : Vector3(0, 1, 0);
            axis.crossVectors(n, basis).normalize();
        }
        const double w = cross.crossVectors(n, d.s).dot(d.t) < 0 ? -1 : 1;
        tangent->setXYZW(i, axis.x, axis.y, axis.z, w);
    }
    transformed = true;
    return TangentResult::Complete;
}

void BufferGeometry::computeVertexNormals() {
    TN_TRACE_OPERATION();
    const std::shared_ptr<BufferAttribute> position = getAttribute("position");
    if (position == nullptr) return;
    std::shared_ptr<BufferAttribute> normal = getAttribute("normal");
    if (normal == nullptr || normal->count() != position->count()) {
        normal = BufferAttribute::fromFloats(std::vector<double>(position->count() * 3, 0.0), 3);
        setAttribute("normal", normal);
    } else {
        for (uint64_t i = 0; i < normal->count(); ++i) normal->setXYZ(i, 0, 0, 0);
    }

    Vector3 pA, pB, pC, nA, nB, nC, cb, ab;
    if (index != nullptr) {
        for (uint64_t i = 0; i < index->count(); i += 3) {
            const uint64_t vA = static_cast<uint64_t>(index->getX(i + 0));
            const uint64_t vB = static_cast<uint64_t>(index->getX(i + 1));
            const uint64_t vC = static_cast<uint64_t>(index->getX(i + 2));
            position->getXYZ(vA, pA);
            position->getXYZ(vB, pB);
            position->getXYZ(vC, pC);
            cb.subVectors(pC, pB);
            ab.subVectors(pA, pB);
            cb.cross(ab);
            normal->getXYZ(vA, nA);
            normal->getXYZ(vB, nB);
            normal->getXYZ(vC, nC);
            nA.add(cb);
            nB.add(cb);
            nC.add(cb);
            normal->setXYZ(vA, nA.x, nA.y, nA.z);
            normal->setXYZ(vB, nB.x, nB.y, nB.z);
            normal->setXYZ(vC, nC.x, nC.y, nC.z);
        }
    } else {
        for (uint64_t i = 0; i < position->count(); i += 3) {
            position->getXYZ(i + 0, pA);
            position->getXYZ(i + 1, pB);
            position->getXYZ(i + 2, pC);
            cb.subVectors(pC, pB);
            ab.subVectors(pA, pB);
            cb.cross(ab);
            normal->setXYZ(i + 0, cb.x, cb.y, cb.z);
            normal->setXYZ(i + 1, cb.x, cb.y, cb.z);
            normal->setXYZ(i + 2, cb.x, cb.y, cb.z);
        }
    }
    normalizeNormals();
    normal->setNeedsUpdate();
}

void BufferGeometry::normalizeNormals() {
    TN_TRACE_OPERATION();
    std::shared_ptr<BufferAttribute> normals = getAttribute("normal");
    if (normals == nullptr) return;
    Vector3 vector;
    for (uint64_t i = 0, n = normals->count(); i < n; ++i) {
        normals->getXYZ(i, vector).normalize();
        normals->setXYZ(i, vector.x, vector.y, vector.z);
    }
}

std::shared_ptr<BufferAttribute> BufferAttribute::clone() const {
    TN_TRACE_OPERATION();
    auto copy = std::make_shared<BufferAttribute>(store->scalar(), store->count(), itemSize, normalized);
    copy->store->setClamped(store->clamped());
    copy->store->write(0, std::as_const(*store).data(), store->byteLength());
    copy->name = name;
    copy->usage = usage;
    copy->gpuType = gpuType;
    copy->perInstance = perInstance;
    copy->countLimit = countLimit;
    copy->omittedItemSize = omittedItemSize;
    copy->nanCount = nanCount;
    copy->meshPerAttribute = meshPerAttribute;
    copy->indexClassBits = indexClassBits;
    return copy;
}

void BufferAttribute::setCount(uint64_t items) {
    nanCount = false;
    countLimit = items;
}

void BufferAttribute::setItemSize(int size) {
    itemSize = size;
    if (omittedItemSize) {
        omittedItemSize = false;
        return;
    }
    // The array is what the engine holds, so a count written before the regrouping no longer describes it.
    countLimit = std::numeric_limits<uint64_t>::max();
}

BufferAttribute& BufferAttribute::copy(const BufferAttribute& source) {
    TN_TRACE_OPERATION();
    if (&source == this) return *this;
    // A new store, as three's `new source.array.constructor(source.array)`: a GPU copy keyed to the old one is not reused.
    auto next = std::make_shared<BufferStore>(source.store->scalar(), source.store->count());
    next->write(0, std::as_const(*source.store).data(), source.store->byteLength());
    next->setClamped(source.store->clamped());
    next->setVersion(store->version());
    store = std::move(next);
    itemSize = source.itemSize;
    normalized = source.normalized;
    usage = source.usage;
    gpuType = source.gpuType;
    name = source.name;
    countLimit = source.countLimit;
    omittedItemSize = source.omittedItemSize;
    nanCount = source.nanCount;
    if (perInstance) meshPerAttribute = source.perInstance ? source.meshPerAttribute : std::nullopt;
    return *this;
}

namespace {

std::shared_ptr<BufferAttribute> cloneAttribute(const BufferAttribute& source) { return source.clone(); }

}  // namespace

std::shared_ptr<BufferGeometry> BufferGeometry::clone() const {
    TN_TRACE_OPERATION();
    auto geometry = std::make_shared<BufferGeometry>();
    geometry->type = type;
    geometry->parameters = parameters;
    geometry->wireSource = wireSource;
    geometry->lathePoints = lathePoints;
    geometry->shapeParameters = shapeParameters;
    geometry->extrudeParameters = extrudeParameters;
    geometry->tubeData = tubeData;
    geometry->copy(*this);
    return geometry;
}

BufferGeometry& BufferGeometry::copy(const BufferGeometry& source) {
    TN_TRACE_OPERATION();
    index = source.index ? source.index->clone() : nullptr;
    attributes.clear();
    attributeOrder.clear();
    for (const auto& name : source.attributeOrder) setAttribute(name, source.attributes.at(name)->clone());
    morphPositions.clear();
    morphNormals.clear();
    for (const auto& target : source.morphPositions) morphPositions.push_back(target->clone());
    for (const auto& target : source.morphNormals) morphNormals.push_back(target->clone());
    morphTargetsRelative = source.morphTargetsRelative;
    instanced = source.instanced;
    instanceCount = source.instanceCount;
    groups = source.groups;
    boundingBox = source.boundingBox ? std::make_shared<Box3>(*source.boundingBox) : nullptr;
    boundingSphere = source.boundingSphere ? std::make_shared<Sphere>(*source.boundingSphere) : nullptr;
    drawRange = source.drawRange;
    name = source.name;
    bumpRevision();
    return *this;
}

const std::vector<std::shared_ptr<BufferGeometry>>& BufferGeometry::groupViews() const {
    if (groupViewsRevision_ == revision_) return groupViews_;
    groupViewsRevision_ = revision_;
    groupViews_.clear();
    const auto position = attributes.find("position");
    const uint64_t total = index ? index->count() : position != attributes.end() ? position->second->count() : 0;
    for (const GeometryGroup& group : groups) {
        // `addGroup(0, Infinity)` runs to the end; a start past it, or a count of nothing, draws nothing.
        const double first = std::max({group.start, drawRange.start, 0.0});
        const double last = std::min({group.start + group.count, drawRange.start + drawRange.count,
                                      static_cast<double>(total)});
        if (!(last > first)) {
            groupViews_.push_back(nullptr);
            continue;
        }
        auto view = std::make_shared<BufferGeometry>();
        view->attributes = attributes;
        view->attributeOrder = attributeOrder;
        std::vector<uint32_t> slice;
        slice.reserve(static_cast<std::size_t>(last - first));
        const auto begin = static_cast<uint64_t>(first), end = static_cast<uint64_t>(last);
        if (index && end > begin && index->itemSize == 1 && !index->normalized &&
            (index->store->scalar() == Scalar::U16 || index->store->scalar() == Scalar::U32)) {
            const std::byte* bytes = std::as_const(*index->store).data();
            if (index->store->scalar() == Scalar::U16) {
                for (uint64_t at = begin; at < end; ++at) {
                    uint16_t value;
                    std::memcpy(&value, bytes + at * sizeof(value), sizeof(value));
                    slice.push_back(value);
                }
            } else {
                slice.resize(end - begin);
                std::memcpy(slice.data(), bytes + begin * sizeof(uint32_t), slice.size() * sizeof(uint32_t));
            }
        } else {
            for (auto at = begin; at < end; ++at)
                slice.push_back(index ? static_cast<uint32_t>(index->getX(at)) : static_cast<uint32_t>(at));
        }
        view->index = BufferAttribute::fromIndices(slice);
        view->boundingBox = boundingBox;
        view->boundingSphere = boundingSphere;
        view->name = name;
        groupViews_.push_back(std::move(view));
    }
    return groupViews_;
}

void BufferAttribute::dispose() {
    TN_TRACE_OPERATION();
    if (releaseGpuCopy) releaseGpuCopy();
    else store->releaseGpuCopy();
    Event event{"dispose"};
    dispatchEvent(event);
}

void BufferGeometry::dispose() {
    TN_TRACE_OPERATION();
    if (index) index->store->releaseGpuCopy();
    for (const auto& [name, attribute] : attributes) attribute->store->releaseGpuCopy();
    for (const auto& target : morphPositions) target->store->releaseGpuCopy();
    for (const auto& target : morphNormals) target->store->releaseGpuCopy();
    // three's BufferGeometry.dispose dispatches `dispose` after the GPU copies go, so a listener runs
    // once per dispose and may release whatever it built from this geometry.
    Event event{"dispose"};
    dispatchEvent(event);
}

std::shared_ptr<BufferGeometry> BufferGeometry::toNonIndexed() const {
    TN_TRACE_OPERATION();
    if (index == nullptr) return nullptr;
    auto geometry = std::make_shared<BufferGeometry>();
    const std::vector<double> indices = index->toNumbers();
    const auto expand = [&indices](const std::shared_ptr<BufferAttribute>& attribute) {
        // Raw element copies, as three's convertBufferAttribute does (array2[i] = array[j]): reading
        // through getComponent would denormalize and fromDoubles would not re-normalize.
        const uint64_t elementBytes = scalarSize(attribute->store->scalar());
        if (attribute->itemSize <= 0) throw std::invalid_argument("toNonIndexed needs a positive itemSize");
        const uint64_t size = static_cast<uint64_t>(attribute->itemSize);
        const uint64_t itemBytes = size * elementBytes;
        if (indices.size() > std::numeric_limits<size_t>::max() / itemBytes)
            throw std::length_error("toNonIndexed attribute exceeds addressable storage");
        auto copy = std::make_shared<BufferAttribute>(attribute->store->scalar(), indices.size() * size,
                                                      attribute->itemSize, attribute->normalized);
        copy->store->setClamped(attribute->store->clamped());
        const double count = static_cast<double>(attribute->store->count());
        std::byte* to = copy->store->data();
        const std::byte* from = std::as_const(*attribute->store).data();
        uint64_t out = 0;
        for (const double vertex : indices) {
            const double first = vertex * static_cast<double>(size);
            if (first >= 0 && first + size <= count && std::floor(first) == first) {
                std::memcpy(to + out * elementBytes, from + static_cast<uint64_t>(first) * elementBytes, itemBytes);
                out += size;
            } else {
                // Three still reads the available components of a partial last item.
                for (uint64_t j = 0; j < size; ++j) {
                    const double at = first + j;
                    copy->setRaw(out++, at >= 0 && at < count && std::floor(at) == at
                        ? attribute->raw(static_cast<uint64_t>(at)) : std::numeric_limits<double>::quiet_NaN());
                }
            }
        }
        return copy;
    };
    for (const auto& name : attributeOrder) geometry->setAttribute(name, expand(attributes.at(name)));
    for (const auto& target : morphPositions) geometry->morphPositions.push_back(expand(target));
    for (const auto& target : morphNormals) geometry->morphNormals.push_back(expand(target));
    geometry->morphTargetsRelative = morphTargetsRelative;
    for (const GeometryGroup& group : groups) {
        geometry->addGroup(group.start, group.count, group.materialIndex);
    }
    return geometry;
}

std::string BufferGeometry::mergeFrom(const std::vector<const BufferGeometry*>& parts, bool indexed,
                                      const std::vector<std::string>& names) {
    std::vector<std::vector<const BufferAttribute*>> lists;
    for (const std::string& name : names) {
        auto& list = lists.emplace_back();
        for (const BufferGeometry* part : parts) {
            const auto it = part->attributes.find(name);
            if (it == part->attributes.end()) return "?";
            const BufferAttribute& attribute = *it->second;
            if (attribute.store->count() != attribute.count() * static_cast<uint64_t>(attribute.itemSize)) return "?";
            list.push_back(&attribute);
        }
    }
    if (indexed) {
        std::vector<double> values;
        double offset = 0;
        for (const BufferGeometry* part : parts) {
            const auto position = part->attributes.find("position");
            if (part->index == nullptr || position == part->attributes.end()) return "?";
            const BufferAttribute& source = *part->index;
            const uint64_t count = source.count();
            // Standard index buffers have one unnormalized unsigned integer per item. The other
            // layouts keep getX's component and normalization semantics, including shortened counts.
            if (count != 0 && source.itemSize == 1 && !source.normalized &&
                (source.store->scalar() == Scalar::U16 || source.store->scalar() == Scalar::U32)) {
                const std::byte* bytes = std::as_const(*source.store).data();
                const auto shifted = [offset](double value) { return value + offset; };
                if (source.store->scalar() == Scalar::U16)
                    appendNumbers<uint16_t>(values, bytes, count, shifted);
                else
                    appendNumbers<uint32_t>(values, bytes, count, shifted);
            } else {
                for (uint64_t j = 0; j < count; ++j) values.push_back(source.getX(j) + offset);
            }
            offset += static_cast<double>(position->second->count());
        }
        setIndex(BufferAttribute::fromIndexNumbers(values));
    }
    for (size_t n = 0; n < names.size(); ++n) {
        const BufferAttribute& first = *lists[n].front();
        uint64_t total = 0;
        for (const BufferAttribute* attribute : lists[n]) {
            const bool sameType = attribute->store->scalar() == first.store->scalar() &&
                                  attribute->store->clamped() == first.store->clamped();
            const char* field = !sameType                                           ? "array"
                                : attribute->itemSize != first.itemSize             ? "itemSize"
                                : attribute->normalized != first.normalized         ? "normalized"
                                : attribute->gpuType != first.gpuType               ? "gpuType"
                                                                                    : nullptr;
            if (field != nullptr) return std::string(field) + '\n' + names[n];
            total += attribute->store->count();
        }
        auto merged = std::make_shared<BufferAttribute>(first.store->scalar(), total, first.itemSize, first.normalized);
        merged->store->setClamped(first.store->clamped());
        merged->gpuType = first.gpuType;
        std::byte* to = merged->store->data();
        for (const BufferAttribute* attribute : lists[n]) {
            const uint64_t bytes = attribute->store->byteLength();
            if (bytes != 0) std::memcpy(to, std::as_const(*attribute->store).data(), bytes);
            to += bytes;
        }
        setAttribute(names[n], std::move(merged));
    }
    return "";
}

BufferGeometry& BufferGeometry::applyMatrix4(const Matrix4& matrix) {
    TN_TRACE_OPERATION();
    const std::shared_ptr<BufferAttribute> position = getAttribute("position");
    if (position != nullptr) {
        position->applyMatrix4(matrix);
        position->setNeedsUpdate();
    }
    const std::shared_ptr<BufferAttribute> normal = getAttribute("normal");
    if (normal != nullptr) {
        Matrix3 normalMatrix;
        normalMatrix.getNormalMatrix(matrix);
        normal->applyNormalMatrix(normalMatrix);
        normal->setNeedsUpdate();
    }
    const std::shared_ptr<BufferAttribute> tangent = getAttribute("tangent");
    if (tangent != nullptr) {
        tangent->transformDirection(matrix);
        tangent->setNeedsUpdate();
    }
    if (boundingBox != nullptr) computeBoundingBox();
    if (boundingSphere != nullptr) computeBoundingSphere();
    transformed = true;
    bumpRevision();
    return *this;
}

BufferGeometry& BufferGeometry::translate(double x, double y, double z) {
    TN_TRACE_OPERATION();
    Matrix4 matrix;
    matrix.makeTranslation(x, y, z);
    return applyMatrix4(matrix);
}

BufferGeometry& BufferGeometry::rotateX(double angle) {
    TN_TRACE_OPERATION();
    Matrix4 matrix;
    matrix.makeRotationX(angle);
    return applyMatrix4(matrix);
}

BufferGeometry& BufferGeometry::rotateY(double angle) {
    TN_TRACE_OPERATION();
    Matrix4 matrix;
    matrix.makeRotationY(angle);
    return applyMatrix4(matrix);
}

BufferGeometry& BufferGeometry::rotateZ(double angle) {
    TN_TRACE_OPERATION();
    Matrix4 matrix;
    matrix.makeRotationZ(angle);
    return applyMatrix4(matrix);
}

BufferGeometry& BufferGeometry::scale(double x, double y, double z) {
    TN_TRACE_OPERATION();
    Matrix4 matrix;
    matrix.makeScale(x, y, z);
    return applyMatrix4(matrix);
}

BufferGeometry& BufferGeometry::center() {
    TN_TRACE_OPERATION();
    computeBoundingBox();
    Vector3 offset;
    boundingBox->getCenter(offset);
    offset.negate();
    return translate(offset.x, offset.y, offset.z);
}

std::string BufferGeometry::parametersJson() const {
    if (parameters.empty()) return {};
    std::string json = "{";
    bool first = true;
    for (const auto& [name, value] : parameters) {
        if (!first) json += ",";
        first = false;
        json += "\"" + name + "\":" + value;
    }
    json += "}";
    return json;
}

std::string BufferGeometry::groupsJson() const {
    std::string json = "[";
    for (size_t i = 0; i < groups.size(); ++i) {
        if (i) json += ",";
        json += "{\"count\":" + jsonNumber(groups[i].count) +
                ",\"materialIndex\":" + jsonNumber(groups[i].materialIndex) +
                ",\"start\":" + jsonNumber(groups[i].start) + "}";
    }
    json += "]";
    return json;
}

}  // namespace tn::engine
