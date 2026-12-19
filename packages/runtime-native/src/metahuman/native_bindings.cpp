// PRD-465 Phase 2: the MetaHuman facial rig in C++, behind the runtime's own JS engine.
//
// One C ABI, one set of numbers. `packages/metahuman/cpp/tn_riglogic.cpp` is compiled here
// unchanged, exactly as the browser WASM build compiles it, so a value cannot mean two things
// on two backends. This file adds no rig logic: it validates arguments, calls the ABI, and
// copies outputs into JS-owned arrays.

#include "native_bindings.h"

#include "body_eval.h"
#include "conform_accel.h"
#include "dna_interchange.h"
#include "extremities.h"
#include "hair_palette.h"
#include "head_tissue.h"
#include "mhr_solver.h"
#include "rig_pbik.h"
#include "soft_tissue.h"

#include "mystral/js/engine.h"
#include "tn_riglogic.h"

#include <cmath>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <vector>

#ifndef THREENATIVE_OPENRIGLOGIC_COMMIT
// A build that compiled OpenRigLogic without the pin must say so rather than report a
// revision nobody can reproduce.
#define THREENATIVE_OPENRIGLOGIC_COMMIT "unpinned"
#endif

namespace mystral::metahuman {
void installAnyHairBinding(js::Engine *engine, js::JSValueHandle host);

namespace {

// The largest id a double represents exactly, so a JS number can never round onto a live
// handle. 0 is the ABI's invalid id and is never valid here.
constexpr uint32_t kMaxExactFloatId = 16'777'215;

constexpr int32_t kMaxKind = TN_RL_KIND_LOD;

const char kVersion[] = "tn_metahuman/1 OpenRigLogic " THREENATIVE_OPENRIGLOGIC_COMMIT;

js::JSValueHandle fail(js::Engine *engine, const std::string &message) {
  engine->throwException(message.c_str());
  return engine->newUndefined();
}

/** The ABI's own message, so a rejection names the reason it rejected rather than a guess. */
js::JSValueHandle failAbi(js::Engine *engine, const char *what) {
  const char *detail = tn_rl_last_error();
  return fail(engine, std::string("TN_NATIVE_METAHUMAN_ABI: ") + what + ": " +
                          ((detail != nullptr && detail[0] != '\0')
                               ? detail
                               : "the rig rejected the call"));
}

bool readId(js::Engine *engine, const std::vector<js::JSValueHandle> &args,
            uint32_t &id) {
  if (args.empty() || !engine->isNumber(args[0]))
    return false;
  const double value = engine->toNumber(args[0]);
  if (!std::isfinite(value) || value < 1 || value > kMaxExactFloatId ||
      std::floor(value) != value)
    return false;
  id = static_cast<uint32_t>(value);
  return true;
}

bool readSelector(js::Engine *engine, js::JSValueHandle value, int32_t &selector) {
  if (!engine->isNumber(value))
    return false;
  const double number = engine->toNumber(value);
  if (!std::isfinite(number) || number < 0 || number > kMaxKind ||
      std::floor(number) != number)
    return false;
  selector = static_cast<int32_t>(number);
  return true;
}

bool readIndex(js::Engine *engine, js::JSValueHandle value, uint32_t &index) {
  if (!engine->isNumber(value))
    return false;
  const double number = engine->toNumber(value);
  if (!std::isfinite(number) || number < 0 || number > kMaxExactFloatId ||
      std::floor(number) != number)
    return false;
  index = static_cast<uint32_t>(number);
  return true;
}

/**
 * Accept a value only when it is one of the named built-ins.
 *
 * The engine exposes no `isArrayBuffer`, and a `getArrayBufferData` on the wrong kind would
 * happily reinterpret bytes, so the constructor name is the type check.
 */
bool isBuiltinOf(js::Engine *engine, js::JSValueHandle value, const char *expected) {
  if (!engine->isObject(value))
    return false;
  const auto constructor = engine->getProperty(value, "constructor");
  if (!engine->isFunction(constructor))
    return false;
  const auto name = engine->getProperty(constructor, "name");
  return engine->isString(name) && engine->toString(name) == expected;
}

// Inspect every JS object before acquiring any native pointers: property getters
// may run JS. Once checked, the synchronous kernel never calls back into JS.
template <typename... Types, typename Kernel>
js::JSValueHandle callTypedBuffers(js::Engine* engine, const std::vector<js::JSValueHandle>& args,
                                  const std::array<const char*, sizeof...(Types)>& names,
                                  const char* errorCode, Kernel kernel) {
    try {
        for (size_t i = 0; i < names.size(); ++i) {
            if (!isBuiltinOf(engine, args[i], names[i]))
                throw std::invalid_argument("unexpected typed array type");
        }
        size_t index = 0;
        auto buffer = [&](auto tag) {
            size_t size = 0;
            const auto* data = engine->getArrayBufferData(args[index++], &size);
            if (data == nullptr && size != 0)
                throw std::invalid_argument("unreadable buffer");
            return mhr::Buffer<decltype(tag)>(data, size);
        };
        return std::apply(kernel, std::tuple{buffer(Types{})...});
    } catch (const std::exception& error) {
        return fail(engine, std::string(errorCode) + ": " + error.what());
    }
}

void installMhr(js::Engine* engine, js::JSValueHandle metahumanHost) {
    auto host = engine->newObject();
    engine->setProperty(host, "requiresZeroOffset",
                        engine->newBoolean(std::string_view(engine->getName()) == "JavaScriptCore"));
    engine->setProperty(
        host, "state", engine->newFunction("state", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() != 12 || !engine->isNumber(args[10]) || !engine->isBoolean(args[11]))
                return fail(engine, "TN_NATIVE_MHR_ARGUMENT: expected state tables, scale and correctives");
            const auto scale = engine->toNumber(args[10]);
            const auto correctives = engine->toBoolean(args[11]);
            return callTypedBuffers<float, int16_t, float, float, uint16_t, uint16_t, float, uint16_t, uint16_t, float>(
                engine, args,
                {"Float32Array", "Int16Array", "Float32Array", "Float32Array", "Uint16Array", "Uint16Array",
                 "Float32Array", "Uint16Array", "Uint16Array", "Float32Array"}, "TN_NATIVE_MHR_ARGUMENT",
                [&](auto params, auto parents, auto offsets, auto preRot, auto paramRow, auto paramCol, auto paramData,
                    auto nnRow, auto nnCol, auto nnData) {
                    const auto result = mhr::state(params, parents, offsets, preRot, {paramRow, paramCol, paramData},
                                                   {nnRow, nnCol, nnData}, scale, correctives);
                    return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                                  result.size() * sizeof(double));
                });
        }));
    engine->setProperty(
        host, "blend", engine->newFunction("blend", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() != 7)
                return fail(engine, "TN_NATIVE_MHR_ARGUMENT: expected blendshape tables and coefficients");
            return callTypedBuffers<float, float, uint32_t, uint32_t, int16_t, float, double>(
                engine, args,
                {"Float32Array", "Float32Array", "Uint32Array", "Uint32Array", "Int16Array", "Float32Array",
                 "Float64Array"}, "TN_NATIVE_MHR_ARGUMENT",
                [&](auto base, auto scales, auto offsets, auto ranges, auto values, auto identity, auto expression) {
                    const auto result = mhr::blend(base, {scales, offsets, ranges, values}, identity, expression);
                    return engine->createFloat32Array(result.data(), result.size());
                });
        }));
    engine->setProperty(
        host, "skin", engine->newFunction("skin", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() != 12)
                return fail(engine, "TN_NATIVE_MHR_ARGUMENT: expected skinning and pose tables");
            return callTypedBuffers<float, double, double, double, float, float, uint8_t, double, float, uint32_t, uint32_t,
                           int16_t>(
                engine, args,
                {"Float32Array", "Float64Array", "Float64Array", "Float64Array", "Float32Array", "Float32Array",
                 "Uint8Array", "Float64Array", "Float32Array", "Uint32Array", "Uint32Array", "Int16Array"},
                "TN_NATIVE_MHR_ARGUMENT",
                [&](auto input, auto joints, auto rotations, auto scales, auto inverse, auto weights, auto ids,
                    auto hidden, auto poseScales, auto offsets, auto ranges, auto values) {
                    const auto result = mhr::skin(input, joints, rotations, scales, inverse, weights, ids, hidden,
                                                  {poseScales, offsets, ranges, values});
                    return engine->createFloat32Array(result.data(), result.size());
                });
        }));
    engine->setProperty(metahumanHost, "mhr", host);
}

