// PRD-508 phase 3: the edges a JS caller can reach that the reference fixtures do not state. Every
// expected value is what node prints for the same JS (String(n), typed-array writes, Math.round).

#include "check.h"
#include "engine/scene/geometry.h"

#include <cmath>
#include <cstring>
#include <cstdint>
#include <string>
#include <limits>
#include <vector>

using namespace tn::engine;

namespace {

void jsNumbers() {
    const std::pair<double, const char*> cases[] = {
        {100000, "100000"},       {1e-7, "1e-7"},       {1e21, "1e+21"},  {123.456, "123.456"},
        {0.000001, "0.000001"},   {-0.0, "0"},          {1.5e-7, "1.5e-7"}, {9007199254740992.0, "9007199254740992"},
        {1e20, "100000000000000000000"}, {0.1, "0.1"}, {5e-324, "5e-324"},
        {1.7976931348623157e308, "1.7976931348623157e+308"}, {-1234.5, "-1234.5"}};
    for (const auto& [value, expected] : cases) {
        const std::string got = jsNumber(value);
        if (got != expected) std::fprintf(stderr, "jsNumber(%.17g) = %s, want %s\n", value, got.c_str(), expected);
        CHECK(got == expected);
    }
}

// Typed-array writes wrap as ToUintN/ToIntN do; Float32 rounds as Math.fround.
void typedWrites() {
    BufferAttribute bulk(Scalar::U8, 4, 2, true);
    const double values[] = {-1, 2.5, 260};
    CHECK(bulk.set(values, 1));
    CHECK(bulk.raw(1) == 255 && bulk.raw(2) == 2 && bulk.raw(3) == 4);
    CHECK(!bulk.set(values, 2) && !bulk.set(values, UINT64_MAX));
    CHECK(bulk.set({}, 4) && !bulk.set({}, 5));
    CHECK(bulk.raw(2) == 2 && bulk.raw(3) == 4);
    CHECK(bulk.copyArray(values));
    CHECK(bulk.raw(0) == 255 && bulk.raw(1) == 2 && bulk.raw(2) == 4 && bulk.raw(3) == 4);

    BufferAttribute clamped(Scalar::U8, 6, 3);
    clamped.store->setClamped(true);
    const double bytes[] = {-1, 258, 2.5, 3.5, 2.6, 254.5};
    CHECK(clamped.copyArray(bytes));
    CHECK(clamped.raw(0) == 0 && clamped.raw(1) == 255 && clamped.raw(2) == 2);
    CHECK(clamped.raw(3) == 4 && clamped.raw(4) == 3 && clamped.raw(5) == 254);
    clamped.setXYZ(1, -INFINITY, INFINITY, std::nan(""));
    CHECK(clamped.raw(3) == 0 && clamped.raw(4) == 255 && clamped.raw(5) == 0);
    auto clone = clamped.clone();
    clone->setXYZ(0, 3.5, 2.5, 258);
    CHECK(clone->raw(0) == 4 && clone->raw(1) == 2 && clone->raw(2) == 255);
    CHECK(clamped.raw(0) == 0);
    clone->copy(bulk).setRaw(0, -1);
    CHECK(clone->raw(0) == 255);
    clone->copy(clamped).setComponent(0, 0, 258);
    CHECK(clone->raw(0) == 255);

    auto u16 = std::make_shared<BufferAttribute>(Scalar::U16, 4, 1);
    u16->setRaw(0, -1);
    u16->setRaw(1, 65536);
    u16->setRaw(2, std::nan(""));
    CHECK(u16->raw(0) == 65535 && u16->raw(1) == 0 && u16->raw(2) == 0);
    BufferAttribute i8(Scalar::I8, 2, 1), i16(Scalar::I16, 1, 1), u32(Scalar::U32, 1, 1), i32(Scalar::I32, 1, 1), u8(Scalar::U8, 1, 1);
    i8.setRaw(0, 200);
    i8.setRaw(1, -3.9);
    i16.setRaw(0, -32769);
    u32.setRaw(0, -1);
    i32.setRaw(0, 2147483648.0);
    u8.setRaw(0, 3.9);
    CHECK(i8.raw(0) == -56 && i8.raw(1) == -3 && i16.raw(0) == 32767 && u32.raw(0) == 4294967295.0);
    CHECK(i32.raw(0) == -2147483648.0 && u8.raw(0) == 3);
    BufferAttribute f32(Scalar::F32, 1, 1);
    f32.setRaw(0, 0.1);
    CHECK(f32.raw(0) == 0.10000000149011612);
}

// A normalized attribute stores round(v * max) and reads it back divided, and toNonIndexed copies the
// stored integers, not the denormalized reals.
void normalized() {
    auto position = std::make_shared<BufferAttribute>(Scalar::U16, 3, 3, true);
    position->setX(0, 0.5);
    CHECK(position->raw(0) == 32768);
    CHECK(position->getX(0) == 32768.0 / 65535.0);
    BufferGeometry geometry;
    geometry.setAttribute("position", position);
    geometry.setIndexFromArray({0, 0});
    geometry.morphPositions = {position, position->clone()};
    geometry.morphNormals = {BufferAttribute::fromFloats({1, -2, 3}, 3)};
    geometry.morphTargetsRelative = true;
    const auto flat = geometry.toNonIndexed();
    CHECK(flat->morphTargetsRelative && flat->morphPositions.size() == 2 && flat->morphNormals.size() == 1);
    if (flat->morphPositions.size() != 2 || flat->morphNormals.size() != 1) return;
    for (const auto& target : flat->morphPositions) {
        CHECK(target->store != position->store && target->normalized && target->raw(3) == 32768);
    }
    CHECK(flat->morphNormals.front()->toNumbers() == std::vector<double>({1, -2, 3, 1, -2, 3}));
    const auto copied = flat->getAttribute("position");
    CHECK(copied->normalized && copied->raw(0) == 32768 && copied->raw(3) == 32768);
}

// The whole-attribute read answers what `getComponent` answers, for each array type and for a shortened count.
void floatsMatchComponents() {
    // Whole raw storage is independent of item size, count limit and normalization.
    for (const Scalar scalar : {Scalar::F32, Scalar::F64, Scalar::I8, Scalar::U8, Scalar::I16, Scalar::U16, Scalar::I32, Scalar::U32}) {
        const std::vector<double> samples = {0.0, -0.0, -1, 0.5, 65535, 4294967295.0, std::nan(""), INFINITY, -INFINITY};
        auto attribute = BufferAttribute::fromDoubles(scalar, samples, 3, true);
        attribute->setCount(1);
        const auto clone = attribute->clone();
        CHECK(clone->count() == 1 && clone->store != attribute->store);
        CHECK(clone->store->count() == samples.size());
        const auto before = attribute->store->writes();
        const auto numbers = attribute->toNumbers();
        CHECK(numbers.size() == samples.size());
        for (uint64_t i = 0; i < numbers.size(); ++i) {
            const double expected = attribute->raw(i);
            CHECK(std::isnan(expected) ? std::isnan(numbers[i]) :
                (numbers[i] == expected && std::signbit(numbers[i]) == std::signbit(expected)));
        }
        CHECK(attribute->store->writes() == before);
    }
    BufferAttribute empty(Scalar::U16, 0, 1);
    CHECK(empty.toNumbers().empty());
    int pulls = 0;
    static int* pullCount = nullptr;
    pullCount = &pulls;
    BufferStore::pullHook = [](const BufferStore&, std::byte* data) -> uint64_t {
        ++*pullCount;
        const uint16_t values[] = {17, 65535, 3};
        std::memcpy(data, values, sizeof(values));
        return 3;
    };
    {
        BufferAttribute deferred(Scalar::U16, 4, 1);
        deferred.store->defer();
        const auto writes = deferred.store->writes();
        CHECK(deferred.toNumbers() == std::vector<double>({17, 65535, 3, 0}));
        CHECK(deferred.toNumbers() == std::vector<double>({17, 65535, 3, 0}));
        CHECK(pulls == 1 && deferred.store->writes() == writes);
    }
    BufferStore::pullHook = nullptr;
    pullCount = nullptr;
    for (const Scalar scalar : {Scalar::F32, Scalar::F64, Scalar::I8, Scalar::U8, Scalar::I16, Scalar::U16, Scalar::I32, Scalar::U32})
        for (const bool normalize : {false, true}) {
            if (normalize && scalar == Scalar::F64) continue;  // refused when an attribute is made
            for (const int size : {1, 2, 3, 4}) {
                BufferAttribute attribute(scalar, 24, size, normalize);
                const double values[] = {-128, 127, 0, 255, -32768, 32767, 65535, 1, -2147483648.0, 2147483647, 4294967295.0, 77};
                for (uint64_t i = 0; i < 24; ++i) attribute.setRaw(i, values[i % 12]);
                if (size == 4) attribute.setCount(5);
                const std::vector<float> floats = attribute.toFloats();
                CHECK(floats.size() == attribute.count() * uint64_t(size));
                for (uint64_t i = 0; i < floats.size(); ++i)
                    CHECK(floats[i] == static_cast<float>(attribute.getComponent(i / uint64_t(size), int(i % uint64_t(size)))));
            }
        }
}

// Past the end reads NaN (undefined in JS) and writes nothing; an index whose element would wrap
// past 2^64 is out of range, not a wrapped-around element.
void outOfRange() {
    auto a = std::make_shared<BufferAttribute>(Scalar::F32, 6, 3);
    CHECK(std::isnan(a->getX(1000000000)));
    BufferGeometry geometry;
    geometry.setAttribute("position", BufferAttribute::fromFloats({1, 2, 3, 4}, 3));
    geometry.setIndexFromArray({1, 9});
    const auto expanded = geometry.toNonIndexed()->getAttribute("position");
    CHECK(expanded->raw(0) == 4 && std::isnan(expanded->raw(1)) && std::isnan(expanded->raw(3)));
    a->setX(1000000000, 1);
    uint64_t at = 0;
    CHECK(!a->element(UINT64_MAX / 3 + 1, 0, at));
    CHECK(std::isnan(a->getComponent(UINT64_MAX / 3 + 1, 0)));
    CHECK(!a->element(1, 3, at) && a->element(1, 2, at) && at == 5);
}

// Math.max propagates NaN: a NaN position gives a NaN radius, not a finite one.
void nanBounds() {
    BufferGeometry geometry;
    geometry.setAttribute("position", BufferAttribute::fromFloats({0, 0, 0, std::nan(""), 0, 0, 1, 0, 0}, 3));
    geometry.computeBoundingSphere();
    CHECK(std::isnan(geometry.boundingSphere->radius));
}

// The scan of plain floats answers what the general one answers: the same values as float64 take the general one.
void plainBounds() {
    const auto same = [](double a, double b) { return a == b || (std::isnan(a) && std::isnan(b)); };
    for (const int size : {3, 4})
        for (const double odd : {0.25, double(NAN), double(INFINITY), -double(INFINITY)})
            for (const uint64_t vertices : {uint64_t(0), uint64_t(1), uint64_t(1001)})
                for (const uint64_t where : {uint64_t(0), uint64_t(1), uint64_t(1500)}) {
                    std::vector<double> values(vertices * uint64_t(size));
                    for (uint64_t i = 0; i < values.size(); ++i) values[i] = float(std::sin(double(i) * 12.9898) * 430.5 + 90);
                    if (where < values.size()) values[where] = odd;
                    BufferGeometry plain, general;
                    plain.setAttribute("position", BufferAttribute::fromDoubles(Scalar::F32, values, size));
                    general.setAttribute("position", BufferAttribute::fromDoubles(Scalar::F64, values, size));
                    for (BufferGeometry* geometry : {&plain, &general}) {
                        geometry->computeBoundingBox();
                        geometry->computeBoundingSphere();
                    }
                    const Box3 &a = *plain.boundingBox, &b = *general.boundingBox;
                    CHECK(same(a.min.x, b.min.x) && same(a.min.y, b.min.y) && same(a.min.z, b.min.z));
                    CHECK(same(a.max.x, b.max.x) && same(a.max.y, b.max.y) && same(a.max.z, b.max.z));
                    const Sphere &c = *plain.boundingSphere, &d = *general.boundingSphere;
                    CHECK(same(c.center.x, d.center.x) && same(c.center.y, d.center.y) && same(c.center.z, d.center.z));
                    CHECK(same(c.radius, d.radius));
                }

    // A base vertex can stay inside the old sphere while its relative target moves outside.
    BufferGeometry moving;
    auto position = BufferAttribute::fromFloats({0, 0, 0}, 3);
    moving.setAttribute("position", position);
    moving.morphTargetsRelative = true;
    moving.morphPositions.push_back(BufferAttribute::fromFloats({10, 0, 0}, 3));
    moving.computeBoundingSphere();
    CHECK(moving.boundingSphere->center.x == 5 && moving.boundingSphere->radius == 5);
    const auto version = position->version();
    position->setXYZ(0, 5, 0, 0);
    position->addUpdateRange(0, 3);
    position->setNeedsUpdate();
    if (!moving.growBoundingSphere(version)) moving.computeBoundingSphere();
    CHECK(moving.boundingSphere->center.x + moving.boundingSphere->radius >= 15);
}

// Compare the SIMD path to the exact ordered scalar float scan, including signed zero,
// ignored padding, incomplete tails and count limits. The final xyz must not overread.
void orderedFloatBounds() {
    const auto same = [](double a, double b) {
        return (std::isnan(a) && std::isnan(b)) || (a == b && std::signbit(a) == std::signbit(b));
    };
    for (const int stride : {3, 4, 7})
        for (const uint64_t count : {uint64_t(1), uint64_t(2), uint64_t(3), uint64_t(17)})
            for (int odd = 0; odd < 6; ++odd)
                for (bool limited : {false, true}) {
                    const uint64_t capacity = count + (limited ? 2 : 0);
                    std::vector<double> v(capacity * stride + (limited ? 1 : 0), NAN);
                    for (uint64_t i = 0; i < capacity; ++i) {
                        v[i * stride] = i % 2 == 0 ? -0.0 : 0.0;
                        v[i * stride + 1] = i % 2 == 0 ? 0.0 : -0.0;
                        v[i * stride + 2] = double(i % 5) - 2.0;
                    }
                    if (odd == 1) v[(count - 1) * stride + 2] = NAN;
                    if (odd == 2) v[0] = INFINITY;
                    if (odd == 3) v[(count - 1) * stride + 1] = -INFINITY;
                    if (odd == 4) v[0] = std::numeric_limits<float>::denorm_min();
                    if (odd == 5) v[0] = NAN;
                    const auto attr = BufferAttribute::fromFloats(v, stride);
                    if (limited) attr->setCount(count);
                    Box3 expected, actual;
                    expected.makeEmpty();
                    bool finite = true;
                    for (uint64_t i = 0; i < count; ++i)
                        for (int k = 0; k < 3; ++k) finite &= std::isfinite(attr->getComponent(i, k));
                    if (finite) {
                        double lo[3], hi[3];
                        for (int k = 0; k < 3; ++k) lo[k] = hi[k] = attr->getComponent(0, k);
                        for (uint64_t i = 0; i < count; ++i)
                            for (int k = 0; k < 3; ++k) {
                                const double x = attr->getComponent(i, k);
                                lo[k] = x < lo[k] ? x : lo[k];
                                hi[k] = x > hi[k] ? x : hi[k];
                            }
                        expected.min.set(lo[0], lo[1], lo[2]);
                        expected.max.set(hi[0], hi[1], hi[2]);
                    } else {
                        Vector3 p;
                        for (uint64_t i = 0; i < count; ++i) expected.expandByPoint(attr->getXYZ(i, p));
                    }
                    const auto writes = attr->store->writes();
                    actual.setFromBufferAttribute(*attr);
                    CHECK(same(actual.min.x, expected.min.x) && same(actual.min.y, expected.min.y) && same(actual.min.z, expected.min.z));
                    CHECK(same(actual.max.x, expected.max.x) && same(actual.max.y, expected.max.y) && same(actual.max.z, expected.max.z));
                    CHECK(attr->store->writes() == writes);
                }
}

// fromDoubles is the bulk path of every `new BufferAttribute(array, n)`: it must store exactly what
// the element-wise typed-array write (setRaw) stores, edges included.
void fromDoublesMatchesSetRaw() {
    const std::vector<double> values = {0,      -0.0,    1,        -1,     0.5,     -0.5,    127,   127.9,  128,
                                        -128,   -128.5,  -129,     255,    255.9,   256,     -0.99, 32767, 32768,
                                        65535,  65536,   -32768,   -32769, 2147483647.0, 2147483648.0, -2147483648.0,
                                        4294967295.0, 4294967296.0, 1e20,  -1e20,   std::nan(""), INFINITY, -INFINITY,
                                        3.4e38, 1e-46,  0.1,      -3.9};
    for (const Scalar scalar : {Scalar::F32, Scalar::F64, Scalar::I8, Scalar::U8, Scalar::I16, Scalar::U16,
                                Scalar::I32, Scalar::U32}) {
        const auto bulk = BufferAttribute::fromDoubles(scalar, values, 1, false);
        BufferAttribute each(scalar, values.size(), 1);
        for (std::size_t i = 0; i < values.size(); ++i) each.setRaw(i, values[i]);
        CHECK(bulk->store->count() == values.size());
        for (std::size_t i = 0; i < values.size(); ++i) {
            const double a = bulk->raw(i), b = each.raw(i);
            const bool same = (std::isnan(a) && std::isnan(b)) || (a == b && std::signbit(a) == std::signbit(b));
            if (!same) std::fprintf(stderr, "scalar %d element %zu (%.17g): bulk %.17g, setRaw %.17g\n", int(scalar), i, values[i], a, b);
            CHECK(same);
        }
    }
}

bool sameNumber(double a, double b) { return (std::isnan(a) && std::isnan(b)) || (a == b && std::signbit(a) == std::signbit(b)); }

// getXYZ, setXYZ, applyMatrix4 and toNonIndexed read Float32 items in place: each must store exactly
// what the element path (raw, setRaw, Vector3 math) stores, for itemSize 3 and 4, past the end too.
void floatItemsMatchElements() {
    const std::vector<double> values = {0, -0.0, 0.1, -3.9, 1e39, -1e39, std::nan(""), INFINITY, 1e-46, 7, 8, 9};
    Matrix4 m;
    m.set(2, 0.5, 0, 3, 0, 1, -1, 0.1, 0.25, 0, 3, -2, 0, 0, 0, 1);
    for (const int itemSize : {3, 4}) {
        const auto attribute = BufferAttribute::fromDoubles(Scalar::F32, values, itemSize);
        const auto reference = BufferAttribute::fromDoubles(Scalar::F32, values, itemSize);
        const uint64_t items = values.size() / static_cast<uint64_t>(itemSize);
        Vector3 got;
        for (uint64_t i = 0; i < items; ++i) {
            attribute->getXYZ(i, got);
            const uint64_t at = i * static_cast<uint64_t>(itemSize);
            CHECK(sameNumber(got.x, reference->raw(at)) && sameNumber(got.y, reference->raw(at + 1)) && sameNumber(got.z, reference->raw(at + 2)));
        }
        attribute->getXYZ(items, got);
        CHECK(std::isnan(got.x) && std::isnan(got.y) && std::isnan(got.z));
        attribute->applyMatrix4(m);
        for (uint64_t i = 0; i < items; ++i) {
            const uint64_t at = i * static_cast<uint64_t>(itemSize);
            Vector3 v(reference->raw(at), reference->raw(at + 1), reference->raw(at + 2));
            v.applyMatrix4(m);
            reference->setRaw(at, v.x);
            reference->setRaw(at + 1, v.y);
            reference->setRaw(at + 2, v.z);
        }
        attribute->setXYZ(items, 1, 2, 3);  // past the end: ignored
        for (uint64_t e = 0; e < values.size(); ++e) {
            if (!sameNumber(attribute->raw(e), reference->raw(e)))
                std::fprintf(stderr, "itemSize %d element %llu: %.17g, element path %.17g\n", itemSize,
                             static_cast<unsigned long long>(e), attribute->raw(e), reference->raw(e));
            CHECK(sameNumber(attribute->raw(e), reference->raw(e)));
        }

        BufferGeometry geometry;
        geometry.setAttribute("position", attribute);
        geometry.setIndexFromArray({2, 0, static_cast<uint32_t>(items), 1});  // one index past the end
        const auto flat = geometry.toNonIndexed()->getAttribute("position");
        const uint32_t order[] = {2, 0, static_cast<uint32_t>(items), 1};
        for (uint64_t k = 0; k < 4; ++k)
            for (uint64_t j = 0; j < static_cast<uint64_t>(itemSize); ++j)
                CHECK(sameNumber(flat->raw(k * itemSize + j), attribute->raw(order[k] * static_cast<uint64_t>(itemSize) + j)));
    }
}

// A read leaves the source's write count, so the Wasm back end's copy of `attribute.array` stays
// current: bounds, clone and toNonIndexed read their source; only a write moves the count.
// Every other array type takes an item read and write in place too, with the element path's numbers: a
// quantized (Int16/Int8 normalized) mesh's applyMatrix4 paid a validated store write per element, 10x
// a Float32 mesh's, and one write a item is what the Float32 path costs.
void typedItemsMatchElements() {
    const std::vector<double> values = {0, -1, 1, 127, -128, 300, -40000, 65535, 0.5, 7, -8, 9};
    Matrix4 m;
    m.set(0.5, 0.25, 0, 3, 0, 0.75, -0.5, 0.1, 0.25, 0, 0.5, -2, 0, 0, 0, 1);
    for (const Scalar scalar : {Scalar::I8, Scalar::U8, Scalar::I16, Scalar::U16, Scalar::I32, Scalar::U32, Scalar::F64})
        for (const bool normalized : {false, true})
            for (const int itemSize : {3, 4}) {
                if (scalar == Scalar::F64 && normalized) continue;
                const auto attribute = BufferAttribute::fromDoubles(scalar, values, itemSize, normalized);
                const auto reference = BufferAttribute::fromDoubles(scalar, values, itemSize, normalized);
                const uint64_t items = values.size() / static_cast<uint64_t>(itemSize);
                Vector3 got;
                for (uint64_t i = 0; i < items; ++i) {
                    attribute->getXYZ(i, got);
                    CHECK(sameNumber(got.x, reference->getX(i)) && sameNumber(got.y, reference->getY(i)) && sameNumber(got.z, reference->getZ(i)));
                }
                attribute->getXYZ(items, got);
                CHECK(std::isnan(got.x) && std::isnan(got.y) && std::isnan(got.z));
                const uint64_t before = attribute->store->writes();
                attribute->applyMatrix4(m);
                CHECK(attribute->store->writes() - before == items);
                for (uint64_t i = 0; i < items; ++i) {
                    Vector3 v(reference->getX(i), reference->getY(i), reference->getZ(i));
                    v.applyMatrix4(m);
                    reference->setX(i, v.x);
                    reference->setY(i, v.y);
                    reference->setZ(i, v.z);
                }
                attribute->setXYZ(items, 1, 2, 3);  // past the end: ignored
                for (uint64_t e = 0; e < values.size(); ++e) {
                    if (!sameNumber(attribute->raw(e), reference->raw(e)))
                        std::fprintf(stderr, "scalar %d normalized %d itemSize %d element %llu: %.17g, element path %.17g\n",
                                     int(scalar), int(normalized), itemSize, static_cast<unsigned long long>(e),
                                     attribute->raw(e), reference->raw(e));
                    CHECK(sameNumber(attribute->raw(e), reference->raw(e)));
                }
            }
}

void readsLeaveWrites() {
    BufferGeometry geometry;
    const auto position = BufferAttribute::fromDoubles(Scalar::F32, {0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1}, 3);
    geometry.setAttribute("position", position);
    geometry.setIndex(BufferAttribute::fromIndices({0, 1, 2, 0, 2, 3}));
    const uint64_t start = position->store->writes();
    Vector3 point;
    position->getXYZ(1, point);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const auto copy = geometry.clone();
    const auto flat = geometry.toNonIndexed();
    CHECK(position->store->writes() == start);
    CHECK(point.x == 1 && flat->getAttribute("position")->count() == 6);
    CHECK(copy->getAttribute("position")->raw(10) == 0 && copy->getAttribute("position")->raw(11) == 1);
    position->setXYZ(0, 5, 5, 5);
    CHECK(position->store->writes() != start);
}

// Group views preserve draw clipping, index width, and unusual layouts, without marking reads dirty.
void groupViewSlices() {
    for (const Scalar scalar : {Scalar::U16, Scalar::U32, Scalar::F32})
        for (const int size : {1, 2})
            for (const bool normalized : {false, true}) {
                BufferGeometry g;
                auto index = BufferAttribute::fromDoubles(scalar, {0, 1, 65535, 3, 4, 5, 6, 7, 8, 9, 10, 11}, size, normalized);
                index->setCount(5);
                g.setIndex(index);
                g.addGroup(0, 4, 0);
                g.addGroup(4, INFINITY, 1);
                g.addGroup(9, 1, 2);
                g.setDrawRange(1, 4);
                const auto writes = index->store->writes();
                const auto& views = g.groupViews();
                CHECK(views.size() == 3 && views[0] && views[1] && !views[2]);
                CHECK(views[0]->index->count() == 3 && views[1]->index->count() == 1);
                for (uint64_t k = 0; k < 3; ++k)
                    CHECK(views[0]->index->raw(k) == static_cast<uint32_t>(index->getX(k + 1)));
                CHECK(views[1]->index->raw(0) == static_cast<uint32_t>(index->getX(4)));
                CHECK(index->store->writes() == writes);
                const bool wide = views[0]->index->raw(0) >= 65535 || views[0]->index->raw(1) >= 65535 || views[0]->index->raw(2) >= 65535;
                CHECK(views[0]->index->store->scalar() == (wide ? Scalar::U32 : Scalar::U16));
                const auto cached = views[0];
                CHECK(g.groupViews()[0] == cached);
                g.setDrawRange(2, 1);
                const auto& regenerated = g.groupViews();
                CHECK(regenerated[0] != cached && regenerated[0]->index->count() == 1);
                CHECK(regenerated[0]->index->raw(0) == static_cast<uint32_t>(index->getX(2)));
            }
    BufferGeometry unindexed;
    unindexed.setAttribute("position", BufferAttribute::fromFloats(std::vector<double>(15, 0), 3));
    unindexed.addGroup(2, INFINITY, 0);
    CHECK(unindexed.groupViews()[0]->index->toNumbers() == std::vector<double>({2, 3, 4}));
}

// three's BufferGeometryUtils.mergeGeometries, as node prints it for the same parts: each index
// offset by the vertices before it (Uint32 from 65535 up), each attribute concatenated, and
// mergeAttributes' first mismatch (array type, itemSize, normalized, gpuType) named with the attribute.
void mergeFrom() {
    groupViewSlices();
    const auto part = [](uint64_t vertices, std::vector<uint32_t> index, Scalar uv = Scalar::F32) {
        auto g = std::make_shared<BufferGeometry>();
        std::vector<double> xyz(vertices * 3);
        for (uint64_t i = 0; i < xyz.size(); ++i) xyz[i] = double(i) + 0.5;
        g->setAttribute("position", BufferAttribute::fromDoubles(Scalar::F32, xyz, 3));
        g->setAttribute("uv", BufferAttribute::fromDoubles(uv, std::vector<double>(vertices * 2, 1), 2));
        if (!index.empty()) g->setIndex(BufferAttribute::fromIndices(index));
        return g;
    };
    const auto a = part(3, {0, 1, 2}), b = part(4, {3, 2, 1});
    a->getAttribute("uv")->gpuType = b->getAttribute("uv")->gpuType = 1009;
    const uint64_t writes = a->getAttribute("position")->store->writes();
    BufferGeometry merged;
    CHECK(merged.mergeFrom({a.get(), b.get()}, true, {"position", "uv"}).empty());
    CHECK(a->getAttribute("position")->store->writes() == writes);
    CHECK(merged.index->store->scalar() == Scalar::U16 && merged.index->toNumbers() == std::vector<double>({0, 1, 2, 6, 5, 4}));
    const auto position = merged.getAttribute("position");
    CHECK(position->store->scalar() == Scalar::F32 && position->itemSize == 3 && position->count() == 7);
    CHECK(position->raw(8) == 8.5 && position->raw(9) == 0.5 && position->raw(20) == 11.5);
    CHECK(merged.getAttribute("uv")->gpuType == 1009 && merged.getAttribute("uv")->count() == 7);

    // Merging reads only the active index count, including unusual index layouts.
    auto shortened = part(4, {3, 2, 1, 0});
    shortened->index->setCount(2);
    const auto indexWrites = shortened->index->store->writes();
    BufferGeometry limited;
    CHECK(limited.mergeFrom({a.get(), shortened.get()}, true, {"position"}).empty());
    CHECK(limited.index->toNumbers() == std::vector<double>({0, 1, 2, 6, 5}));
    CHECK(shortened->index->store->writes() == indexWrites);
    auto interleaved = part(4, {});
    interleaved->setIndex(BufferAttribute::fromDoubles(Scalar::U16, {3, 9, 1, 9}, 2));
    BufferGeometry unusual;
    CHECK(unusual.mergeFrom({a.get(), interleaved.get()}, true, {"position"}).empty());
    CHECK(unusual.index->toNumbers() == std::vector<double>({0, 1, 2, 6, 4}));
    auto normalizedIndex = part(4, {});
    normalizedIndex->setIndex(BufferAttribute::fromDoubles(Scalar::U16, {0, 65535}, 1, true));
    BufferGeometry normalizedMerge;
    CHECK(normalizedMerge.mergeFrom({a.get(), normalizedIndex.get()}, true, {"position"}).empty());
    CHECK(normalizedMerge.index->toNumbers() == std::vector<double>({0, 1, 2, 3, 4}));


    BufferGeometry wide;
    CHECK(wide.mergeFrom({part(3, {0, 1, 2}).get(), part(70000, {0, 69999, 1}).get()}, true, {"position"}).empty());
    CHECK(wide.index->store->scalar() == Scalar::U32 && wide.index->raw(4) == 70002 && wide.attributes.size() == 1);

    BufferGeometry flat;
    CHECK(flat.mergeFrom({part(1, {}).get(), part(2, {}).get()}, false, {"position"}).empty());
    CHECK(flat.index == nullptr && flat.getAttribute("position")->count() == 3);

    const auto refusal = [&](const std::shared_ptr<BufferGeometry>& other) {
        BufferGeometry out;
        return out.mergeFrom({part(3, {}).get(), other.get()}, false, {"position", "uv"});
    };
    CHECK(refusal(part(3, {}, Scalar::U16)) == "array\nuv");
    auto odd = part(3, {});
    odd->getAttribute("uv")->itemSize = 1;
    CHECK(refusal(odd) == "itemSize\nuv");
    odd = part(3, {});
    odd->getAttribute("position")->normalized = true;
    CHECK(refusal(odd) == "normalized\nposition");
    odd = part(3, {});
    odd->getAttribute("uv")->gpuType = 1009;
    CHECK(refusal(odd) == "gpuType\nuv");
    // What the engine cannot see the caller merges itself: a missing attribute, an array that is not
    // whole items, a missing index.
    odd = part(3, {});
    odd->deleteAttribute("uv");
    CHECK(refusal(odd) == "?");
    odd = part(3, {});
    odd->setAttribute("uv", BufferAttribute::fromDoubles(Scalar::F32, {1, 1, 1}, 2));
    CHECK(refusal(odd) == "?");
    BufferGeometry noIndex;
    CHECK(noIndex.mergeFrom({part(3, {0, 1, 2}).get(), part(3, {}).get()}, true, {"position"}) == "?");
}

}  // namespace

TN_TEST_MAIN({"merge_from", mergeFrom}, {"reads_leave_writes", readsLeaveWrites}, {"float_items_match_elements", floatItemsMatchElements}, {"typed_items_match_elements", typedItemsMatchElements}, {"from_doubles_matches_set_raw", fromDoublesMatchesSetRaw}, {"js_numbers", jsNumbers}, {"typed_writes", typedWrites}, {"normalized", normalized},
             {"out_of_range", outOfRange}, {"floats_match_components", floatsMatchComponents}, {"nan_bounds", nanBounds},
             {"plain_bounds", plainBounds}, {"ordered_float_bounds", orderedFloatBounds})
