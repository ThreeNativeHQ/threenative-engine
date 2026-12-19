// PRD-465 Phase 2: the Linux native backend must agree with the standalone upstream evaluator.
//
// The browser WASM lane (packages/metahuman/__tests__/wasm-reference.spec.ts) already proves
// the shared ABI against the same committed reference vectors. This test drives the other
// backend: the installed JS host, the `js::Engine` binding, the C ABI, and OpenRigLogic, in one
// process, and compares every committed vector. A rig evaluated on the wrong axis, a swapped
// control order or a missing behaviour module fails here rather than on a player's face.
//
// The comparison runs in JavaScript because the host's JSON parser is already here and the
// fixtures are JSON; writing a parser in C++ would test the parser instead of the rig.

#include "mystral/js/engine.h"
#include "mystral/workers/worker_thread.h"
#include "metahuman/native_bindings.h"
#include "runtime_scripts.h"

#include <chrono>
#include <fstream>
#include <iostream>
#include <memory>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace {

#ifndef THREENATIVE_METAHUMAN_DNA
#error "THREENATIVE_METAHUMAN_DNA must name the committed synthetic DNA fixture"
#endif
#ifndef THREENATIVE_METAHUMAN_VECTORS
#error "THREENATIVE_METAHUMAN_VECTORS must name the committed vector file"
#endif
#ifndef THREENATIVE_METAHUMAN_REFERENCE
#error "THREENATIVE_METAHUMAN_REFERENCE must name the committed reference file"
#endif