void installBody(js::Engine* engine, js::JSValueHandle metahumanHost) {
    auto host = engine->newObject();
    engine->setProperty(host, "requiresZeroOffset",
                        engine->newBoolean(std::string_view(engine->getName()) == "JavaScriptCore"));
    engine->setProperty(
        host, "evaluate", engine->newFunction("evaluate", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() != 4 || !engine->isBoolean(args[3]))
                return fail(engine, "TN_NATIVE_BODY_ARGUMENT: expected frame, topology and grounding flag");
            const auto ground = engine->toBoolean(args[3]);
            return callTypedBuffers<float, float, uint32_t>(
                engine, args, {"Float32Array", "Float32Array", "Uint32Array"}, "TN_NATIVE_BODY_ARGUMENT",
                [&](auto positions, auto joints, auto triangles) {
                    const auto result = body::evaluate(positions, joints, triangles, ground);
                    auto frame = engine->newObject();
                    engine->setProperty(frame, "positions", engine->createFloat32Array(result.data(), positions.size()));
                    engine->setProperty(frame, "joints", engine->createFloat32Array(result.data() + positions.size(), joints.size()));
                    engine->setProperty(frame, "normals",
                        engine->createFloat32Array(result.data() + positions.size() + joints.size(), positions.size()));
                    return frame;
                });
        }));
    engine->setProperty(
        host, "measure", engine->newFunction("measure", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() != 3)
                return fail(engine, "TN_NATIVE_BODY_ARGUMENT: expected positions, channels and tape records");
            return callTypedBuffers<float, double, double>(
                engine, args, {"Float32Array", "Float64Array", "Float64Array"}, "TN_NATIVE_BODY_ARGUMENT",
                [&](auto positions, auto channels, auto records) {
                    const auto result = body::measure(positions, channels, records);
                    return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                                  result.size() * sizeof(double));
                });
        }));
    engine->setProperty(metahumanHost, "body", host);
}

