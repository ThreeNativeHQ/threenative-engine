#!/usr/bin/env bash
# Rebuilds vendor/xatlas from xatlas.js 0.2.0 (the npm release's gitHead) with threads (PRD-983).
# The UV2 atlas is byte-identical to the npm build; only the unwrap time changes.
set -euo pipefail

readonly PINNED_COMMIT="517dae99cc547213a76ce7cbc1334df12db67c11"
readonly EMSDK_IMAGE="emscripten/emsdk@sha256:27bc6267cb285223b8aebb7627bfebae7cb3ad2aaa0d5923b8aa5321793033e8"
readonly EXPECTED_JS_SHA256="173b9c5b228655129af7b1ffb02bfbcf45721a1d67a9a21afb4dc09ca1970a30"
readonly EXPECTED_WASM_SHA256="a71411380f486d4bef114d59157d3075f8eb4d099c82d814517264b49b187b78"
readonly PACKAGE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -z "${XATLAS_JS_DIR:-}" ]]; then
  echo "Set XATLAS_JS_DIR to a github.com/repalash/xatlas.js checkout at ${PINNED_COMMIT}." >&2
  exit 1
fi
if [[ "$(git -C "${XATLAS_JS_DIR}" rev-parse HEAD)" != "${PINNED_COMMIT}" ]]; then
  echo "XATLAS_JS_DIR must be checked out exactly at ${PINNED_COMMIT}." >&2
  exit 1
fi

readonly BUILD_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/threenative-xatlas.XXXXXX")"
trap 'rm -rf "${BUILD_ROOT}"' EXIT
mkdir -p "${BUILD_ROOT}/source"
git -C "${XATLAS_JS_DIR}" archive "${PINNED_COMMIT}" | tar -x -C "${BUILD_ROOT}/source"
patch -s -d "${BUILD_ROOT}/source" -p1 < "${PACKAGE_ROOT}/scripts/xatlas-thread-count.patch"

# The npm build's flags (build_web.sh, ENVIRONMENT=node) with three changes: -O3 and no
# assertions, pthreads with the caller's thread count, and the heap views api.mjs reads, which
# Emscripten 4 no longer exports by default.
docker run --rm \
  --env "HOST_GID=$(id -g)" \
  --env "HOST_UID=$(id -u)" \
  --volume "${BUILD_ROOT}/source:/src" \
  --workdir /src \
  "${EMSDK_IMAGE}" \
  bash -lc 'set -euo pipefail
    test "$(emcc --version | head -n1 | grep -oE "[0-9]+\.[0-9]+\.[0-9]+" | head -n1)" = "4.0.15"
    export SOURCE_DATE_EPOCH=1783281974
    mkdir -p /src/build
    emcc -std=c++1y -DXA_MULTITHREADED=1 -O3 -pthread --bind --no-entry \
      -s ERROR_ON_UNDEFINED_SYMBOLS=0 -s ALLOW_MEMORY_GROWTH=1 -s MODULARIZE=1 -s EXPORT_ES6=0 \
      -s ENVIRONMENT=node -s EXPORT_NAME=createXAtlasModule \
      "-sPTHREAD_POOL_SIZE=Math.max(2,Module.xatlasThreads||2)-1" \
      "-sEXPORTED_RUNTIME_METHODS=[HEAPF32,HEAPU16,HEAPU32,wasmMemory]" "-sEXPORTED_FUNCTIONS=[_free,_malloc]" \
      -s ASSERTIONS=0 -DNDEBUG \
      -o /src/build/xatlas.js --js-library ./source/web/jslib.js \
      source/web/*.cpp source/xatlas/xatlas.cpp
    chown -R "${HOST_UID}:${HOST_GID}" /src/build'

echo "${EXPECTED_JS_SHA256}  ${BUILD_ROOT}/source/build/xatlas.js" | sha256sum --check
echo "${EXPECTED_WASM_SHA256}  ${BUILD_ROOT}/source/build/xatlas.wasm" | sha256sum --check
mkdir -p "${PACKAGE_ROOT}/vendor/xatlas"
# The glue is CommonJS and this package is ESM, so it ships as .cjs; its threads load __filename.
cp "${BUILD_ROOT}/source/build/xatlas.js" "${PACKAGE_ROOT}/vendor/xatlas/xatlas.cjs"
cp "${BUILD_ROOT}/source/build/xatlas.wasm" "${PACKAGE_ROOT}/vendor/xatlas/xatlas.wasm"
chmod 0644 "${PACKAGE_ROOT}/vendor/xatlas/xatlas.cjs" "${PACKAGE_ROOT}/vendor/xatlas/xatlas.wasm"