/** Absolute error the PRD allows: 1e-5 + 1e-4 * |reference|. */
const char *kScript = R"JS((() => {
  const failures = [];
  let worstError = 0;
  let worstWhere = "nothing compared";
  const textOf = (error) =>
    error === null || error === undefined
      ? String(error)
      : typeof error.message === "string"
        ? error.message
        : String(error);
  const record = (name, message) => failures.push(name + ": " + message);
  const check = (name, fn) => {
    try {
      const message = fn();
      if (message !== undefined) record(name, message);
    } catch (error) {
      record(name, "threw " + textOf(error));
    }
  };
  const throws = (name, pattern, fn) => {
    try {
      fn();
    } catch (error) {
      const text = textOf(error);
      if (!new RegExp(pattern).test(text))
        record(name, "threw '" + text + "', expected " + pattern);
      return;
    }
    record(name, "did not throw " + pattern);
  };
  const allowedError = (reference) => 1e-5 + 1e-4 * Math.abs(reference);
  const compare = (actual, expected, where) => {
    if (!(actual instanceof Float32Array))
      return where + ": the binding returned " + typeof actual + ", not a Float32Array";
    if (actual.length !== expected.length)
      return where + ": got " + actual.length + " floats, the reference has " + expected.length;
    for (let index = 0; index < expected.length; index += 1) {
      const wanted = expected[index];
      const error = Math.abs(actual[index] - wanted);
      if (error > worstError) {
        worstError = error;
        worstWhere = where + "[" + index + "]";
      }
      if (!(error <= allowedError(wanted)))
        return (
          where + "[" + index + "]: got " + actual[index] + ", reference " + wanted +
          ", error " + error + " over the allowed " + allowedError(wanted)
        );
    }
    return undefined;
  };

  const host = globalThis.__THREENATIVE_NATIVE__;
  if (host === undefined || host.metahuman === undefined) {
    __tnReport("the metahuman host was not installed");
    return undefined;
  }
  const metahuman = host.metahuman;
  if (typeof metahuman.version !== "string" || !/OpenRigLogic [0-9a-f]{40}$/u.test(metahuman.version)) {
    __tnReport("version '" + metahuman.version + "' does not name the OpenRigLogic revision");
    return undefined;
  }

  // The ABI selector and the reference file's spelling of the same kind are named once here;
  // they differ only in the blend-shape key, and a mismatch between the two is a silent
  // "undefined selector" rejection rather than a wrong answer.
  const KINDS = {
    gui: ["gui", 0],
    raw: ["raw", 1],
    joint: ["joint", 2],
    blendShape: ["blendshape", 3],
    animatedMap: ["animatedMap", 4],
    lod: ["lod", 5],
  };
  const kindNames = Object.keys(KINDS);
  const vectors = JSON.parse(__tnVectors);
  const reference = JSON.parse(__tnReference);
  if (!Array.isArray(vectors.cases) || vectors.cases.length === 0) {
    __tnReport("the vector file has no cases; a missing observation must fail");
    return undefined;
  }

  const rig = metahuman.create(__tnDna);
  if (typeof rig !== "number" || rig < 1) {
    __tnReport("create did not return a usable rig id");
    return undefined;
  }

  check("the rig reports the reference counts and names", () => {
    for (const kind of kindNames) {
      const actual = metahuman.count(rig, KINDS[kind][1]);
      const expected = reference.counts[KINDS[kind][0]];
      if (actual !== expected)
        return kind + " count " + actual + ", reference " + expected;
    }
    for (const kind of ["gui", "raw", "joint", "blendShape", "animatedMap"]) {
      const names = reference.names[KINDS[kind][0]];
      for (let index = 0; index < names.length; index += 1) {
        const actual = metahuman.name(rig, KINDS[kind][1], index);
        if (actual !== names[index])
          return kind + " name " + index + " is '" + actual + "', reference '" + names[index] + "'";
      }
    }
    return compare(
      metahuman.neutralJoints(rig),
      reference.neutralJoints,
      "neutralJoints",
    );
  });

  // Every committed vector, in file order, matched to its reference case by name: a case the
  // reference does not carry is a failure, not a skip.
  const byName = new Map(reference.cases.map((item) => [item.name, item]));
  if (byName.size !== vectors.cases.length) {
    __tnReport("the reference carries " + byName.size + " cases for " + vectors.cases.length + " vectors");
    return undefined;
  }
  for (const vector of vectors.cases) {
    const expected = byName.get(vector.name);
    if (expected === undefined) {
      record(vector.name, "the reference has no case with this name");
      continue;
    }
    check(vector.name, () => {
      metahuman.setLod(rig, vector.lod);
      if (vector.mode === "gui") {
        metahuman.setGui(rig, Float32Array.from(vector.values));
        metahuman.evaluate(rig, true);
      } else {
        metahuman.setRaw(rig, Float32Array.from(vector.values));
        metahuman.evaluate(rig, false);
      }
      return (
        compare(metahuman.jointOutputs(rig), expected.joints, vector.name + ".joints") ??
        compare(
          metahuman.blendShapeOutputs(rig),
          expected.blendshapes,
          vector.name + ".blendshapes",
        ) ??
        compare(
          metahuman.animatedMapOutputs(rig),
          expected.animatedMaps,
          vector.name + ".animatedMaps",
        )
      );
    });
  }

  // A GUI case and a raw case with the same values must not agree: that is what proves the
  // rig ran its own GUI-to-raw mapping instead of the adapter re-deriving it.
  check("gui and raw evaluation are different paths", () => {
    const guiCase = vectors.cases.find((item) => item.name === "mixed_gui_lod0");
    const rawCase = vectors.cases.find((item) => item.name === "mixed_raw_lod0");
    if (guiCase === undefined || rawCase === undefined) {
      record("gui and raw evaluation are different paths", "the vector file lost its mixed cases");
      return undefined;
    }
    metahuman.setLod(rig, 0);
    metahuman.setGui(rig, Float32Array.from(guiCase.values));
    metahuman.evaluate(rig, true);
    const viaGui = Array.from(metahuman.jointOutputs(rig));
    metahuman.setRaw(rig, Float32Array.from(rawCase.values));
    metahuman.evaluate(rig, false);
    const viaRaw = Array.from(metahuman.jointOutputs(rig));
    if (viaGui.length !== viaRaw.length)
      return "the two paths disagree on output width";
    if (viaGui.every((value, index) => value === viaRaw[index]))
      return "the GUI and raw paths produced identical output for the same control values";
    return undefined;
  });

  check("a returned output is a copy, never a view over the rig", () => {
    const first = metahuman.jointOutputs(rig);
    const second = metahuman.jointOutputs(rig);
    if (first === second) return "two reads returned the same array object";
    const before = first[0];
    first[0] = before + 12345;
    if (metahuman.jointOutputs(rig)[0] !== before)
      return "mutating a returned copy reached back into the rig";
    return undefined;
  });

  const guiCount = metahuman.count(rig, KINDS.gui[1]);
  throws("a wrong-length control buffer is refused", "TN_NATIVE_METAHUMAN", () =>
    metahuman.setGui(rig, new Float32Array(guiCount + 1)),
  );
  throws("a short control buffer is refused", "TN_NATIVE_METAHUMAN", () =>
    metahuman.setGui(rig, new Float32Array(guiCount - 1)),
  );
  throws("a non-finite control value is refused", "TN_NATIVE_METAHUMAN", () => {
    const values = new Float32Array(guiCount);
    values[0] = Number.NaN;
    metahuman.setGui(rig, values);
  });
  throws("a non-finite raw control value is refused", "TN_NATIVE_METAHUMAN", () => {
    const values = new Float32Array(metahuman.count(rig, KINDS.raw[1]));
    values[values.length - 1] = Number.POSITIVE_INFINITY;
    metahuman.setRaw(rig, values);
  });
  throws("a wrong-typed control buffer is refused", "TN_NATIVE_METAHUMAN", () =>
    metahuman.setGui(rig, new Float64Array(guiCount)),
  );
  throws("a non-ArrayBuffer DNA argument is refused", "TN_NATIVE_METAHUMAN", () =>
    metahuman.create("not dna"),
  );
  throws("an out-of-range kind selector is refused", "TN_NATIVE_METAHUMAN", () =>
    metahuman.count(rig, 99),
  );
  throws("a LOD past the rig's own count is refused", "TN_NATIVE_METAHUMAN", () =>
    metahuman.setLod(rig, metahuman.count(rig, KINDS.lod[1])),
  );

  // A retired id must never resolve to the rig created after it, even when the allocator hands
  // back the same address.
  const retired = metahuman.create(__tnDna);
  const live = metahuman.create(__tnDna);
  if (!(retired > 0) || !(live > 0) || retired === live)
    record("handle allocation", "ids are " + retired + " and " + live);
  metahuman.destroy(retired);
  throws("a destroyed rig's id cannot be counted", "stale handle", () =>
    metahuman.count(retired, KINDS.joint[1]),
  );
  throws("a destroyed rig's id cannot be evaluated", "stale handle", () =>
    metahuman.evaluate(retired, false),
  );
  throws("a destroyed rig's id cannot be read", "stale handle", () =>
    metahuman.jointOutputs(retired),
  );
  check("the live rig still works after a neighbour was destroyed", () => {
    metahuman.setLod(live, 0);
    metahuman.setRaw(live, new Float32Array(metahuman.count(live, KINDS.raw[1])));
    metahuman.evaluate(live, false);
    if (metahuman.count(live, KINDS.joint[1]) !== reference.counts.joint)
      return "the live rig's joint count changed";
    return compare(
      metahuman.jointOutputs(live),
      byName.get("neutral_raw_lod0").joints,
      "live-after-neighbour-destroyed",
    );
  });
  metahuman.destroy(retired); // a second destroy is a no-op, never a double free
  metahuman.destroy(live);
  throws("a twice-destroyed rig stays retired", "stale handle", () =>
    metahuman.count(live, KINDS.joint[1]),
  );
  metahuman.destroy(rig);

  // Every rig this process created is gone, and a create/destroy cycle is repeatable: the ABI's
  // own registry is the number a leak would move.
  check("ten create and destroy cycles return the live handle count to baseline", () => {
    if (typeof metahuman.liveCount !== "function")
      return "the host does not report a live handle count";
    const baseline = metahuman.liveCount();
    const created = [];
    for (let index = 0; index < 10; index += 1) {
      const id = metahuman.create(__tnDna);
      if (typeof id !== "number" || id < 1) return "create " + index + " returned " + id;
      created.push(id);
    }
    const grown = metahuman.liveCount() - baseline;
    if (grown !== 10) return "ten creates moved the live count by " + grown;
    for (const id of created) metahuman.destroy(id);
    const left = metahuman.liveCount() - baseline;
    if (left !== 0) return left + " rigs survived their destroy";
    // A retired id from a cycle is still retired, so the ids were really freed.
    throws("a cycle's id stays retired", "stale handle", () =>
      metahuman.count(created[0], KINDS.joint[1]),
    );
    return undefined;
  });

  check("DNA/state interchange parity", () => {
    const cases = JSON.parse(globalThis.__tnInterchange);
    if (cases.length !== 14) return "missing interchange cases";
    for (const test of cases) {
      // Use a subview to cover the native host's byte offset as well as buffer length.
      const input = new Uint8Array(test.bytes.length / 2 + 2).subarray(1, -1);
      for (let i = 0; i < input.length; i++)
        input[i] = Number.parseInt(test.bytes.slice(2 * i, 2 * i + 2), 16);
      const actual = globalThis.__THREENATIVE_NATIVE__.metahuman.validateInterchange(input, test.kind);
      if (actual !== test.code) return test.name + ": expected code " + test.code + ", got " + actual;
    }
  });

  __tnDetail("max |error| " + worstError + " at " + worstWhere);
  __tnReport(failures.length === 0 ? "ok" : failures.join("\n"));
  return undefined;
})())JS";