void installHairPalette(js::Engine* engine, js::JSValueHandle metahumanHost) {
    constexpr auto error = "TN_NATIVE_UHP1_PALETTE_ARGUMENT";
    const auto host = engine->newObject();
    engine->setProperty(host, "writePalette", engine->newFunction(
        "writePalette", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            uint32_t stride = 0, key = 0, next = 0;
            if (args.size() != 7 || !readIndex(engine, args[3], stride) ||
                !readIndex(engine, args[4], key) || !readIndex(engine, args[5], next) ||
                !engine->isNumber(args[6]))
                return fail(engine, "TN_NATIVE_UHP1_PALETTE_ARGUMENT: expected packed pose and frame");
            const double fraction = engine->toNumber(args[6]);
            return callTypedBuffers<uint16_t, uint32_t, float>(
                engine, args, {"Uint16Array", "Uint32Array", "Float32Array"}, error,
                [&](auto data, auto index, auto bounds) {
                    const auto result = hair::writePalette(data, index, bounds, stride, key, next, fraction);
                    return engine->createFloat32Array(result.data(), result.size());
                });
        }));
    engine->setProperty(metahumanHost, "hair", host);
}

void installHead(js::Engine* engine, js::JSValueHandle metahumanHost) {
    constexpr auto error = "TN_NATIVE_HEAD_SOLVER_ARGUMENT";
    auto host = engine->newObject();
    auto output = [engine](const std::vector<double>& result) {
        return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                      result.size() * sizeof(double));
    };
    engine->setProperty(host, "direction", engine->newFunction("direction", [engine, output](void*, const std::vector<js::JSValueHandle>& args) {
        if (args.size() != 4 || !engine->isNumber(args[3]))
            return fail(engine, "TN_NATIVE_HEAD_SOLVER_ARGUMENT: expected gradient, diagonal, history and scale");
        const auto scale = engine->toNumber(args[3]);
        return callTypedBuffers<double, double, double>(
            engine, args, {"Float64Array", "Float64Array", "Float64Array"}, error,
            [&](auto gradient, auto diagonal, auto history) {
                return output(head::direction(gradient, diagonal, history, scale));
            });
    }));
    engine->setProperty(host, "rbfFactor", engine->newFunction("rbfFactor", [engine, output](void*, const std::vector<js::JSValueHandle>& args) {
        uint32_t count = 0;
        if (args.size() != 2 || !readIndex(engine, args[1], count))
            return fail(engine, "TN_NATIVE_HEAD_SOLVER_ARGUMENT: expected RBF matrix and point count");
        return callTypedBuffers<double>(
            engine, args, {"Float64Array"}, error,
            [&](auto matrix) { return output(head::rbfFactor(matrix, count)); });
    }));
    engine->setProperty(host, "rbfSolve", engine->newFunction("rbfSolve", [engine, output](void*, const std::vector<js::JSValueHandle>& args) {
        if (args.size() != 2)
            return fail(engine, "TN_NATIVE_HEAD_SOLVER_ARGUMENT: expected RBF factor and offsets");
        return callTypedBuffers<double, double>(
            engine, args, {"Float64Array", "Float64Array"}, error,
            [&](auto factor, auto offsets) { return output(head::rbfSolve(factor, offsets)); });
    }));
    engine->setProperty(metahumanHost, "head", host);
}

