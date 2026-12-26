# PRD-1033 — Sanitizers first, then Rust at the native edges

**Status:** PARTIAL
**Priority:** P2 — Two open phases: the desktop HTTP pilot and the package parser in Rust are planned improvements.
**Complexity:** 9 (HIGH)
**Owner:** João
**Depends on:** None

## Context

João asked on 2026-12-25 if the C++ code is worth a rewrite in Rust. The inventory at `755f591c19`:

- Production C++ is about 171,000 lines, and C++ tests are about 82,000 lines. `src/engine` gained about 118,000 lines after 2026-10-01.
- The host already links three Rust static libraries: `native/physics`, `native/css-ui` and `native/ui-overlay`.
- Renderer, scene and shader are about 54,000 lines on the hot path. The V8 and WebGPU bindings are foreign calls, so a Rust port of them is mostly `unsafe`.

A full rewrite is out of scope. This PRD does three bounded things in order: check the C++ that exists, port one host module as a pilot, then port the package byte parser.

What the code shows today:

- `cmake/NativeEngineCore.cmake:11-13` has options for ASan and UBSan, TSan and libFuzzer. Before Phase 1, no workflow or package script ran them on `src/engine`.
- `native:test:asan` covers host lifetime tests only. Its build used an unbounded `--parallel` before Phase 1.
- The ASan lane built libuv from source, but `uv_a` got no `-fsanitize` flag, so a use-after-free inside libuv was invisible. That was the instrument that PRD-184 waits for. Fixed in `1e52e7de94`.
- `src/http/async_http_client.cpp`, `shutdown()`: the code called `uv_close` with no callback and then freed the socket contexts. The defect was real, but only when a cancel callback started a new request during shutdown. In 168 probes of ordinary in-flight requests, curl emptied the map first. Fixed in `67bff32e92`. No test covers the close callback alone or the `openStream` guard.
- `src/engine/assets/gltf/loader.cpp` is mostly a builder of scene objects over `cgltf`. `src/engine/assets/package.cpp` (208 lines) is pure bytes in, table out.

## Solution

```mermaid
flowchart LR
  P1[Phase 1: sanitizer lanes] -->|defect list| P2[Phase 2: HTTP pilot in Rust]
  P2 -->|keep or revert| P3[Phase 3: package parser in Rust]
  P2 -->|revert| Stop[Stop: no more Rust ports]
```

**Boundary rule for each port.** The public C++ header stays the same. Rust sits behind a C ABI in one crate under `packages/runtime-native/native/`, in the same `staticlib` plus `rlib` shape as `native/css-ui`. Each entry point catches panics and returns an error code. Rust frees what Rust allocates.

**No permanent twin.** The C++ version stays only while the differential test needs it. The commit that ships the Rust version by default deletes the C++ version from the product build.

**Risks**

- Two languages own one shutdown order. The crate must join its threads before `EventLoop::shutdown()`.
- TLS roots, proxies and `SSL_CERT_FILE` can behave differently from system libcurl.
- Two Rust static libraries in one executable can duplicate runtime symbols. The link must pass with `native/physics` and `native/css-ui` enabled together.

## Non-Goals

- A Rust renderer, scene graph, shader system, or V8 or WebGPU binding layer.
- A Rust version of the glTF scene builder. It creates C++ engine objects, so a port adds a second object model.
- Android and iOS HTTP. They use `HttpURLConnection` and Foundation.
- WebSocket and WebTransport. A later PRD can take them if the pilot is kept.
- A hosted CI workflow. The lanes run locally.

## Acceptance Criteria

- [x] AC-1 [local]: One command runs the engine tests under ASan plus UBSan and under TSan with a bounded job count, and fails when no test runs. proof: `pnpm --filter @threenative/runtime-native native:test:engine-sanitizers`. Result 2026-12-25 on `9467789b99`: exit 0, 347 of 347 in each lane, 1,104 s on a loaded desktop. `native-sanitizer-lane.test.mjs` covers the zero-test failure and the job limit.
- [ ] AC-2 [local]: A desktop game gets the same `fetch` results from the shipped HTTP client as from the C++ client it replaces. proof: the HTTP contract suite from Phase 2, run against both.
- [ ] AC-3 [local]: A malformed package gives the same refusal code from the shipped parser as from the C++ parser, and does not crash. proof: the differential fuzz target from Phase 3.

## Blocked on

- Windows and macOS proof of the HTTP pilot — unblocked by a host for each platform. The C++ client stays the default on a platform until its proof is green.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Sanitizer lanes | Developer or release run → package script | Extends `native:test:asan` | AC-1 |
| HTTP client | Game `fetch` → `src/runtime.cpp:2792` (request) and `:2863` (stream) → `AsyncHttpClient` | Desktop libcurl and libuv section deleted after the keep decision | AC-2 |
| Package parser | Player start → `src/engine/player/v8_main.cpp` and `renderer/package_loader.h` → `parsePackage` | Body of `parsePackage` deleted after the differential run | AC-3 |