bool readFile(const char *path, std::string &out) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream)
    return false;
  std::ostringstream buffer;
  buffer << stream.rdbuf();
  out = buffer.str();
  return true;
}

} // namespace

int main(int argc, char **argv) {
  auto engine = mystral::js::createEngine();
  if (engine == nullptr) {
    std::cerr << "could not create a JavaScript engine\n";
    return 1;
  }
  std::cout << "engine: " << engine->getName() << '\n';
  if (!mystral::metahuman::initializeNativeMetaHumanBindings(engine.get())) {
    std::cerr << "initializeNativeMetaHumanBindings failed\n";
    return 1;
  }

  std::string report;
  auto *raw = engine.get();
  raw->setGlobalProperty(
      "__tnReport",
      raw->newFunction("__tnReport",
                       [raw, &report](void *,
                                      const std::vector<mystral::js::JSValueHandle> &args) {
                         if (!args.empty() && raw->isString(args[0]))
                           report = raw->toString(args[0]);
                         return raw->newUndefined();
                       }));
  if (argc > 1) {
    std::string script;
    if (argc != 3 || std::string(argv[1]) != "--uhp1" || !readFile(argv[2], script)) {
      std::cerr << "expected --uhp1 and a generated parity script\n";
      return 1;
    }
    const bool evaluated = engine->evalScript(script.c_str(), "metahuman_uhp1_proof.js");
    engine->processMicrotasks();
    if (!evaluated || engine->hasException() || report.rfind("UHP1=", 0) != 0) {
      std::cerr << "native UHP1 proof failed: " << report << engine->getException() << '\n';
      return 1;
    }
    std::cout << report << '\n';
    return 0;
  }

  std::string dna;
  std::string vectors;
  std::string reference;
  if (!readFile(THREENATIVE_METAHUMAN_DNA, dna) ||
      !readFile(THREENATIVE_METAHUMAN_VECTORS, vectors) ||
      !readFile(THREENATIVE_METAHUMAN_REFERENCE, reference)) {
    std::cerr << "a metahuman fixture is missing; the comparison has no observation to make\n";
    return 1;
  }

  std::string interchange;
  if (!readFile(THREENATIVE_METAHUMAN_INTERCHANGE, interchange)) {
    std::cerr << "synthetic DNA/state interchange cases are missing\n";
    return 1;
  }

  std::string detail;
  raw->setGlobalProperty(
      "__tnDetail",
      raw->newFunction("__tnDetail",
                       [raw, &detail](void *,
                                      const std::vector<mystral::js::JSValueHandle> &args) {
                         if (!args.empty() && raw->isString(args[0]))
                           detail = raw->toString(args[0]);
                         return raw->newUndefined();
                       }));
  raw->setGlobalProperty("__tnInterchange", raw->newString(interchange.c_str()));
  raw->setGlobalProperty("__tnVectors", raw->newString(vectors.c_str()));
  raw->setGlobalProperty("__tnReference", raw->newString(reference.c_str()));
  raw->setGlobalProperty(
      "__tnDna", raw->createUint8Array(reinterpret_cast<const uint8_t *>(dna.data()), dna.size()));

  engine->evalWithResult(kScript, "metahuman_bindings_test.js");

  if (report.empty()) {
    std::cerr << "the script did not reach its report";
    if (engine->hasException())
      std::cerr << ": " << engine->getException();
    std::cerr << '\n';
    return 1;
  }
  if (report != "ok") {
    std::cerr << "native metahuman bindings failed:\n" << report << '\n';
    return 1;
  }
  if (!detail.empty()) std::cout << "native metahuman " << detail << '\n';

  std::string mhrScript;
  if (!readFile(THREENATIVE_METAHUMAN_MHR_PROOF, mhrScript)) {
      std::cerr << "synthetic MHR parity script is missing\n";
      return 1;
  }
  const auto codecs = mystral::runtime_scripts::require(mystral::runtime_scripts::Script::text_codecs);
  const std::string codecSource(codecs.data, codecs.size);
  if (!engine->evalScript(codecSource.c_str(), "text-codecs.js")) {
      std::cerr << "could not install text codecs for the body archive proof\n";
      return 1;
  }
  raw->setGlobalProperty("__tnMhrReport", raw->getGlobalProperty("__tnReport"));
  report.clear();
  if (!engine->evalScript(mhrScript.c_str(), "metahuman_mhr_proof.js") ||
      engine->hasException() || report.find("MHR parity passed") != 0 ||
      report.find("\nnative metahuman RBF/PBIK parity passed") == std::string::npos ||
      report.find("\nnative metahuman soft-tissue XPBD parity passed") == std::string::npos ||
      report.find("\nnative metahuman conform linear-system parity passed") == std::string::npos) {
      std::cerr << "the MHR parity script did not reach its report";
      if (engine->hasException())
          std::cerr << ": " << engine->getException();
      std::cerr << '\n';
      return 1;
  }
  std::cout << "native metahuman " << report << '\n';

  // Use the shipped worker thread and its binary-clone wire. Initialization
  // releases only after every fit has reached the worker's startup buffer.
  using mystral::workers::WorkerMessage;
  using mystral::workers::WorkerThread;
  auto requests = raw->getGlobalProperty("__tnBodyRequests");
  const auto length = raw->toNumber(raw->getProperty(requests, "length"));
  if (!raw->isArray(requests) || length != 21) {
      std::cerr << "missing native body worker startup requests\n";
      return 1;
  }
  WorkerThread worker(1, mhrScript);
  for (int i = 0; i < 21; ++i) {
      const auto wire = raw->toString(raw->getProperty(requests, std::to_string(i).c_str()));
      worker.postMessage({wire.begin(), wire.end()});
  }
  worker.start();
  std::string replies = "[";
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
  int count = 0;
  while (count < 21 && std::chrono::steady_clock::now() < deadline) {
      if (!worker.hasMessages()) {
          std::this_thread::sleep_for(std::chrono::milliseconds(2));
          continue;
      }
      const auto message = worker.popMessage();
      const std::string wire(message.payload.begin(), message.payload.end());
      if (message.type != WorkerMessage::Type::MESSAGE) {
          std::cerr << "native body worker failed: " << wire << '\n';
          return 1;
      }
      if (count++ != 0) replies += ',';
      replies += wire;
  }
  worker.terminate();
  if (count != 21 || worker.hasMessages()) {
      std::cerr << "expected exactly 21 native body worker messages, received " << count << '\n';
      return 1;
  }
  replies += ']';
  raw->setGlobalProperty("__tnBodyReplies", raw->newString(replies.c_str()));
  report.clear();
  engine->evalWithResult("__tnVerifyBodyReplies(JSON.parse(__tnBodyReplies));", "metahuman_body_worker_proof.js");
  if (engine->hasException() || report.find("body worker parity passed") != 0) {
      std::cerr << "native body worker parity failed: " << engine->getException() << '\n';
      return 1;
  }
  std::cout << "native metahuman body evaluation and tape parity passed (FMR1 and FRMA, all five tape kinds, malformed sample rejected)\n";
  std::cout << "native metahuman " << report << '\n';
  std::cout << "native metahuman DNA/state parity passed\n";
  std::cout << "native metahuman bindings passed\n";
  return 0;
}