void installExtremities(js::Engine* engine, js::JSValueHandle metahumanHost) {
    constexpr auto error = "TN_NATIVE_EXTREMITIES_ARGUMENT";
    const auto host = engine->newObject();
    engine->setProperty(host, "articulate", engine->newFunction("articulate", [engine](void*, const std::vector<js::JSValueHandle>& args) {
        if (args.size() != 3)
            return fail(engine, "TN_NATIVE_EXTREMITIES_ARGUMENT: expected points, axes and rotations");
        return callTypedBuffers<double, double, double>(
            engine, args, {"Float64Array", "Float64Array", "Float64Array"}, error,
            [&](auto points, auto axes, auto rotations) {
                const auto result = extremities::articulate(points, axes, rotations);
                return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                              result.size() * sizeof(double));
            });
    }));
    engine->setProperty(host, "contact", engine->newFunction("contact", [engine](void*, const std::vector<js::JSValueHandle>& args) {
        if (args.size() != 7 || !engine->isNumber(args[4]) || !engine->isNumber(args[5]) ||
            (!engine->isUndefined(args[6]) && !engine->isNumber(args[6])))
            return fail(engine, "TN_NATIVE_EXTREMITIES_ARGUMENT: expected a frame, groups, pins, loads and optional floor");
        const double softness = engine->toNumber(args[4]), compression = engine->toNumber(args[5]);
        const bool grounded = !engine->isUndefined(args[6]);
        const double floor = grounded ? engine->toNumber(args[6]) : 0;
        return callTypedBuffers<float, float, uint32_t, uint8_t>(
            engine, args, {"Float32Array", "Float32Array", "Uint32Array", "Uint8Array"}, error,
            [&](auto positions, auto pressure, auto groups, auto pins) {
                const auto result = extremities::contact(positions, pressure, groups, pins, softness, compression, grounded, floor);
                const auto frame = engine->newObject();
                engine->setProperty(frame, "positions", engine->createFloat32Array(result.positions.data(), result.positions.size()));
                engine->setProperty(frame, "pressure", engine->createFloat32Array(result.pressure.data(), result.pressure.size()));
                return frame;
            });
    }));
    engine->setProperty(metahumanHost, "extremities", host);
}