## Decisions

- 2026-12-25 (João): no full rewrite was ordered. The plan covers items 1, 2 and 3 of the inventory answer.
- 2026-12-25 (agent): the HTTP pilot is desktop only, because mobile uses the platform client.
- 2026-12-25 (agent): item 3 is the package parser, not the whole glTF loader. The loader source is mostly scene building.
- 2026-12-25 (agent): `docs/architecture/NATIVE-ENGINE-DECISION.md` fixes C++20 for the engine. Phase 3 puts Rust inside the engine, so its first commit must amend that document. Phase 2 touches the host only.

## Execution Phases

#### Phase 1: The C++ engine passes its own sanitizers

**Status:** DONE
**Files:** `packages/runtime-native/src/http/async_http_client.cpp`, `tests/shutdown_lifetime_test.cpp`, `CMakeLists.txt` (libuv flags), `scripts/measure-native-coverage.mjs`, `package.json`, and each file with a proven defect.
**Implementation:**

1. Instrument `uv_a`, then prove the lane with a known positive: remove one ownership release in `file_watcher.cpp` locally and see the report.
2. Get a red run for the HTTP shutdown path, or record that it is unreachable.
3. Run the engine tests under ASan plus UBSan, then under TSan. Run each fuzz target.
4. Fix each real defect with its own red-green test.

- [x] The HTTP shutdown path is clean under ASan with libuv instrumented. proof: `threenative-shutdown-lifetime-test`, modes `http` and `timer-watch`, 50 runs each. Result 2026-12-25: red before the fix (heap-use-after-free in `uv__queue_split`, freed by `AsyncHttpClient::shutdown`), then 0 of 50 failures in each mode. All 6 `native-sanitizer` tests pass, ctest exit 0.
- [x] Each sanitizer and fuzz finding is fixed with a test, or listed with its reason. proof: the command from AC-1, with results in the PR body. Result 2026-12-25: one engine defect, a graph whose root is a uniform kept itself alive (`ea3ad62205`, red-green in `native_engine_tsl_shared_node_uniform_root`). Three test programs replaced only part of the allocator, and one had an unprotected counter (`bec2cb531a`). No suppression was added. libFuzzer ran 561 s per target with no finding: 822,654 ABI runs and 7,698,815 buffer runs, before the merge with `develop`.

Known limits of these lanes: they have no GPU, `third_party/webp-source` is not instrumented, and the libFuzzer targets need Clang and are not part of the command.

#### Phase 2: The desktop HTTP client runs in Rust

**Status:** NOT STARTED
**Files:** new crate `packages/runtime-native/native/http/`, new `scripts/build-native-http.mjs` (clone of `build-native-css-ui.mjs`), `CMakeLists.txt`, `src/http/async_http_client.cpp`, `src/http/http_client.cpp`, one contract test.
**Implementation:**

1. Write the contract suite against the C++ client first, with a local server. Cover status, headers, redirects, gzip, timeouts, a bad certificate, `SSL_CERT_FILE`, streamed bodies with backpressure, cancel, and shutdown during a transfer.
2. Build the crate with a blocking client on worker threads and a completion queue that `processCompletedRequests()` drains on the game thread. Start from `ureq` with `rustls`, and confirm that it covers the suite before more work. Do not add an async runtime.
3. Link it behind a CMake option and run the suite against both clients.
4. Apply the keep rule below. On keep, make Rust the desktop default and delete the C++ section. On revert, delete the crate and stop after this phase.

**Keep rule.** Keep Rust only if all of these are true: the contract suite is green, the stripped player grows by 2 MB or less, 200 parallel local fetches take no longer than with the C++ client in paired runs, and the desktop build needs no new manual step.

- [ ] The contract suite passes on the C++ client and on the Rust client. proof: the suite command, run once per client.
- [ ] The keep rule has a measured result for each condition, and the losing client is deleted. proof: the paired measurement and size numbers in the PR body.

#### Phase 3: The package parser runs in Rust

**Status:** NOT STARTED
**Files:** new crate `packages/runtime-native/native/package-parser/`, `src/engine/assets/package.cpp`, `tests/native-engine/fuzz_package.cpp`, `cmake/NativeEngineCore.cmake`, `docs/architecture/NATIVE-ENGINE-DECISION.md`.
**Implementation:**

1. Start only if Phase 2 ended with keep.
2. Port `parsePackage` and its range, dependency and version checks. Keep `PackageFile`, the hash check and the refusal codes in C++.
3. Extend the package fuzz target to run both parsers on each input and compare the result and the refusal code.
4. Prove that each target that compiles `package.cpp` still links: desktop, Android, and Wasm with and without threads. If threaded Wasm needs a nightly Rust toolchain, stop and record it, because the build must stay on stable Rust.
5. Delete the C++ parser body.

- [ ] Both parsers agree on the seed files and on 10 minutes of fuzz input under ASan. proof: the differential fuzz target, exit 0.