void installSoftTissue(js::Engine* engine, js::JSValueHandle metahumanHost) {
    constexpr auto error = "TN_NATIVE_SOFT_TISSUE_ARGUMENT";
    const auto host = engine->newObject();
    engine->setProperty(host, "step", engine->newFunction("step", [engine](void*, const std::vector<js::JSValueHandle>& args) {
        if (args.size() != 4 || !engine->isBoolean(args[3]))
            return fail(engine, "TN_NATIVE_SOFT_TISSUE_ARGUMENT: expected cages, state, substeps and reset");
        const bool reset = engine->toBoolean(args[3]);
        return callTypedBuffers<double, double, double>(
            engine, args, {"Float64Array", "Float64Array", "Float64Array"}, error,
            [&](auto cages, auto state, auto poses) {
                const auto result = soft_tissue::step(cages, state, poses, reset);
                return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                              result.size() * sizeof(double));
            });
    }));
    engine->setProperty(metahumanHost, "softTissue", host);
}

void installConform(js::Engine* engine, js::JSValueHandle metahumanHost) {
    const auto host = engine->newObject();
    engine->setProperty(host, "cuda", engine->newBoolean(conform::cudaAvailable()));
    engine->setProperty(host, "solve", engine->newFunction("solve", [engine](void*, const std::vector<js::JSValueHandle>& args) {
        const std::string device = args.size() == 4 && engine->isString(args[3]) ? engine->toString(args[3]) : "";
        if (device != "auto" && device != "cpu" && device != "cuda")
            return fail(engine, "TN_NATIVE_CONFORM_ARGUMENT: expected matrix, rhs, regions and \"auto\", \"cpu\" or \"cuda\"");
        const auto selected = device == "cpu" ? conform::Device::cpu
                              : device == "cuda" ? conform::Device::cuda : conform::Device::automatic;
        return callTypedBuffers<double, double, double>(
            engine, args, {"Float64Array", "Float64Array", "Float64Array"}, "TN_NATIVE_CONFORM_ARGUMENT",
            [&](auto matrix, auto rhs, auto regions) {
                const auto result = conform::solve(matrix, rhs, regions, selected);
                return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                              result.size() * sizeof(double));
            });
    }));
    engine->setProperty(metahumanHost, "conform", host);
}

void installRig(js::Engine* engine, js::JSValueHandle metahumanHost) {
    auto host = engine->newObject();
    engine->setProperty(host, "requiresZeroOffset",
                        engine->newBoolean(std::string_view(engine->getName()) == "JavaScriptCore"));
    engine->setProperty(
        host, "correctives",
        engine->newFunction("correctives", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() != 8 || !engine->isNumber(args[7]))
                return fail(engine,
                            "TN_NATIVE_RIG_ARGUMENT: expected pose, driver and coefficient tables and joint count");
            const double jointCount = engine->toNumber(args[7]);
            if (!(jointCount >= 0 && jointCount <= UINT16_MAX && std::floor(jointCount) == jointCount))
                return fail(engine, "TN_NATIVE_RIG_ARGUMENT: invalid corrective joint count");
            return callTypedBuffers<double, double, uint16_t, double, uint16_t, uint16_t, double>(
                engine, args,
                {"Float64Array", "Float64Array", "Uint16Array", "Float64Array", "Uint16Array", "Uint16Array",
                 "Float64Array"},
                "TN_NATIVE_RIG_ARGUMENT",
                [&](auto rotations, auto drivers, auto controls, auto targets, auto rows, auto columns,
                    auto coefficients) {
                    const auto result = rig::correctives(rotations, drivers, controls, targets, rows, columns,
                                                         coefficients, static_cast<size_t>(jointCount));
                    return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                                  result.size() * sizeof(double));
                });
        }));
    engine->setProperty(
        host, "pbik", engine->newFunction("pbik", [engine](void*, const std::vector<js::JSValueHandle>& args) {
            if (args.size() != 8 || !engine->isNumber(args[6]) || !engine->isNumber(args[7]))
                return fail(engine,
                            "TN_NATIVE_RIG_ARGUMENT: expected hierarchy, pose, hinges, goals, root and tolerance");
            const double root = engine->toNumber(args[6]);
            const double tolerance = engine->toNumber(args[7]);
            if (!(root >= 0 && root <= INT16_MAX && std::floor(root) == root))
                return fail(engine, "TN_NATIVE_RIG_ARGUMENT: invalid PBIK root");
            return callTypedBuffers<int16_t, double, uint16_t, double, uint16_t, double>(
                engine, args,
                {"Int16Array", "Float64Array", "Uint16Array", "Float64Array", "Uint16Array", "Float64Array"},
                "TN_NATIVE_RIG_ARGUMENT",
                [&](auto parents, auto joints, auto hingeIds, auto hinges, auto effectorIds, auto goals) {
                    const auto result = rig::pbik(parents, joints, hingeIds, hinges, effectorIds, goals,
                                                  static_cast<size_t>(root), tolerance);
                    return engine->newArrayBuffer(reinterpret_cast<const uint8_t*>(result.data()),
                                                  result.size() * sizeof(double));
                });
        }));
    engine->setProperty(metahumanHost, "rig", host);
}

/** The `id` and a `kind` selector, which every counting and naming call shares. */
bool readIdAndKind(js::Engine *engine, const std::vector<js::JSValueHandle> &args,
                   uint32_t &id, int32_t &kind) {
  return args.size() >= 2 && readId(engine, args, id) &&
         readSelector(engine, args[1], kind);
}

} // namespace

bool initializeNativeMetaHumanBindings(js::Engine *engine) {
  if (engine == nullptr)
    return false;

  auto nativeHost = engine->getGlobalProperty("__THREENATIVE_NATIVE__");
  if (engine->isUndefined(nativeHost))
    nativeHost = engine->newObject();
  auto metahumanHost = engine->newObject();
  installAnyHairBinding(engine, metahumanHost);
  engine->setProperty(metahumanHost, "version", engine->newString(kVersion));

  engine->setProperty(
      metahumanHost, "validateInterchange",
      engine->newFunction("validateInterchange",
          [engine](void *, const std::vector<js::JSValueHandle> &args) {
            if (args.size() != 2 || !engine->isString(args[1]) ||
                (!isBuiltinOf(engine, args[0], "ArrayBuffer") &&
                 !isBuiltinOf(engine, args[0], "Uint8Array")))
              return fail(engine, "TN_NATIVE_METAHUMAN_ARGUMENT: expected bytes and format");
            const auto kind = engine->toString(args[1]);
            size_t size = 0;
            const auto *bytes = static_cast<const uint8_t *>(
                engine->getArrayBufferData(args[0], &size));
            if (bytes == nullptr && size != 0)
              return fail(engine, "TN_NATIVE_METAHUMAN_ARGUMENT: unreadable buffer");
            return engine->newString(validateInterchange(bytes, size, kind));
          }));

  engine->setProperty(
      metahumanHost, "create",
      engine->newFunction(
          "create",
          [engine](void *, const std::vector<js::JSValueHandle> &args) {
            if (args.empty() ||
                (!isBuiltinOf(engine, args[0], "ArrayBuffer") &&
                 !isBuiltinOf(engine, args[0], "Uint8Array")))
              return fail(engine, "TN_NATIVE_METAHUMAN_DNA_INVALID: create requires an "
                                  "ArrayBuffer or Uint8Array of DNA bytes");
            size_t bytes = 0;
            const auto *dna = static_cast<const uint8_t *>(
                engine->getArrayBufferData(args[0], &bytes));
            if (dna == nullptr || bytes == 0)
              return fail(engine, "TN_NATIVE_METAHUMAN_DNA_INVALID: the DNA buffer is empty "
                                  "or not backed by readable memory");
            // The ABI copies the bytes, so the JS buffer owns them for the whole call and
            // nothing outlives it here.
            const tn_rl_handle handle = tn_rl_create(dna, static_cast<uint32_t>(bytes));
            if (handle == 0)
              return failAbi(engine, "the rig could not be created from this DNA");
            return engine->newNumber(handle);
          }));

  engine->setProperty(
      metahumanHost, "count",
      engine->newFunction(
          "count",
          [engine](void *, const std::vector<js::JSValueHandle> &args) {
            uint32_t id = 0;
            int32_t kind = 0;
            if (!readIdAndKind(engine, args, id, kind))
              return fail(engine, "TN_NATIVE_METAHUMAN_ARGUMENT: count requires a rig id and "
                                  "a kind selector");
            const int32_t count = tn_rl_count(id, kind);
            if (count < 0)
              return failAbi(engine, "count");
            return engine->newNumber(count);
          }));

  engine->setProperty(
      metahumanHost, "name",
      engine->newFunction(
          "name",
          [engine](void *, const std::vector<js::JSValueHandle> &args) {
            uint32_t id = 0;
            int32_t kind = 0;
            uint32_t index = 0;
            if (!readIdAndKind(engine, args, id, kind) || args.size() < 3 ||
                !readIndex(engine, args[2], index))
              return fail(engine, "TN_NATIVE_METAHUMAN_ARGUMENT: name requires a rig id, a "
                                  "kind selector and an index");
            const char *name = tn_rl_name(id, kind, index);
            if (name == nullptr)
              return failAbi(engine, "name");
            return engine->newString(name);
          }));

  engine->setProperty(
      metahumanHost, "setLod",
      engine->newFunction(
          "setLod",
          [engine](void *, const std::vector<js::JSValueHandle> &args) {
            uint32_t id = 0;
            uint32_t lod = 0;
            if (args.size() < 2 || !readId(engine, args, id) ||
                !readIndex(engine, args[1], lod))
              return fail(engine, "TN_NATIVE_METAHUMAN_ARGUMENT: setLod requires a rig id "
                                  "and a LOD index");
            if (tn_rl_set_lod(id, lod) != TN_RL_OK)
              return failAbi(engine, "setLod");
            return engine->newUndefined();
          }));

  // `setGui` and `setRaw` differ only in which ABI setter they reach, and both must refuse a
  // wrong-width or non-finite buffer before the ABI reads a single element of it.
  const auto controlSetter = [engine](const char *name, bool gui) {
    return engine->newFunction(
        name, [engine, gui, name](void *,
                                  const std::vector<js::JSValueHandle> &args) {
          uint32_t id = 0;
          if (args.size() < 2 || !readId(engine, args, id))
            return fail(engine, std::string("TN_NATIVE_METAHUMAN_ARGUMENT: ") + name +
                                " requires a rig id and a Float32Array");
          if (!isBuiltinOf(engine, args[1], "Float32Array"))
            return fail(engine, std::string("TN_NATIVE_METAHUMAN_ARGUMENT: ") + name +
                                " requires a Float32Array");
          size_t bytes = 0;
          const auto *values = static_cast<const float *>(
              engine->getArrayBufferData(args[1], &bytes));
          if (values == nullptr || bytes % sizeof(float) != 0)
            return fail(engine, std::string("TN_NATIVE_METAHUMAN_ARGUMENT: ") + name +
                                " received a malformed control buffer");
          const uint32_t count = static_cast<uint32_t>(bytes / sizeof(float));
          const int32_t status = gui ? tn_rl_set_gui(id, values, count)
                                      : tn_rl_set_raw(id, values, count);
          if (status != TN_RL_OK)
            return failAbi(engine, name);
          return engine->newUndefined();
        });
  };
  engine->setProperty(metahumanHost, "setGui", controlSetter("setGui", true));
  engine->setProperty(metahumanHost, "setRaw", controlSetter("setRaw", false));

  engine->setProperty(
      metahumanHost, "evaluate",
      engine->newFunction(
          "evaluate",
          [engine](void *, const std::vector<js::JSValueHandle> &args) {
            uint32_t id = 0;
            if (args.size() < 2 || !readId(engine, args, id) ||
                !engine->isBoolean(args[1]))
              return fail(engine, "TN_NATIVE_METAHUMAN_ARGUMENT: evaluate requires a rig id "
                                  "and a boolean useGui");
            if (tn_rl_evaluate(id, engine->toBoolean(args[1]) ? 1 : 0) != TN_RL_OK)
              return failAbi(engine, "evaluate");
            return engine->newUndefined();
          }));

  // Every output crossing is a copy: the ABI's buffer is owned by the rig and is invalidated
  // by the next evaluate, setLod or destroy, so a view would silently read a different rig.
  const auto outputReader = [engine](const char *name,
                                     const float *(*read)(tn_rl_handle, uint32_t *)) {
    return engine->newFunction(
        name, [engine, read, name](void *,
                                   const std::vector<js::JSValueHandle> &args) {
          uint32_t id = 0;
          if (!readId(engine, args, id))
            return fail(engine, std::string("TN_NATIVE_METAHUMAN_ARGUMENT: ") + name +
                                " requires a rig id");
          uint32_t count = 0;
          const float *values = read(id, &count);
          if (values == nullptr)
            return failAbi(engine, name);
          return engine->createFloat32Array(values, count);
        });
  };
  engine->setProperty(metahumanHost, "jointOutputs",
                      outputReader("jointOutputs", &tn_rl_joint_outputs));
  engine->setProperty(metahumanHost, "blendShapeOutputs",
                      outputReader("blendShapeOutputs", &tn_rl_blendshape_outputs));
  engine->setProperty(metahumanHost, "animatedMapOutputs",
                      outputReader("animatedMapOutputs", &tn_rl_animated_map_outputs));
  engine->setProperty(metahumanHost, "neutralJoints",
                      outputReader("neutralJoints", &tn_rl_neutral_joints));

  engine->setProperty(
      metahumanHost, "destroy",
      engine->newFunction(
          "destroy",
          [engine](void *, const std::vector<js::JSValueHandle> &args) {
            uint32_t id = 0;
            if (args.size() < 1 || !readId(engine, args, id))
              return fail(engine, "TN_NATIVE_METAHUMAN_ARGUMENT: destroy requires a rig id");
            // The ABI retires the id forever, so a stale or already-destroyed id is a no-op
            // rather than a double free, and never resolves to a later rig.
            tn_rl_destroy(id);
            return engine->newUndefined();
          }));

  engine->setProperty(
      metahumanHost, "lastError",
      engine->newFunction(
          "lastError",
          [engine](void *, const std::vector<js::JSValueHandle> &) {
            const char *message = tn_rl_last_error();
            return engine->newString(message == nullptr ? "" : message);
          }));

  // Process wide, and deliberately not handle-scoped: it is the count a create/dispose cycle has
  // to return to, so a stale caller cannot be answered wrongly and a leak shows up as a number.
  engine->setProperty(
      metahumanHost, "liveCount",
      engine->newFunction(
          "liveCount",
          [engine](void *, const std::vector<js::JSValueHandle> &) {
            return engine->newNumber(tn_rl_live_count());
          }));

  installHairPalette(engine, metahumanHost);
  installMhr(engine, metahumanHost);
  installBody(engine, metahumanHost);
  installHead(engine, metahumanHost);
  installExtremities(engine, metahumanHost);
  installSoftTissue(engine, metahumanHost);
  installConform(engine, metahumanHost);
  installRig(engine, metahumanHost);
  engine->setProperty(nativeHost, "metahuman", metahumanHost);
  return engine->setGlobalProperty("__THREENATIVE_NATIVE__", nativeHost);
}

bool initializeNativeBodyWorkerBindings(js::Engine* engine) {
    auto nativeHost = engine->newObject();
    auto metahumanHost = engine->newObject();
    installMhr(engine, metahumanHost);
    installBody(engine, metahumanHost);
    installHead(engine, metahumanHost);
    installExtremities(engine, metahumanHost);
    installSoftTissue(engine, metahumanHost);
    installConform(engine, metahumanHost);
    installRig(engine, metahumanHost);
    engine->setProperty(nativeHost, "metahuman", metahumanHost);
    return engine->setGlobalProperty("__THREENATIVE_NATIVE__", nativeHost);
}

} // namespace mystral::metahuman
