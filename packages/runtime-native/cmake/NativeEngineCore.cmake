# Portable native engine core (PRD-499): targets with no platform API, GPU or VM, and their CPU
# tests. A host build includes it through NativeEngine.cmake; an Emscripten or `TN_ENGINE_CORE_ONLY`
# build includes it alone, which is the guard that the core stays Wasm-safe (owner decision 4).
#
# PRD-573 slice 2b lands foundation, scene, animation and the binding registry. Slice 3 adds the
# shader IR and WGSL emitter, the cooked asset package (TNPK), the glTF loader and the C ABI over
# them. Slice 5 adds the renderer's portable CPU modules (render graph, virtual shadow pages, probes)
# and, from NativeEngine.cmake, the GPU renderer. Every target here is `EXCLUDE_FROM_ALL`, so the
# legacy build never compiles any of it.

option(TN_ENGINE_SANITIZE "Build the native engine targets under ASan and UBSan" OFF)
option(TN_ENGINE_TSAN "Build the native engine targets under ThreadSanitizer (a separate build: TSan excludes ASan)" OFF)
option(TN_ENGINE_FUZZ "Build the native engine libFuzzer targets (clang only)" OFF)
# PRD-752 phase 4: the threaded web engine (`wasm-threads` preset), which a cross-origin-isolated page
# loads instead of the single-thread one. Every object takes -pthread: shared memory needs atomics in all.
option(TN_WEB_THREADS "Wasm: build tn-native-engine-web-threads (-pthread, shared memory, the job pool's workers)" OFF)
if(EMSCRIPTEN AND TN_WEB_THREADS)
    add_compile_options(-pthread)
    add_link_options(-pthread)
endif()
function(tn_native_engine_target target)
    set_target_properties(${target} PROPERTIES CXX_STANDARD 20 CXX_STANDARD_REQUIRED ON POSITION_INDEPENDENT_CODE ON)
    if(EMSCRIPTEN)
        set_target_properties(${target} PROPERTIES INTERPROCEDURAL_OPTIMIZATION_RELEASE ON)
        target_compile_options(${target} PRIVATE -msimd128)
        target_link_options(${target} PRIVATE -msimd128)
    endif()
    # PRD-501 §6.3: the engine targets are compared against a JavaScript oracle in binary64, so the
    # compiler must not fuse a multiply and an add into one rounded FMA. No fast-math anywhere.
    if(NOT MSVC)
        target_compile_options(${target} PRIVATE -ffp-contract=off)
    endif()
    if(TN_ENGINE_SANITIZE)
        target_compile_options(${target} PRIVATE -fsanitize=address,undefined -fno-sanitize-recover=undefined -fno-omit-frame-pointer)
        target_link_options(${target} PRIVATE -fsanitize=address,undefined)
    endif()
    # The libFuzzer targets steer by coverage, so the engine they link has to report it.
    if(TN_ENGINE_FUZZ)
        target_compile_options(${target} PRIVATE -fsanitize=fuzzer-no-link)
    endif()
    if(TN_ENGINE_TSAN)
        target_compile_options(${target} PRIVATE -fsanitize=thread -fno-omit-frame-pointer)
        target_link_options(${target} PRIVATE -fsanitize=thread)
    endif()
    set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TARGETS ${target})
    if(TN_ENGINE_FUZZ)
        # Coverage counters in the engine code itself, or libFuzzer only sees its own harness.
        target_compile_options(${target} PRIVATE -fsanitize=fuzzer-no-link)
    endif()
    if(EMSCRIPTEN)
        # Owner decision 4: the core runs on a growing Wasm heap, never a fixed one.
        target_link_options(${target} PRIVATE -sALLOW_MEMORY_GROWTH=1)
        # emcc's default stack is 64 KB. Shader graphs are recursive (a 2000-term sum is a 2000-deep
        # key, copy and destructor chain), which native takes on an 8 MB stack and Wasm did not survive.
        target_link_options(${target} PRIVATE -sSTACK_SIZE=1MB)
    endif()
endfunction()

# Foundation: handles and math. Portable C++20 with no platform API, so the same sources
# compile for the browser port.
add_library(tn_engine_foundation STATIC
    src/engine/foundation/handles.cpp
    src/engine/foundation/buffers.cpp
    src/engine/foundation/reachability.cpp
    src/engine/foundation/members.cpp
    src/engine/foundation/job_pool.cpp
    src/engine/foundation/math/Vector.cpp
    src/engine/foundation/math/Matrix.cpp
    src/engine/foundation/math/Quaternion.cpp
    src/engine/foundation/math/Euler.cpp
    src/engine/foundation/math/Color.cpp
    src/engine/foundation/math/Primitives.cpp
    src/engine/foundation/math/ieee754.cpp)
tn_native_engine_target(tn_engine_foundation)
if(NOT EMSCRIPTEN)
    # The job pool's workers (foundation/job_pool.h); the threaded web build passes -pthread instead.
    find_package(Threads REQUIRED)
    target_link_libraries(tn_engine_foundation PUBLIC Threads::Threads)
else()
    # JobPool::runItems catches an item's exception; without this emcc compiles the unit with -fignore-exceptions
    # and drops the catch, so a throwing item ends its worker and the caller spins on the join.
    target_compile_options(tn_engine_foundation PUBLIC -fwasm-exceptions)
    target_link_options(tn_engine_foundation PUBLIC -fwasm-exceptions)
endif()
target_include_directories(tn_engine_foundation PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src ${CMAKE_CURRENT_SOURCE_DIR}/include)

# Scene graph, transforms and cameras (PRD-508 phases 1-2): Object3D, the node classes and the two
# projection cameras, on the ported math classes. Portable, so it joins the Wasm core.
add_library(tn_engine_scene STATIC src/engine/scene/object3d.cpp src/engine/scene/camera.cpp
    src/engine/scene/nodes.cpp src/engine/scene/raycaster.cpp src/engine/scene/geometry.cpp src/engine/scene/geometries.cpp src/engine/scene/curves.cpp src/engine/scene/shape_utils.cpp
    src/engine/scene/material.cpp src/engine/scene/lights.cpp src/engine/scene/static_transform.cpp
    src/engine/scene/projected_cull.cpp src/engine/scene/pose_history.cpp src/engine/scene/sprite_batch.cpp src/engine/scene/sight_field.cpp)
tn_native_engine_target(tn_engine_scene)
if(EMSCRIPTEN)
    # The web engine ships under a 4 MiB budget (native-engine-wasm action). The ray BVH (PRD-752) and
    # the geometry generators, which run when a scene is built and not per frame, are built at -Os
    # there; native keeps -O3.
    set_source_files_properties(src/engine/scene/raycaster.cpp src/engine/scene/geometries.cpp
        src/engine/scene/curves.cpp src/engine/scene/shape_utils.cpp PROPERTIES COMPILE_OPTIONS "-Os")
endif()
target_link_libraries(tn_engine_scene PUBLIC tn_engine_foundation)
target_include_directories(tn_engine_scene PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src ${CMAKE_CURRENT_SOURCE_DIR}/include)

# The projected-size camera cull (PRD-519), ported from packages/core/src/render-camera-cull.ts over
# the scene graph: it hides the renderables this camera cannot resolve. Portable, so it joins the
# Wasm core.
add_library(tn_engine_visibility STATIC src/engine/renderer/visibility/camera_cull.cpp)
tn_native_engine_target(tn_engine_visibility)
target_link_libraries(tn_engine_visibility PUBLIC tn_engine_scene)
target_include_directories(tn_engine_visibility PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)

# Virtual shadow page logic (PRD-524 phase 1), ported from
# packages/core/src/render/virtual-shadow-pages.ts: the pages a frame requests from receiver
# feedback, the bounded LRU physical page pool, and the pages a moving caster invalidates. Portable,
# so it joins the Wasm core.
add_library(tn_engine_vsm STATIC src/engine/renderer/shadows/virtual/pages.cpp
    src/engine/renderer/shadows/virtual/atlas.cpp)
tn_native_engine_target(tn_engine_vsm)
target_link_libraries(tn_engine_vsm PUBLIC tn_engine_foundation)
target_include_directories(tn_engine_vsm PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)

# Render graph (N14a): pass ordering, transient aliasing and temporal history. Pure CPU logic.
add_library(tn_engine_graph STATIC src/engine/renderer/graph/render_graph.cpp src/engine/renderer/graph/history.cpp)
tn_native_engine_target(tn_engine_graph)
target_include_directories(tn_engine_graph PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)

# Animation is a renderer/binding dependency, including in the browser-only build.
add_library(tn_engine_animation STATIC src/engine/animation/interpolant.cpp src/engine/animation/property_binding.cpp
    src/engine/animation/mixer.cpp src/engine/animation/packed_clip.cpp src/engine/animation/schedule.cpp src/engine/animation/tick_batch.cpp
    src/engine/animation/skinning/skeleton.cpp src/engine/animation/skinning/palette.cpp)
tn_native_engine_target(tn_engine_animation)
target_link_libraries(tn_engine_animation PUBLIC tn_engine_scene)
target_include_directories(tn_engine_animation PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
# The Animation Compression Library's decoder for cooked clips (TN_animation_acl), MIT and header only.
# Only packed_clip.cpp includes it; a tree without the sources refuses the extension by name.
file(GLOB TN_ACL_INCLUDES ${CMAKE_CURRENT_SOURCE_DIR}/third_party/acl/acl-*/includes
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/rtm/rtm-*/includes)
list(LENGTH TN_ACL_INCLUDES TN_ACL_INCLUDE_COUNT)
if(TN_ACL_INCLUDE_COUNT EQUAL 2)
    set(TN_ACL_FOUND ON)
    target_include_directories(tn_engine_animation SYSTEM PRIVATE ${TN_ACL_INCLUDES})
    if(EMSCRIPTEN)
        # For LIMITS.webEngineBytes. Not -Oz: that made a small clip play slower than its ordinary keys.
        set_source_files_properties(src/engine/animation/packed_clip.cpp PROPERTIES COMPILE_OPTIONS "-Os")
    endif()
    target_compile_definitions(tn_engine_animation PUBLIC TN_ENGINE_ACL=1)
else()
    set(TN_ACL_FOUND OFF)
    message(STATUS "acl/rtm not found: the native glTF loader refuses TN_animation_acl. Run 'node scripts/download-deps.mjs --only acl' and '--only rtm'.")
endif()

# Shader IR (N08): typed, hash-consed expressions and ordered effects. Portable like foundation.
add_library(tn_engine_shader STATIC src/engine/shader/ir.cpp src/engine/shader/wgsl.cpp src/engine/shader/package.cpp
    src/engine/shader/standard.cpp src/engine/shader/tonemap.cpp src/engine/shader/output.cpp
    src/engine/shader/graph/graph.cpp src/engine/shader/graph/serialized.cpp src/engine/shader/graph/post_effects.cpp
    src/engine/shader/graph/smaa_tables.cpp src/engine/shader/sprite.cpp)
tn_native_engine_target(tn_engine_shader)
target_include_directories(tn_engine_shader PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src ${CMAKE_CURRENT_SOURCE_DIR}/include
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/third_party/stb)
# stb_image is third-party C in a C++ unit: its own warnings are not this engine's.
set_source_files_properties(src/engine/shader/graph/smaa_tables.cpp PROPERTIES COMPILE_OPTIONS "-w")
if(EMSCRIPTEN)
    # Compile cold shader IR/emission/package/graph units at -Oz under Emscripten (native keeps -O3) to hold LIMITS.webEngineBytes.
    set_source_files_properties(src/engine/shader/ir.cpp src/engine/shader/wgsl.cpp src/engine/shader/package.cpp
        src/engine/shader/output.cpp src/engine/shader/tonemap.cpp
        src/engine/shader/graph/graph.cpp src/engine/shader/graph/serialized.cpp
        src/engine/shader/graph/post_effects.cpp src/engine/shader/standard.cpp
        src/engine/shader/sprite.cpp PROPERTIES COMPILE_OPTIONS "-Oz")
endif()

# meshoptimizer's decoders for EXT/KHR_meshopt_compression (provisioned by download-deps): MIT, three
# translation units and one header, no platform code, so every target the engine builds gets the same
# library. The glTF loader decodes with it and the package reader reports it (below); a tree without
# the sources refuses both extensions by name instead.
set(TN_MESHOPT_DIR ${CMAKE_CURRENT_SOURCE_DIR}/third_party/meshopt)
if(EXISTS ${TN_MESHOPT_DIR}/meshoptimizer.h AND EXISTS ${TN_MESHOPT_DIR}/vertexcodec.cpp)
    add_library(tn_engine_meshopt STATIC ${TN_MESHOPT_DIR}/vertexcodec.cpp ${TN_MESHOPT_DIR}/indexcodec.cpp
        ${TN_MESHOPT_DIR}/vertexfilter.cpp)
    tn_native_engine_target(tn_engine_meshopt)
    target_include_directories(tn_engine_meshopt PUBLIC ${TN_MESHOPT_DIR})
    target_compile_definitions(tn_engine_meshopt INTERFACE TN_ENGINE_MESHOPT=1)
    # Third-party C++: its own warnings are not this engine's.
    set_source_files_properties(${TN_MESHOPT_DIR}/vertexcodec.cpp ${TN_MESHOPT_DIR}/indexcodec.cpp
        ${TN_MESHOPT_DIR}/vertexfilter.cpp PROPERTIES COMPILE_OPTIONS "-w")
else()
    message(STATUS "meshopt not found: the native glTF loader refuses EXT/KHR_meshopt_compression. Run 'node scripts/download-deps.mjs --only meshopt'.")
endif()
# Basis Universal's transcoder for KHR_texture_basisu (provisioned by download-deps, PRD-861):
# Apache-2.0, with its decode-only zstd (BSD) for supercompressed UASTC. The loader transcodes to the
# device's block format (BC7 or ETC2, PRD-867) or RGBA8; the other GPU targets are compiled out, ASTC
# with them until its tables fit the web engine.
set(TN_BASISU_DIR ${CMAKE_CURRENT_SOURCE_DIR}/third_party/basisu)
if(EXISTS ${TN_BASISU_DIR}/transcoder/basisu_transcoder.cpp AND EXISTS ${TN_BASISU_DIR}/zstd/zstddeclib.c)
    add_library(tn_engine_basisu STATIC ${TN_BASISU_DIR}/transcoder/basisu_transcoder.cpp ${TN_BASISU_DIR}/zstd/zstddeclib.c)
    tn_native_engine_target(tn_engine_basisu)
    target_include_directories(tn_engine_basisu PUBLIC ${TN_BASISU_DIR}/transcoder)
    target_compile_definitions(tn_engine_basisu PUBLIC BASISD_SUPPORT_KTX2=1 BASISD_SUPPORT_KTX2_ZSTD=1
        BASISD_SUPPORT_UASTC=1 BASISD_SUPPORT_DXT1=0 BASISD_SUPPORT_DXT5A=0 BASISD_SUPPORT_BC7=0
        BASISD_SUPPORT_BC7_MODE5=1 BASISD_SUPPORT_PVRTC1=0 BASISD_SUPPORT_ETC2_EAC_A8=1 BASISD_SUPPORT_ASTC=0
        BASISD_SUPPORT_ATC=0 BASISD_SUPPORT_ETC2_EAC_RG11=0 BASISD_SUPPORT_FXT1=0 BASISD_SUPPORT_PVRTC2=0
        BASISD_SUPPORT_UASTC_HDR=0 INTERFACE TN_ENGINE_BASISU=1)
    # Third-party C and C++: its own warnings are not this engine's. On the web the transcoder is size-
    # optimized: at -O3 its BC7 and ETC2 paths cost the Wasm engine 145,855 bytes, at -Oz 12,201 (PRD-867).
    # ponytail: -Oz trades transcode speed at load for bytes; measure a big KTX2 model's load if it shows.
    if(EMSCRIPTEN)
        set(TN_BASISU_OPTIONS "-w;-Oz")
    else()
        set(TN_BASISU_OPTIONS "-w")
    endif()
    set_source_files_properties(${TN_BASISU_DIR}/transcoder/basisu_transcoder.cpp ${TN_BASISU_DIR}/zstd/zstddeclib.c
        PROPERTIES COMPILE_OPTIONS "${TN_BASISU_OPTIONS}")
else()
    message(STATUS "basisu not found: the native glTF loader refuses KHR_texture_basisu. Run 'node scripts/download-deps.mjs --only basisu'.")
endif()
# Cooked asset packages (N10): the TNPK reader and its hash gate. Untrusted input, portable.
add_library(tn_engine_assets STATIC src/engine/assets/sha256.cpp src/engine/assets/package.cpp)
tn_native_engine_target(tn_engine_assets)
target_include_directories(tn_engine_assets PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
target_link_libraries(tn_engine_assets PUBLIC tn_engine_foundation)
# The package's targetDecoders() reports the meshopt decoder only where it is compiled in.
if(TARGET tn_engine_meshopt)
    target_link_libraries(tn_engine_assets PUBLIC tn_engine_meshopt)
endif()

# The N03 C ABI over the foundation: version handshake, contexts, generational object handles.
add_library(tn_engine_abi STATIC src/engine/abi/abi.cpp src/engine/abi/identity.cpp src/engine/abi/tsl_call.cpp)
tn_native_engine_target(tn_engine_abi)
target_link_libraries(tn_engine_abi PUBLIC tn_engine_foundation tn_engine_bindings tn_engine_shader)
target_include_directories(tn_engine_abi PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)

# PRD-525: probe capture projection, convergence and cooked volumes share the portable CPU core.
add_library(tn_engine_probes STATIC src/engine/renderer/probes/schedule.cpp
    src/engine/renderer/probes/volume.cpp src/engine/assets/probe_volume.cpp)
tn_native_engine_target(tn_engine_probes)
target_link_libraries(tn_engine_probes PUBLIC tn_engine_foundation tn_engine_assets)
target_include_directories(tn_engine_probes PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)

# The renderer's sources, shared by the native build (NativeEngine.cmake, over the host's WebGPU
# backend) and the browser build below.
set(TN_ENGINE_RENDERER_SOURCES src/engine/renderer/gpu_resources.cpp src/engine/renderer/device_state.cpp
    src/engine/renderer/presentation.cpp src/engine/renderer/package_loader.cpp
    src/engine/renderer/geometry_cache.cpp src/engine/renderer/pipeline_cache.cpp src/engine/renderer/renderer.cpp
    src/engine/renderer/texture_residency.cpp src/engine/renderer/renderer_frame.cpp src/engine/renderer/renderer_material.cpp src/engine/renderer/renderer_output.cpp
    src/engine/renderer/renderer_program.cpp src/engine/renderer/renderer_shadow.cpp
    src/engine/renderer/shadows/shadow_lod_auto.cpp src/engine/renderer/shadows/virtual/gpu_pages.cpp
    src/engine/renderer/render_database.cpp src/engine/renderer/compute.cpp
    src/engine/renderer/post/traa.cpp src/engine/renderer/post/effects.cpp src/engine/renderer/probes/capture.cpp
    src/engine/renderer/render_target_pass.cpp)
# PRD-840 (H6): the renderer's one link line, for both exclusive builds. The browser build passes no backend library and the
# native build passes its WebGPU backend and host services (NativeEngine.cmake). At the end of the configure,
# tn_engine_renderer_link_check fails when the target links anything but this line and the backend the build named.
set(TN_ENGINE_RENDERER_LINK_LIBRARIES tn_engine_foundation tn_engine_assets tn_engine_shader tn_engine_scene
    tn_engine_animation tn_engine_vsm tn_engine_graph tn_engine_probes)
function(tn_engine_renderer_link_check expected)
    get_target_property(actual tn_engine_renderer LINK_LIBRARIES)
    if(NOT "${actual}" STREQUAL "${expected}")
        message(FATAL_ERROR "TN_RENDERER_LINK_DRIFT: tn_engine_renderer links '${actual}', but "
            "tn_engine_renderer_target declared '${expected}'. Add a renderer dependency to "
            "TN_ENGINE_RENDERER_LINK_LIBRARIES (cmake/NativeEngineCore.cmake), so both builds link it.")
    endif()
endfunction()
function(tn_engine_renderer_target)
    add_library(tn_engine_renderer STATIC ${TN_ENGINE_RENDERER_SOURCES})
    tn_native_engine_target(tn_engine_renderer)
    set(expected ${TN_ENGINE_RENDERER_LINK_LIBRARIES} ${ARGN})
    target_link_libraries(tn_engine_renderer PUBLIC ${expected})
    target_include_directories(tn_engine_renderer PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
    # A deferred call reads its variables when it runs, so the list is spelled out here.
    cmake_language(EVAL CODE
        "cmake_language(DEFER DIRECTORY \"${CMAKE_SOURCE_DIR}\" CALL tn_engine_renderer_link_check \"${expected}\")")
endfunction()
if(EMSCRIPTEN)
    # Cold renderer setup/PSO/GPU-VSM/probe setup units under -Os on Wasm (hot frame loops remain -O3) to hold LIMITS.webEngineBytes.
    set_source_files_properties(src/engine/renderer/device_state.cpp src/engine/renderer/package_loader.cpp
        src/engine/renderer/pipeline_cache.cpp src/engine/renderer/renderer_program.cpp
        src/engine/renderer/shadows/shadow_lod_auto.cpp
        src/engine/renderer/shadows/virtual/gpu_pages.cpp src/engine/renderer/probes/capture.cpp
        src/engine/renderer/post/traa.cpp src/engine/renderer/post/effects.cpp
        src/engine/renderer/render_target_pass.cpp PROPERTIES COMPILE_OPTIONS "-Os")
    # PRD-532: the same renderer over the browser's WebGPU through Dawn's emdawnwebgpu port, whose
    # webgpu.h is Dawn's. No host services: nothing here may assume a native driver.
    tn_engine_renderer_target()
    # PRD-840: the web engine pins RenderFeatures::web(), so each render choice folds at compile time (render_features.h).
    target_compile_definitions(tn_engine_renderer PUBLIC MYSTRAL_WEBGPU_DAWN TN_RENDER_FEATURES_PIN_WEB)
    target_compile_options(tn_engine_renderer PUBLIC --use-port=emdawnwebgpu)
    target_link_options(tn_engine_renderer PUBLIC --use-port=emdawnwebgpu)
    # Taking the address of the renderer's entry points pulls every renderer object into the link, so
    # a wgpu* call the browser port lacks fails here rather than in a page.
    add_executable(tn-native-engine-wasm-renderer-link EXCLUDE_FROM_ALL tests/native-engine/wasm/renderer_link.cpp)
    target_link_libraries(tn-native-engine-wasm-renderer-link PRIVATE tn_engine_renderer)
    target_include_directories(tn-native-engine-wasm-renderer-link PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
    tn_native_engine_target(tn-native-engine-wasm-renderer-link)
    add_test(NAME native_engine_wasm_renderer_linked COMMAND tn-native-engine-wasm-renderer-link)
    set_tests_properties(native_engine_wasm_renderer_linked PROPERTIES LABELS "native-engine"
        PASS_REGULAR_EXPRESSION "TN_WASM_RENDERER_LINKED")
    set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-wasm-renderer-link)
endif()

# One executable per test file; each ctest names a case inside it.
function(tn_native_engine_test target source)
    add_executable(${target} EXCLUDE_FROM_ALL ${source})
    target_link_libraries(${target} PRIVATE tn_engine_foundation)
    target_include_directories(${target} PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine)
    tn_native_engine_target(${target})
    foreach(case IN LISTS ARGN)
        string(REPLACE "=" ";" pair "${case}")
        list(GET pair 0 test_name)
        list(GET pair 1 case_name)
        # Naming the target (not its file) lets ctest prepend a cross-compiling emulator: node for Wasm.
        add_test(NAME ${test_name} COMMAND ${target} ${case_name})
        set_tests_properties(${test_name} PROPERTIES LABELS "native-engine")
        if(TN_ENGINE_SANITIZE)
            set_tests_properties(${test_name} PROPERTIES LABELS "native-engine;native-sanitizer")
        endif()
    endforeach()
    set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS ${target})
endfunction()

# libFuzzer targets need clang; `TN_ENGINE_FUZZ=ON` with a clang toolchain builds them.
if(TN_ENGINE_FUZZ)
    add_executable(native_engine_fuzz_buffers EXCLUDE_FROM_ALL tests/native-engine/fuzz_buffers.cpp)
    target_link_libraries(native_engine_fuzz_buffers PRIVATE tn_engine_foundation)
    target_compile_options(native_engine_fuzz_buffers PRIVATE -fsanitize=fuzzer,address,undefined)
    target_link_options(native_engine_fuzz_buffers PRIVATE -fsanitize=fuzzer,address,undefined)
    set_target_properties(native_engine_fuzz_buffers PROPERTIES CXX_STANDARD 20)
    add_executable(native_engine_fuzz_abi EXCLUDE_FROM_ALL tests/native-engine/fuzz_abi.cpp)
    target_link_libraries(native_engine_fuzz_abi PRIVATE tn_engine_abi)
    target_compile_options(native_engine_fuzz_abi PRIVATE -fsanitize=fuzzer,address,undefined)
    target_link_options(native_engine_fuzz_abi PRIVATE -fsanitize=fuzzer,address,undefined)
    set_target_properties(native_engine_fuzz_abi PROPERTIES CXX_STANDARD 20)
endif()

# PRD-515 phase 1: glTF/GLB to a native scene in GLTFLoader's shape. cgltf (provisioned by
# download-deps) only parses; the corpus test reads the repository's glTF files from disk.
set(TN_CGLTF_DIR ${CMAKE_CURRENT_SOURCE_DIR}/third_party/cgltf)
# PRD-540: the web host loads models through this same loader, so it builds for Wasm too.
if(EXISTS ${TN_CGLTF_DIR}/cgltf.h)
    add_library(tn_engine_gltf STATIC src/engine/assets/gltf/loader.cpp src/engine/assets/gltf/cgltf_impl.cpp
        src/engine/assets/gltf/image_decode.cpp)
    tn_native_engine_target(tn_engine_gltf)
    target_link_libraries(tn_engine_gltf PUBLIC tn_engine_scene tn_engine_animation tn_engine_foundation)
    if(TARGET tn_engine_meshopt)
        target_link_libraries(tn_engine_gltf PRIVATE tn_engine_meshopt)
    endif()
    if(TARGET tn_engine_basisu)
        target_link_libraries(tn_engine_gltf PRIVATE tn_engine_basisu)
    endif()
    target_include_directories(tn_engine_gltf PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src
        PRIVATE ${TN_CGLTF_DIR} ${CMAKE_CURRENT_SOURCE_DIR}/third_party/stb)
    # cgltf is third-party C in a C++ unit: its own warnings are not this engine's.
    set_source_files_properties(src/engine/assets/gltf/cgltf_impl.cpp src/engine/assets/gltf/image_decode.cpp
        PROPERTIES COMPILE_OPTIONS "-w;-Oz")
    if(EMSCRIPTEN)
        # Cold load-time glTF converter: size-optimize on Wasm to hold LIMITS.webEngineBytes (native keeps -O3).
        set_source_files_properties(src/engine/assets/gltf/loader.cpp PROPERTIES COMPILE_OPTIONS "-Oz")
    endif()
    # EXT_texture_webp: libwebp built from the pinned `webp-source` (download-deps.mjs), one build
    # for desktop, Android and iOS. Without the source the extension stays refused by name.
    file(GLOB TN_WEBP_SOURCE_CANDIDATES ${CMAKE_CURRENT_SOURCE_DIR}/third_party/webp-source/libwebp-*)
    set(TN_WEBP_SOURCE_DIR "")
    foreach(candidate ${TN_WEBP_SOURCE_CANDIDATES})
        if(EXISTS ${candidate}/CMakeLists.txt)
            set(TN_WEBP_SOURCE_DIR ${candidate})
        endif()
    endforeach()
    if(TN_WEBP_SOURCE_DIR)
        if(NOT TARGET webp)
            set(WEBP_BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
            set(WEBP_LINK_STATIC ON CACHE BOOL "" FORCE)
            foreach(tool WEBP_BUILD_ANIM_UTILS WEBP_BUILD_CWEBP WEBP_BUILD_DWEBP WEBP_BUILD_GIF2WEBP
                    WEBP_BUILD_IMG2WEBP WEBP_BUILD_VWEBP WEBP_BUILD_WEBPINFO WEBP_BUILD_LIBWEBPMUX WEBP_BUILD_EXTRAS)
                set(${tool} OFF CACHE BOOL "" FORCE)
            endforeach()
            add_subdirectory(${TN_WEBP_SOURCE_DIR} ${CMAKE_BINARY_DIR}/libwebp-build EXCLUDE_FROM_ALL)
        endif()
        target_link_libraries(tn_engine_gltf PRIVATE webp)
        target_compile_definitions(tn_engine_gltf PRIVATE TN_ENGINE_WEBP=1)
    else()
        message(STATUS "webp-source not found: the native glTF loader refuses EXT_texture_webp. Run 'node scripts/download-deps.mjs --only webp-source'.")
    endif()
    tn_native_engine_test(tn-native-engine-gltf-hierarchy-test tests/native-engine/assets/gltf_hierarchy_test.cpp
        native_engine_gltf_hierarchy=hierarchy)
    target_link_libraries(tn-native-engine-gltf-hierarchy-test PRIVATE tn_engine_gltf)
    # PRD-515 meshopt slice: a meshopt-compressed GLB decodes to the bytes that were compressed, and a
    # malformed stream is refused naming its buffer view. The fixture has no fallback data.
    tn_native_engine_test(tn-native-engine-gltf-meshopt-test tests/native-engine/assets/meshopt_decode_test.cpp
        native_engine_gltf_meshopt_decoded=decoded_matches_source
        native_engine_gltf_meshopt_khr=khr_decodes_alike
        native_engine_gltf_meshopt_malformed=malformed_is_refused)
    target_link_libraries(tn-native-engine-gltf-meshopt-test PRIVATE tn_engine_gltf)
    target_compile_definitions(tn-native-engine-gltf-meshopt-test PRIVATE
        TN_GLTF_MESHOPT_FIXTURE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/assets/meshopt-compressed.glb")
    tn_native_engine_test(tn-native-engine-gltf-ktx2-test tests/native-engine/assets/ktx2_decode_test.cpp
        native_engine_gltf_ktx2_transcoded=transcodes_to_rgba
        native_engine_gltf_ktx2_damaged=damaged_is_refused
        native_engine_gltf_ktx2_blocks=transcodes_to_blocks)
    target_link_libraries(tn-native-engine-gltf-ktx2-test PRIVATE tn_engine_gltf)
    target_compile_definitions(tn-native-engine-gltf-ktx2-test PRIVATE
        TN_GLTF_KTX2_FIXTURE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/assets/ktx2-textured.glb")
    find_program(TN_PNPM_EXECUTABLE pnpm)
    target_compile_definitions(tn-native-engine-gltf-hierarchy-test PRIVATE
        TN_GLTF_REFERENCE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/assets/gltf_reference.json"
        TN_REPO_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/../..")
    if(TN_PNPM_EXECUTABLE)
        add_test(NAME native_engine_gltf_reference_current
            COMMAND ${TN_PNPM_EXECUTABLE} --workspace-root exec tsx
                packages/runtime-native/tests/native-engine/assets/gltf-reference.ts --check
            WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/../..)
        set_tests_properties(native_engine_gltf_reference_current PROPERTIES LABELS "native-engine")
    endif()
    # PRD-515 phase 3: the glTF and TNPK readers under a budgeted, deterministic mutation run from
    # seed files (fuzz_driver.cpp), so the ASan/UBSan lane fuzzes them without a libFuzzer toolchain.
    # TN_FUZZ_ITERATIONS sets the budget (20000 by default).
    set(TN_REPO ${CMAKE_CURRENT_SOURCE_DIR}/../..)
    add_executable(tn-native-engine-fuzz-gltf EXCLUDE_FROM_ALL tests/native-engine/fuzz_gltf.cpp
        tests/native-engine/fuzz_driver.cpp)
    target_link_libraries(tn-native-engine-fuzz-gltf PRIVATE tn_engine_gltf)
    add_executable(tn-native-engine-fuzz-package EXCLUDE_FROM_ALL tests/native-engine/fuzz_package.cpp
        tests/native-engine/fuzz_driver.cpp)
    target_link_libraries(tn-native-engine-fuzz-package PRIVATE tn_engine_assets)
    foreach(fuzz_target tn-native-engine-fuzz-gltf tn-native-engine-fuzz-package)
        tn_native_engine_target(${fuzz_target})
        set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS ${fuzz_target})
    endforeach()
    if(EMSCRIPTEN)
        # These read repository files by path: node's own filesystem, not the sandboxed MEMFS.
        foreach(file_target tn-native-engine-gltf-hierarchy-test tn-native-engine-gltf-meshopt-test tn-native-engine-gltf-ktx2-test
                tn-native-engine-fuzz-gltf tn-native-engine-fuzz-package)
            target_link_options(${file_target} PRIVATE -sNODERAWFS=1)
        endforeach()
    endif()
    add_test(NAME native_engine_asset_fuzz_gltf COMMAND tn-native-engine-fuzz-gltf
        ${TN_REPO}/test-support/fixtures/native-proof.glb
        ${TN_REPO}/packages/core/__tests__/fixtures/world-v1/assets/rock.glb
        ${TN_REPO}/examples/csg-doorway/assets/doorway.glb
        ${TN_REPO}/packages/create-threenative/__tests__/fixtures/bounded-decals/public/receiver.glb
        ${TN_REPO}/test-support/fixtures/skinned-character.glb
        ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/assets/fuzz-seeds/skinned-character.gltf
        ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/assets/fuzz-seeds/doorway.gltf)
    add_test(NAME native_engine_asset_fuzz_package COMMAND tn-native-engine-fuzz-package
        ${TN_REPO}/packages/assets/__tests__/fixtures/reference.tnpk)
    foreach(fuzz_test native_engine_asset_fuzz_gltf native_engine_asset_fuzz_package)
        set_tests_properties(${fuzz_test} PROPERTIES LABELS "native-engine;native-sanitizer"
            ENVIRONMENT "ASAN_OPTIONS=abort_on_error=1;UBSAN_OPTIONS=halt_on_error=1:print_stacktrace=1")
    endforeach()
else()
    message(STATUS "cgltf not provisioned (or Emscripten): the native glTF loader is not built")
endif()

tn_native_engine_test(tn-native-engine-tsl-shared-node-test tests/native-engine/tsl_shared_node_test.cpp
    native_engine_tsl_shared_node=shared
    native_engine_tsl_shared_node_scopes=scopes
    native_engine_tsl_shared_node_uniform_root=uniform_root)
target_link_libraries(tn-native-engine-tsl-shared-node-test PRIVATE tn_engine_shader)

tn_native_engine_test(tn-native-engine-tsl-material-accessors-test tests/native-engine/tsl_material_accessors_test.cpp
    native_engine_tsl_material_accessors_sample_their_map=accessors_sample_their_map
    native_engine_tsl_material_accessors_listed=every_accessor_is_listed)
target_link_libraries(tn-native-engine-tsl-material-accessors-test PRIVATE tn_engine_abi)

tn_native_engine_test(tn-native-engine-frame-gate-test tests/native-engine/frame_gate_test.cpp
    native_engine_frame_gate_debug_reasons=debug_reasons_follow_gate
    native_engine_frame_gate_late_signal=late_signal_draws_every_frame
    native_engine_frame_gate_steady_late_signal=steady_late_signal_draws_every_frame
    native_engine_frame_gate_fast_loop=fast_loop_with_late_signal_draws_every_frame
    native_engine_frame_gate_wandering=fast_loop_with_wandering_signal_draws_every_frame
    native_engine_frame_gate_busy=fast_loop_on_a_busy_gpu_stays_bounded
    native_engine_frame_gate_growing_backlog=growing_backlog_is_declined
    native_engine_frame_gate_gpu_behind=gpu_behind_is_declined
    native_engine_frame_gate_unthrottled=unthrottled_loop_stays_bounded)
tn_native_engine_test(tn-native-engine-tsl-math-test tests/native-engine/tsl_math_test.cpp
    native_engine_tsl_math=math native_engine_tsl_spell_port=spell_port native_engine_tsl_compute_texture_load=compute_texture_load
    native_engine_tsl_compute_int_literals=compute_int_literals native_engine_tsl_ivec_bool=tsl_ivec_bool
    native_engine_tsl_mat3_of_mat4=tsl_mat3_of_mat4)
target_link_libraries(tn-native-engine-tsl-math-test PRIVATE tn_engine_abi)

# The ROI crop every attachment read hands back (a PassNode MRT slot, a render target): no device needed.
tn_native_engine_test(tn-native-engine-readback-crop-test tests/native-engine/readback_crop_test.cpp
    native_engine_readback_crop=crops_region
    native_engine_readback_crop_refusal=refuses_outside)

# Which fragment the aux pass draws with: the small normal-only one fits a pass with one colour target.
tn_native_engine_test(tn-native-engine-aux-fragment-test tests/native-engine/aux_fragment_test.cpp
    native_engine_aux_fragment_small=fits_without_slots
    native_engine_aux_fragment_custom_slot=refused_with_a_slot)

# Which colour attachments a draw writes, and the depth test the aux pass runs for it: a draw that masks its named
# targets still writes its own MRT slot, and one that wrote no depth is not tested for equality.
tn_native_engine_test(tn-native-engine-attachment-mask-test tests/native-engine/attachment_mask_test.cpp
    native_engine_attachment_mask=custom_slot
    native_engine_attachment_mask_material=material_mask
    native_engine_attachment_mask_depth=depth_test)

# The aux pass's bundle key: a bundle follows the pass's colour-target count, a custom MRT slot included.
tn_native_engine_test(tn-native-engine-aux-bundle-key-test tests/native-engine/aux_bundle_key_test.cpp
    native_engine_aux_bundle_key=wider_pass
    native_engine_aux_bundle_key_same_layout=same_layout)

# How many colour targets the aux pass may hold: WebGPU's guaranteed eight, `color` included.
tn_native_engine_test(tn-native-engine-aux-targets-test tests/native-engine/aux_targets_test.cpp
    native_engine_aux_targets_eight=eight_fit
    native_engine_aux_targets_nine=nine_are_refused)

# A mirror's pass is reused only while the reflector it was built for lives: a world switch frees the old one,
# and the next one can take its address.
tn_native_engine_test(tn-native-engine-reflection-pass-test tests/native-engine/reflection_pass_test.cpp
    native_engine_reflection_pass_lives=reused_while_alive
    native_engine_reflection_pass_reused_address=rebuilt_when_the_address_is_reused)

# A Data3DTexture in a texture copy: the usage its 3D texture is created with, and the mip tail it must not get
# (texture_copy.h). It links the renderer for the WebGPU usage flags the header names, so it builds only where the
# host renderer exists: not in Emscripten, and not in a `TN_ENGINE_CORE_ONLY` tree (NativeEngine.cmake defines it).
if(NOT EMSCRIPTEN AND NOT TN_ENGINE_CORE_ONLY)
    tn_native_engine_test(tn-native-engine-texture-copy-test tests/native-engine/texture_copy_test.cpp
        native_engine_texture_copy_volume=volume_usage
        native_engine_texture_copy_mips=mip_tail
        native_engine_texture_copy_cpu_mip_level=cpu_mip_level)
    target_link_libraries(tn-native-engine-texture-copy-test PRIVATE tn_engine_renderer)
endif()

# PRD-888's masked depth prepass (prepass.h): the draws it takes, its two pipeline targets and its two fragments. It
# links the renderer for materialBlend, so it builds wherever the renderer does.
if(EMSCRIPTEN OR NOT TN_ENGINE_CORE_ONLY)
    tn_native_engine_test(tn-native-engine-prepass-test tests/native-engine/prepass_test.cpp
        native_engine_prepass_eligible=eligible
        native_engine_prepass_targets=targets
        native_engine_prepass_fragments=fragments
        native_engine_prepass_modes=modes
        native_engine_virtual_shadow_early_out=virtual_shadow_early_out)
    target_link_libraries(tn-native-engine-prepass-test PRIVATE tn_engine_renderer)
endif()

tn_native_engine_test(tn-native-engine-shader-ir-test tests/native-engine/shader_ir_test.cpp
    native_engine_tsl_ir_storage_textures=storage_textures
    native_engine_known_expressions_allocate_nothing=known_expressions_allocate_nothing
    native_engine_tsl_ir_order=order
    native_engine_tsl_ir_types=types
    native_engine_tsl_unsupported=unsupported
    native_engine_tsl_ir_workgroup_memory=workgroup_memory
    native_engine_tsl_ir_deep_nesting=deep_nesting)
target_link_libraries(tn-native-engine-shader-ir-test PRIVATE tn_engine_shader)

tn_native_engine_test(tn-native-engine-material-uniforms-test tests/native-engine/material_uniforms_test.cpp
    native_engine_material_uniforms_name_hash=material-uniforms-resolve-by-name-hash
    native_engine_material_uniforms_conflict=material-uniforms-conflict-throws
    native_engine_material_uniforms_shadow_field=material-uniforms-shadow-field)
target_link_libraries(tn-native-engine-material-uniforms-test PRIVATE tn_engine_shader)
if(EMSCRIPTEN)
    # The conflict case throws a named runtime_error; enable Wasm EH on the test only, as material-test does.
    target_compile_options(tn-native-engine-material-uniforms-test PRIVATE -fwasm-exceptions)
endif()

tn_native_engine_test(tn-native-engine-material-test tests/native-engine/material_test.cpp
    native_engine_material_alpha_hash=alpha_hash
    native_engine_material_normal_map_zero_det=normal_map_zero_det
    native_engine_material_skin_identity_bind_variant=skin_identity_bind_variant
    native_engine_material_depth_node_writes_frag_depth=depth_node_writes_frag_depth
    native_engine_material_unsupported=unsupported
    native_engine_material_standard_builds=builds
    native_engine_material_lamp_range_branch=lamp_range_branch
    native_engine_material_emissive_output=emissive_output
    native_engine_fog_math=fog
    native_engine_fog_node_mixes_color=fog_node_mixes_color
    native_engine_material_node_key=node_key
    native_engine_material_ssr_passes=ssr_passes
    native_engine_material_denoise_reads_raw_normals=denoise_reads_raw_normals
    native_engine_material_ssr_rejects_inputs=ssr_rejects_inputs
    native_engine_material_depth_texture_lowering=depth_texture_lowering
    native_engine_material_bloom_passes=bloom_passes
    native_engine_material_slots_share_one_lowering=slots_share_one_lowering
    native_engine_material_mrt_slot=mrt_slot
    native_engine_material_env_node=env_node
    native_engine_material_basic_normal_view=basic_normal_view
    native_engine_material_rough_diffuse=rough_diffuse)
target_link_libraries(tn-native-engine-material-test PRIVATE tn_engine_shader)
if(EMSCRIPTEN)
    # ssr_rejects_inputs catches the named TN_TSL_POST_INPUT refusal, so enable Wasm EH on the test only.
    target_compile_options(tn-native-engine-material-test PRIVATE -fwasm-exceptions)
    target_link_options(tn-native-engine-material-test PRIVATE -fwasm-exceptions)
endif()
tn_native_engine_test(tn-native-engine-tonemap-test tests/native-engine/tonemap_test.cpp
    native_engine_tonemap_operators=operators)
target_link_libraries(tn-native-engine-tonemap-test PRIVATE tn_engine_shader)

tn_native_engine_test(tn-native-engine-package-test tests/native-engine/package_test.cpp
    native_engine_package_sha256=sha256
    native_engine_cooked_package_parse=load
    native_engine_cooked_package_reject=reject
    native_engine_cooked_package_first_use=first_use)
target_link_libraries(tn-native-engine-package-test PRIVATE tn_engine_assets)
# PRD-515: every format qualified or refused on this target, mobile and Wasm included.
tn_native_engine_test(tn-native-engine-decoder-matrix-test tests/native-engine/decoder_matrix_test.cpp
    native_engine_decoder_matrix=matrix)
target_link_libraries(tn-native-engine-decoder-matrix-test PRIVATE tn_engine_assets)

tn_native_engine_test(tn-native-engine-abi-test tests/native-engine/abi_test.cpp
    native_engine_gpu_bind_escape=gpu_bind_escape
    native_engine_named_read_allocates_nothing=named_read_allocates_nothing
    native_engine_abi_version=version
    native_engine_abi_handles=handles
    native_engine_abi_scriptw=scriptw
    native_engine_abi_generic=generic
    native_engine_abi_argument_position=argument_position
    native_engine_abi_scene=scene
    native_engine_abi_lifetime=lifetime
    native_engine_abi_handle_records=handle_records
    native_engine_unsupported_member=unsupported_member
    native_engine_abi_material=material
    native_engine_abi_light=light
    native_engine_abi_spot_target_in_scene=spot_target_in_scene
    native_engine_abi_hierarchy_revision=hierarchy_revision
    native_engine_abi_matrix_evaluations=matrix_evaluations
    native_engine_abi_source_guard=source_guard
    native_engine_abi_shadow_camera_in_scene=shadow_camera_in_scene
    native_engine_abi_callbacks=callbacks
    native_engine_abi_color_set=color_set
    native_engine_abi_children=children
    native_engine_join_converts_integer_parts=join_converts_integer_parts
    native_engine_struct_function_return=struct_function_return
    native_engine_authored_output=authored_output
    native_engine_starter_post_bindings=starter_post_bindings
    native_engine_post_denoise_one_lane=denoise_over_a_red_field_keeps_one_lane
    native_engine_post_copy_unwrap_smaa_direct=post_copy_unwrap_and_smaa_direct_input
    native_engine_abi_sphere_bounds_build=sphere_bounds_build_keeps_gpu_skin_eligible
    native_engine_abi_tsl_ssr_parameters=tsl_ssr_parameters
    native_engine_abi_tsl_texture_store=tsl_texture_store
    native_engine_abi_tsl_storage_texture_read=tsl_storage_texture_read
    native_engine_abi_tsl_storage_texture_3d=tsl_storage_texture_3d
    native_engine_abi_tsl_cube_texture=tsl_cube_texture
    native_engine_abi_tsl_mixed_operands=tsl_mixed_operands
    native_engine_abi_tsl_mat4_element=tsl_mat4_element
    native_engine_abi_binding_fn=binding_fn
    native_engine_abi_tsl_call=tsl_call
    native_engine_abi_tsl_mat2_scalar_order=tsl_mat2_scalar_order
    native_engine_abi_tsl_bump_map=tsl_bump_map
    native_engine_abi_tsl_normal_map=tsl_normal_map
    native_engine_abi_tsl_flat_varying=tsl_flat_varying
    native_engine_abi_vertex_position_world=vertex_position_world
    native_engine_abi_tsl_uniform_value=tsl_uniform_value
    native_engine_abi_tsl_set_uniforms=tsl_set_uniforms
    native_engine_abi_tsl_reads=tsl_reads
    native_engine_abi_tsl_statements=tsl_statements
    native_engine_abi_tsl_assign_expression_target=tsl_assign_expression_target
    native_engine_abi_tsl_varying_from_variable=tsl_varying_from_variable
    native_engine_abi_tsl_effect_parameter=tsl_effect_parameter
    native_engine_abi_mixer_time_field=mixer_time_field
    native_engine_abi_visible_field=visible_field
    native_engine_abi_layers_field=layers_field
    native_engine_abi_walk_parents=walk_parents
    native_engine_abi_property_bind=property_bind
    native_engine_abi_euler_order_field=euler_order_field
    native_engine_abi_object_addresses=object_addresses
    native_engine_abi_geometry_shapes=geometry_shapes
    native_engine_abi_typed_bytes=typed_bytes
    native_engine_abi_attribute_fields_copy=attribute_fields_copy
    native_engine_abi_attribute_update_range_merge=attribute_update_range_merge
    native_engine_abi_array_offset=array_offset
    native_engine_abi_tsl_matrix_columns=tsl_matrix_columns
    native_engine_abi_data_texture_bytes=data_texture_bytes
    native_engine_abi_compressed_texture_levels=compressed_texture_levels
    native_engine_abi_material_events=material_events
    native_engine_abi_attribute_view_writes=attribute_view_writes
    native_engine_abi_attribute_defer=attribute_defer
    native_engine_abi_material_alpha_hash=material_alpha_hash
    native_engine_abi_material_uuid=material_uuid
    native_engine_abi_matrix_walk_count=matrix_walk_count
    native_engine_abi_instanced_matrix_read=instanced_matrix_read
    native_engine_abi_hidden_rig_waits=hidden_rig_waits
    native_engine_abi_sphere_bounds=sphere_bounds
    native_engine_abi_world_positions=world_positions
    native_engine_abi_sight_field=sight_field
    native_engine_abi_fill_sprites=fill_sprites
    native_engine_abi_static_watch=static_watch
    native_engine_abi_geometry_index_null=geometry_index_null
    native_engine_abi_world_space_conversions=world_space_conversions
    native_engine_abi_projected_cull_list=projected_cull_list
    native_engine_abi_projected_cull_bands=projected_cull_bands
    native_engine_abi_projected_cull_band_animation=projected_cull_band_animation
    native_engine_abi_projected_cull_multiple_views=projected_cull_multiple_views
    native_engine_abi_bounds_in_view=bounds_in_view
    native_engine_abi_frustum_intersects_boxes=frustum_intersects_boxes
    native_engine_abi_material_witness=material_witness
    native_engine_abi_rig_lane_follows_morph_set=rig_lane_follows_morph_set
    native_engine_abi_world_records=world_records
    native_engine_abi_world_stale_entries=world_stale_entries
    native_engine_abi_projected_cull_held_restore=projected_cull_held_restore
    native_engine_abi_instanced_mesh_clone=instanced_mesh_clone
    native_engine_abi_instanced_lod_partial_partition=instanced_lod_partial_partition
    native_engine_abi_ground_snap_apply=ground_snap_apply
    native_engine_abi_ground_snap_apply_all=ground_snap_apply_all
    native_engine_abi_billboard_face=billboard_face
    native_engine_abi_reflection_sky=reflection_sky
    native_engine_abi_ground_snap_skips_unchanged_deferred_skeleton=ground_snap_skips_unchanged_deferred_skeleton_and_tracks_pose_changes
    native_engine_abi_raycaster_flat_intersections=raycaster_flat_intersections_match_standard_without_handles)
target_link_libraries(tn-native-engine-abi-test PRIVATE tn_engine_abi)

tn_native_engine_test(tn-native-engine-render-graph-test tests/native-engine/render_graph_test.cpp
    native_engine_render_graph_order=order
    native_engine_render_graph_aliasing=aliasing
    native_engine_render_graph_diagnostics=diagnostics
    native_engine_history_cut_resize=cut_resize
    native_engine_history_objects=objects
    native_engine_history_multi_render=multi_render)
target_link_libraries(tn-native-engine-render-graph-test PRIVATE tn_engine_graph)
if(NOT EMSCRIPTEN)
    add_test(NAME native_engine_traa_jitter_reference COMMAND sh -c
        "\"$1\" jitter_dump | node \"$2\"" --
        $<TARGET_FILE:tn-native-engine-render-graph-test>
        ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/traa_reference_test.mjs)
    set_tests_properties(native_engine_traa_jitter_reference PROPERTIES LABELS "native-engine")
endif()

# PRD-519: every recorded RenderCameraCull report reproduces over the native scene graph.
tn_native_engine_test(tn-native-engine-visibility-camera-cull-test tests/native-engine/visibility/camera_cull_test.cpp
    native_engine_camera_cull=camera_cull)
target_link_libraries(tn-native-engine-visibility-camera-cull-test PRIVATE tn_engine_visibility)
target_include_directories(tn-native-engine-visibility-camera-cull-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/visibility)

# PRD-519 phase 1 / PRD-518 phase 2: the render projection's batching decisions (header-only
# engine/renderer/projection/plan.h) against the real SceneRenderProjection. The test reads its JSON
# table from disk, which a Wasm test under node cannot; the header compiles the same there.
if(NOT EMSCRIPTEN)
    tn_native_engine_test(tn-native-engine-projection-plan-test tests/native-engine/projection/plan_test.cpp
        native_engine_projection_plan=plan)
    # PRD-519 box 32 names the projection-*.spec.ts verdicts beside instanced-batch.spec.ts.
    add_test(NAME native_engine_batching_eligibility_projection COMMAND tn-native-engine-projection-plan-test plan)
    set_tests_properties(native_engine_batching_eligibility_projection PROPERTIES LABELS "native-engine")
    target_link_libraries(tn-native-engine-projection-plan-test PRIVATE tn_engine_animation)
    target_include_directories(tn-native-engine-projection-plan-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
    target_compile_definitions(tn-native-engine-projection-plan-test PRIVATE
        TN_PROJECTION_REFERENCE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/projection/projection_reference.json")
endif()

# PRD-528 phase 1, PRD-521 phase 3: the fixed-step clock and the world height buffer, ported from
# packages/core/src/loop.ts, world-heightmap.ts and world.ts. PRD-521 box 38 adds the tile admission,
# LOD and collider decisions ported from packages/core/src/world-tiles.ts.
add_library(tn_engine_world STATIC src/engine/world/loop/fixed_step.cpp
    src/engine/world/terrain/heights.cpp src/engine/world/tiles/terrain_tiles.cpp
    src/engine/world/cells/world_cells.cpp
    src/engine/world/events/completion_queue.cpp
    src/engine/world/package/world_package.cpp)
tn_native_engine_target(tn_engine_world)
target_link_libraries(tn_engine_world PUBLIC tn_engine_foundation)
target_include_directories(tn_engine_world PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
tn_native_engine_test(tn-native-engine-loop-fixed-step-test tests/native-engine/loop/fixed_step_test.cpp
    native_engine_loop_fixed_step=fixed_step)
target_link_libraries(tn-native-engine-loop-fixed-step-test PRIVATE tn_engine_world)
target_include_directories(tn-native-engine-loop-fixed-step-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/loop)
tn_native_engine_test(tn-native-engine-world-heights-test tests/native-engine/world/heights_test.cpp
    native_engine_world_heights=heights)
target_link_libraries(tn-native-engine-world-heights-test PRIVATE tn_engine_world)
target_include_directories(tn-native-engine-world-heights-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/world)
# PRD-521 box 38: which tiles a follow admits under the caps, which it defers or evicts, the level
# each resident tile may show, and which tiles carry a collider body. The port owns no GPU resource;
# `native_engine_world_tiles_reference_current` keeps the committed table equal to what the core
# module produces today.
tn_native_engine_test(tn-native-engine-world-tiles-test tests/native-engine/world/world_tiles_test.cpp
    native_engine_world_tiles=world_tiles)
target_link_libraries(tn-native-engine-world-tiles-test PRIVATE tn_engine_world)
target_include_directories(tn-native-engine-world-tiles-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/world)
# PRD-521 box 37: residency, bounded admission, chunk groups and chain LOD decisions.
# The test reads its JSON table from disk, which a Wasm test under node cannot; the library still
# builds for Wasm.
find_program(TN_WORLD_NODE_EXECUTABLE node)
if(NOT EMSCRIPTEN)
    tn_native_engine_test(tn-native-engine-world-cells-test tests/native-engine/world/world_cells_test.cpp
        native_engine_world_cells=world_cells native_engine_admission_budget=admission_budget)
    target_link_libraries(tn-native-engine-world-cells-test PRIVATE tn_engine_world tn_engine_assets)
    target_compile_definitions(tn-native-engine-world-cells-test PRIVATE
        TN_WORLD_CELLS_REFERENCE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/world/world_cells_reference.json")
    if(MSVC)
        target_link_options(tn-native-engine-world-cells-test PRIVATE "/MAP:$<TARGET_FILE_DIR:tn-native-engine-world-cells-test>/tn-native-engine-world-cells-test.map")
    endif()
    # Inspect the real CPU world fixture and its static native closure: no JS engine, no web view.
    # The inspector reads the binary's bytes and symbols through --binary; it never launches it, so
    # the coverage lane runs it for correctness without expecting an execution profile.
    if(TN_WORLD_NODE_EXECUTABLE)
        add_test(NAME native_engine_strict_artifact_inspect
            COMMAND ${TN_WORLD_NODE_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/scripts/inspect-js-free.mjs
                --binary $<TARGET_FILE:tn-native-engine-world-cells-test> --native-world)
        set_tests_properties(native_engine_strict_artifact_inspect PROPERTIES
            LABELS "native-engine;coverage-inspection")
    endif()
endif()
# PRD-521 phase 1: the ported world.json validator and cellPlacements against world-package.ts.
tn_native_engine_test(tn-native-engine-world-package-test tests/native-engine/world/world_package_test.cpp
    native_engine_world_package=world_package)
target_link_libraries(tn-native-engine-world-package-test PRIVATE tn_engine_world)
target_include_directories(tn-native-engine-world-package-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/world)
# PRD-520 phase 1: completions from worker threads, drained on the game thread; also under TSan
# (TN_ENGINE_TSAN). Emscripten builds the queue but has no threads to post from here.
if(NOT EMSCRIPTEN)
    find_package(Threads REQUIRED)
    tn_native_engine_test(tn-native-engine-event-queue-test tests/native-engine/world/event_queue_test.cpp
        native_engine_event_queue=event_queue native_engine_event_queue_teardown=teardown)
    target_link_libraries(tn-native-engine-event-queue-test PRIVATE tn_engine_world Threads::Threads)
endif()

# PRD-524 phase 1: the recorded page requests, allocations, evictions and invalidations reproduce
# over the native port.
tn_native_engine_test(tn-native-engine-vsm-test tests/native-engine/vsm/vsm_pages_test.cpp
    native_engine_vsm_pages=pages
    native_engine_vsm_invalidation=invalidation
    native_engine_vsm_eviction_allocation=eviction_allocation)
target_link_libraries(tn-native-engine-vsm-test PRIVATE tn_engine_vsm)
target_include_directories(tn-native-engine-vsm-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/vsm)
tn_native_engine_test(tn-native-engine-vsm-atlas-test tests/native-engine/vsm/vsm_atlas_test.cpp
    native_engine_vsm_atlas=atlas
    native_engine_vsm_initialized=initialized
    native_engine_vsm_selection_follows_centre=selection_follows_centre
    native_engine_vsm_pan_keeps_pages=pan_keeps_pages
    native_engine_vsm_continuous_invalidation=continuous_invalidation
    native_engine_vsm_sampling=sampling
    native_engine_vsm_ground_window=ground_window
    native_engine_vsm_lod_rung=lod_rung
    native_engine_vsm_packing=packing
    native_engine_vsm_map_sizes=map_sizes
    native_engine_vsm_caster_plan=caster_plan
    native_engine_vsm_batched_depth_skips_vsm_page_clip_attr=vsm_batched_depth_skips_vsm_page_clip_attr
    native_engine_vsm_batched_depth_clips_in_hardware=vsm_batched_depth_clips_in_hardware)
target_link_libraries(tn-native-engine-vsm-atlas-test PRIVATE tn_engine_vsm tn_engine_shader tn_engine_bindings)

# The header compiles as strict C11 and a C program links against the ABI.
add_executable(tn-native-engine-abi-c11 EXCLUDE_FROM_ALL tests/native-engine/abi_c11.c)
target_link_libraries(tn-native-engine-abi-c11 PRIVATE tn_engine_abi)
tn_native_engine_target(tn-native-engine-abi-c11)
set_target_properties(tn-native-engine-abi-c11 PROPERTIES C_STANDARD 11 C_STANDARD_REQUIRED ON C_EXTENSIONS OFF
    LINKER_LANGUAGE CXX)
if(NOT MSVC)
    target_compile_options(tn-native-engine-abi-c11 PRIVATE -Wall -Wextra -Werror -pedantic)
endif()
add_test(NAME native_engine_abi_c11 COMMAND tn-native-engine-abi-c11)
set_tests_properties(native_engine_abi_c11 PROPERTIES LABELS "native-engine")
set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-abi-c11)

# PRD-530: the artifact identity manifest, its checks and the tool a packager runs.
tn_native_engine_test(tn-native-engine-identity-test tests/native-engine/identity_test.cpp
    native_engine_artifact_identity=identity)
target_link_libraries(tn-native-engine-identity-test PRIVATE tn_engine_abi)
add_executable(tn-native-engine-identity EXCLUDE_FROM_ALL tests/native-engine/identity_tool.cpp)
target_link_libraries(tn-native-engine-identity PRIVATE tn_engine_abi)
tn_native_engine_target(tn-native-engine-identity)
set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-identity)

# PRD-510 phase 2: the native TSL builder's corpus (src/engine/shader/tsl/tsl.h), compared graph for
# graph with the pinned three's TSL node trees by differential.mjs --suite tsl-ir. Two authoring
# routes reach the same IR: the builder directly, and the lazy shader graph lowered through it.
# The differential runs the host-built binary under node, so an Emscripten build has no case.
add_executable(tn-native-engine-tsl-corpus EXCLUDE_FROM_ALL tests/native-engine/tsl-corpus/tsl_corpus.cpp)
tn_native_engine_target(tn-native-engine-tsl-corpus)
target_link_libraries(tn-native-engine-tsl-corpus PRIVATE tn_engine_shader)
add_executable(tn-native-engine-tsl-graph EXCLUDE_FROM_ALL tests/native-engine/tsl-corpus/graph_corpus.cpp)
tn_native_engine_target(tn-native-engine-tsl-graph)
target_link_libraries(tn-native-engine-tsl-graph PRIVATE tn_engine_shader)
set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-tsl-corpus tn-native-engine-tsl-graph)
if(NOT EMSCRIPTEN)
    find_program(TN_NODE_EXECUTABLE node)
    if(TN_NODE_EXECUTABLE)
        foreach(corpus_pair "tsl_ir:tn-native-engine-tsl-corpus" "tsl_graph:tn-native-engine-tsl-graph")
            string(REPLACE ":" ";" corpus_pair "${corpus_pair}")
            list(GET corpus_pair 0 corpus_name)
            list(GET corpus_pair 1 corpus_target)
            add_test(NAME native_engine_${corpus_name}
                COMMAND ${TN_NODE_EXECUTABLE} tests/native-engine/differential.mjs --suite tsl-ir
                    --native $<TARGET_FILE:${corpus_target}>
                WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR})
            set_tests_properties(native_engine_${corpus_name} PROPERTIES LABELS "native-engine")
        endforeach()
        unset(corpus_pair)
    else()
        message(WARNING "node not found: native_engine_tsl_ir and native_engine_tsl_graph are not registered")
    endif()
endif()

# The shader corpus as WGSL files, judged by the offline validators when this machine has them:
# Tint (the Dawn release in third_party, or PATH) and naga. shader_emit_test.cpp, which needs a GPU
# context, joins with the renderer.
add_executable(tn-native-engine-shader-corpus-dump EXCLUDE_FROM_ALL tests/native-engine/shader_corpus_dump.cpp)
target_link_libraries(tn-native-engine-shader-corpus-dump PRIVATE tn_engine_shader)
target_include_directories(tn-native-engine-shader-corpus-dump PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine)
tn_native_engine_target(tn-native-engine-shader-corpus-dump)
set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-shader-corpus-dump)
if(NOT EMSCRIPTEN)
    file(GLOB TN_TINT_CANDIDATES "${CMAKE_CURRENT_SOURCE_DIR}/third_party/dawn/*/bin/tint")
    find_program(TN_TINT_EXECUTABLE tint)
    if(NOT TN_TINT_EXECUTABLE AND TN_TINT_CANDIDATES)
        list(GET TN_TINT_CANDIDATES 0 TN_TINT_EXECUTABLE)
    endif()
    find_program(TN_NAGA_EXECUTABLE naga)
    if(TN_NAGA_EXECUTABLE)
        # The emitter writes `diagnostic(off, ...)`, which naga parses from 24 on (wgpu-native 25 ships it).
        execute_process(COMMAND ${TN_NAGA_EXECUTABLE} --version OUTPUT_VARIABLE TN_NAGA_VERSION OUTPUT_STRIP_TRAILING_WHITESPACE)
        string(REGEX MATCH "[0-9]+\\.[0-9]+(\\.[0-9]+)?" TN_NAGA_VERSION "${TN_NAGA_VERSION}")
        if(TN_NAGA_VERSION VERSION_LESS 24)
            message(STATUS "naga ${TN_NAGA_VERSION} is older than 24: native_engine_shader_corpus_naga is not registered")
            unset(TN_NAGA_EXECUTABLE CACHE)
        endif()
    endif()
    foreach(validator tint naga)
        string(TOUPPER ${validator} validator_upper)
        if(TN_${validator_upper}_EXECUTABLE)
            add_test(NAME native_engine_shader_corpus_${validator}
                COMMAND sh -c "mkdir -p \"$3\" && \"$1\" \"$3\" && for f in \"$3\"/*.wgsl; do \"$2\" \"$f\" > /dev/null || exit 1; done" --
                    $<TARGET_FILE:tn-native-engine-shader-corpus-dump> ${TN_${validator_upper}_EXECUTABLE}
                    ${CMAKE_CURRENT_BINARY_DIR}/wgsl-corpus-${validator})
            set_tests_properties(native_engine_shader_corpus_${validator} PROPERTIES LABELS "native-engine")
        else()
            message(STATUS "${validator} not found: native_engine_shader_corpus_${validator} is not registered")
        endif()
    endforeach()
endif()

tn_native_engine_test(tn-native-engine-handles-test tests/native-engine/handles_test.cpp
    native_engine_handles_generation=generation
    native_engine_handles_identity=identity)

tn_native_engine_test(tn-native-engine-buffers-test tests/native-engine/buffers_test.cpp
    native_engine_buffers_range=range
    native_engine_buffers_lease=lease
    native_engine_buffers_views=views
    native_engine_buffer_view_regrowth=view_regrowth
    native_engine_buffers_writes=writes
    native_engine_buffers_item_writes=item_writes
    native_engine_buffers_deferred=deferred
    native_engine_buffers_lazy_zero=lazy_zero)

tn_native_engine_test(tn-native-engine-lifetime-test tests/native-engine/lifetime_test.cpp
    native_engine_lifetime_detach=detach
    native_engine_lifetime_shared=shared
    native_engine_lifetime_cycles=cycles
    native_engine_lifetime_callback_cycle=callback_cycle
    native_engine_lifetime_soak=soak
    native_engine_reclaim_single_thread=single_thread)

tn_native_engine_test(tn-native-engine-members-test tests/native-engine/members_test.cpp
    native_engine_alias_identity=identity
    native_engine_alias_growth=growth)

# PRD-508 phase 3: the geometry edges a JS caller reaches that no fixture states.
tn_native_engine_test(tn-native-engine-geometry-edges-test tests/native-engine/geometry_edges_test.cpp
    native_engine_geometry_reads_leave_writes=reads_leave_writes
    native_engine_geometry_merge_from=merge_from
    native_engine_geometry_from_doubles=from_doubles_matches_set_raw
    native_engine_geometry_float_items=float_items_match_elements
    native_engine_geometry_js_numbers=js_numbers
    native_engine_geometry_typed_writes=typed_writes
    native_engine_geometry_normalized=normalized
    native_engine_geometry_out_of_range=out_of_range
    native_engine_geometry_nan_bounds=nan_bounds
    native_engine_geometry_plain_bounds=plain_bounds)
target_link_libraries(tn-native-engine-geometry-edges-test PRIVATE tn_engine_scene)

# PRD-525: probe placement and the bounded incremental update schedule as pure CPU functions, ported
# from packages/core/src/render/probe-volume.ts. It links CPU math and cooked assets and owns no GPU
# resource; `native_engine_probes_reference_current` keeps the committed table equal to what the core
# module produces today. The shader case reports a refused graph by exception, which the Wasm core is
# not built for, so the probe tests are native only (the library itself builds for Wasm).
if(NOT EMSCRIPTEN)
    tn_native_engine_test(tn-native-engine-probe-schedule-test tests/native-engine/probes/probe_schedule_test.cpp
        native_engine_probe_schedule=schedule
        native_engine_probe_budget=budget)
    target_link_libraries(tn-native-engine-probe-schedule-test PRIVATE tn_engine_probes)
    target_include_directories(tn-native-engine-probe-schedule-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/probes)
    tn_native_engine_test(tn-native-engine-probe-volume-test tests/native-engine/probes/probe_volume_test.cpp
        native_engine_probe_projection=projection native_engine_probe_atlas=sampling
        native_engine_probe_convergence=bake native_engine_probe_cooked=cooked
        native_engine_probe_shader=shader native_engine_probe_async=async)
    target_link_libraries(tn-native-engine-probe-volume-test PRIVATE tn_engine_probes tn_engine_shader)
endif()

# PRD-508 phase 1: hierarchy, re-parenting, events and member identity.
tn_native_engine_test(tn-native-engine-scene-test tests/native-engine/scene_hierarchy_test.cpp
    native_engine_scene_debug_counts=debug_scene_counts
    native_engine_scene_hierarchy=hierarchy
    native_engine_scene_alias=alias
    native_engine_scene_revision=revision
    native_engine_scene_resting_batches_keep_their_revision=resting_batches_keep_their_revision
    native_engine_scene_hierarchy_upstream=upstream
    native_engine_scene_rotation_sync=rotation_sync
    native_engine_scene_teardown=teardown
    native_engine_scene_batched_mesh=batched_mesh
    native_engine_scene_transform_layout=transform_layout
    native_engine_scene_concurrent_ids=concurrent_ids
    native_engine_scene_transform_lease=transform_lease
    native_engine_scene_raw_writes=raw_writes
    native_engine_scene_needs_update_setter=needs_update_setter
    native_engine_scene_pruned_walk=pruned_walk
    native_engine_scene_unlinked_destruction=unlinked_destruction)
# The alias case drives the fixture driver's Store as well, which is the other implementor of it.
target_link_libraries(tn-native-engine-scene-test PRIVATE tn_engine_scene tn_fixture_driver)

# PRD-501: the ported V8 fdlibm answers V8's own bits, so a platform libm one bit off fails here.
tn_native_engine_test(tn-native-engine-ieee754-test tests/native-engine/ieee754_test.cpp
    native_engine_ieee754=bits)

# The engine's binding registry for the math and scene classes: one model the fixture driver (and,
# from slice 3, the C ABI) share.
# PRD-519 discrete LOD selection, and PRD-898 J3's instanced sort that the bindings call (web and native).
add_library(tn_engine_lod STATIC src/engine/renderer/lod/model_lod.cpp src/engine/renderer/lod/instanced_lod.cpp)
tn_native_engine_target(tn_engine_lod)
target_link_libraries(tn_engine_lod PUBLIC tn_engine_scene)
target_include_directories(tn_engine_lod PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
add_library(tn_engine_bindings STATIC src/engine/abi/bindings_math.cpp src/engine/abi/bindings_mathutils.cpp
    src/engine/abi/bindings_scene.cpp src/engine/abi/bindings_geometry.cpp src/engine/abi/bindings_material.cpp)
tn_native_engine_target(tn_engine_bindings)
target_link_libraries(tn_engine_bindings PUBLIC tn_engine_vsm)
target_link_libraries(tn_engine_bindings PUBLIC tn_engine_foundation tn_engine_scene tn_engine_animation tn_engine_lod)
if(TARGET tn_engine_gltf AND TARGET tn_engine_basisu)
    target_link_libraries(tn_engine_bindings PRIVATE tn_engine_gltf)
    target_compile_definitions(tn_engine_bindings PRIVATE TN_GLTF_MIP_STREAMING=1)
endif()
if(EMSCRIPTEN)
    # Bindings and graph lowering report refusals by exception; the ABI/host catches them.
    # Both sides need Wasm exception handling.
    target_compile_options(tn_engine_shader PUBLIC -fwasm-exceptions)
    target_link_options(tn_engine_shader PUBLIC -fwasm-exceptions)
    target_compile_options(tn_engine_bindings PUBLIC -fwasm-exceptions)
    target_link_options(tn_engine_bindings PUBLIC -fwasm-exceptions)
    # Keep the expanded binding registry within LIMITS.webEngineBytes. Optimize the Wasm
    # binding wrappers for size while the underlying scene and math implementations keep -O3.
    set_source_files_properties(src/engine/abi/bindings_geometry.cpp src/engine/abi/bindings_material.cpp
        src/engine/abi/bindings_scene.cpp src/engine/abi/bindings_math.cpp
        src/engine/abi/tsl_call.cpp PROPERTIES COMPILE_OPTIONS "-Oz")
endif()

# PRD-531 phase 1: the registry printed as JSON, the truth of what is natively implemented and
# bound. `--check` compares the output with the committed catalog snapshot and fails on drift.
add_executable(tn-native-engine-registry-dump EXCLUDE_FROM_ALL tests/native-engine/registry_dump.cpp)
target_link_libraries(tn-native-engine-registry-dump PRIVATE tn_engine_bindings)
target_include_directories(tn-native-engine-registry-dump PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine)
tn_native_engine_target(tn-native-engine-registry-dump)
set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-registry-dump)
if(NOT EMSCRIPTEN)
    add_test(NAME native_engine_registry_snapshot
        COMMAND tn-native-engine-registry-dump --check
            ${CMAKE_CURRENT_SOURCE_DIR}/../three-native/api/native-registry.json)
    set_tests_properties(native_engine_registry_snapshot PROPERTIES LABELS "native-engine")
endif()

# PRD-516: three's animation system, starting with its interpolants.
tn_native_engine_test(tn-native-engine-animation-interpolants-test tests/native-engine/animation/interpolants_test.cpp
    native_engine_animation_interpolants=interpolants)
target_link_libraries(tn-native-engine-animation-interpolants-test PRIVATE tn_engine_animation)
target_include_directories(tn-native-engine-animation-interpolants-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/animation)
tn_native_engine_test(tn-native-engine-animation-binding-test tests/native-engine/animation/property_binding_test.cpp
    native_engine_animation_binding_parse=parse native_engine_animation_binding=binding
    native_engine_animation_binding_released=released native_engine_animation_binding_uuid=by_uuid)
target_link_libraries(tn-native-engine-animation-binding-test PRIVATE tn_engine_animation)
target_include_directories(tn-native-engine-animation-binding-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/animation)
tn_native_engine_test(tn-native-engine-animation-mixer-test tests/native-engine/animation/mixer_test.cpp
    native_engine_animation_mixer=mixer native_engine_animation_events=events
    native_engine_animation_track_hot_fields=track_hot_fields
    native_engine_animation_evaluate_then_flush_events=evaluate_then_flush_events)
target_link_libraries(tn-native-engine-animation-mixer-test PRIVATE tn_engine_animation)
target_include_directories(tn-native-engine-animation-mixer-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/animation)
if(TN_ACL_FOUND)
    # The cook's encoder source, compiled here, so the clips under test are the ones it writes.
    tn_native_engine_test(tn-native-engine-animation-packed-test tests/native-engine/animation/packed_clip_test.cpp
        native_engine_animation_packed_pose=pose native_engine_animation_packed_mixer=mixer
        native_engine_animation_packed_rest=rest native_engine_animation_packed_edit=edit native_engine_animation_packed_shared=shared_property
        native_engine_animation_packed_cloned=cloned_track
        native_engine_animation_packed_corrupt=corrupt native_engine_animation_packed_gltf=gltf)
    target_sources(tn-native-engine-animation-packed-test PRIVATE
        ${CMAKE_CURRENT_SOURCE_DIR}/../assets/scripts/acl-codec.cpp)
    target_link_libraries(tn-native-engine-animation-packed-test PRIVATE tn_engine_animation)
    target_include_directories(tn-native-engine-animation-packed-test SYSTEM PRIVATE ${TN_ACL_INCLUDES})
    target_compile_definitions(tn-native-engine-animation-packed-test PRIVATE TN_ACL_ENCODER=1)
    if(TARGET tn_engine_gltf)
        target_link_libraries(tn-native-engine-animation-packed-test PRIVATE tn_engine_gltf)
    endif()
endif()
if(EMSCRIPTEN)
    # cpuTiming verifies that a listener exception unwinds through mixer.update() and is caught by
    # the test. The engine itself does not throw, so enable Wasm EH on the test executable only.
    target_compile_options(tn-native-engine-animation-mixer-test PRIVATE -fwasm-exceptions)
    target_link_options(tn-native-engine-animation-mixer-test PRIVATE -fwasm-exceptions)
endif()
# PRD-828: one call a frame advances every rig (weights, stride rate, one mixer step each).
tn_native_engine_test(tn-native-engine-animation-tick-batch-test tests/native-engine/animation/tick_batch_test.cpp
    native_engine_animation_tick_batch=tick_batch
    native_engine_animation_pose_mixers=pose_mixers
    native_engine_animation_tick_batch_parallel=tick_batch_parallel
    native_engine_animation_tick_micros_counted=animation_tick_micros_counted)
# PRD-875 Phase 1: the counter's case drives the real `tn_anim_tick`, which lives in tn_engine_abi.
target_link_libraries(tn-native-engine-animation-tick-batch-test PRIVATE tn_engine_animation tn_engine_abi)
target_include_directories(tn-native-engine-animation-tick-batch-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/animation)
# PRD-877 phase 2: the engine blends and restores a body's poses without leaving C++.
tn_native_engine_test(tn-native-engine-scene-pose-history-test tests/native-engine/scene/pose_history_test.cpp
    native_engine_physics_pose_history=pose_history)
target_link_libraries(tn-native-engine-scene-pose-history-test PRIVATE tn_engine_scene)
target_include_directories(tn-native-engine-scene-pose-history-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/scene)
# PRD-517: property tracks on materials, lights, cameras and visibility.
tn_native_engine_test(tn-native-engine-animation-property-tracks-test tests/native-engine/animation/property_tracks_test.cpp
    native_engine_animation_property_tracks=property_tracks)
target_link_libraries(tn-native-engine-animation-property-tracks-test PRIVATE tn_engine_animation)
target_include_directories(tn-native-engine-animation-property-tracks-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/animation)
tn_native_engine_test(tn-native-engine-animation-schedule-test tests/native-engine/animation/schedule_test.cpp
    native_engine_animation_explicit_update=explicit_update)
target_link_libraries(tn-native-engine-animation-schedule-test PRIVATE tn_engine_animation)

# PRD-518 phase 1: the recorded Bone/Skeleton poses reproduce over the native port.
tn_native_engine_test(tn-native-engine-animation-skeleton-test tests/native-engine/animation/skeleton_test.cpp
    native_engine_skeleton_pose=skeleton_pose
    native_engine_skeleton_clone_bounds=clone_bounds
    native_engine_skeleton_clone_lights=clone_lights
    native_engine_skeleton_pose_version=pose_version
    native_engine_skeleton_bone_liveness=bone_liveness)
target_link_libraries(tn-native-engine-animation-skeleton-test PRIVATE tn_engine_animation)
target_include_directories(tn-native-engine-animation-skeleton-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/animation)
# PRD-518 phases 2-3: the recorded SkinnedBatch CPU state reproduces over the native palette.
tn_native_engine_test(tn-native-engine-animation-skinned-palette-test tests/native-engine/animation/skinned_palette_test.cpp
    native_engine_skinned_slot_reuse=slot_reuse
    native_engine_skinned_pose_history=pose_history
    native_engine_skinned_update_frequency=update_frequency
    native_engine_skinned_relative_slot_keeps_an_unchanged_pose=relative_slot_keeps_an_unchanged_pose)
target_link_libraries(tn-native-engine-animation-skinned-palette-test PRIVATE tn_engine_animation tn_engine_shader)
target_include_directories(tn-native-engine-animation-skinned-palette-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/animation)

# PRD-531 raycasting and LOD: real three, binary64 oracle tables (CPU only).
if(NOT EMSCRIPTEN)
    tn_native_engine_test(tn-native-engine-raycast-test tests/native-engine/scene/raycast_test.cpp
        native_engine_raycaster=raycaster native_engine_lod=lod
        native_engine_raycast_nextafter_bounds=nextafter_bounds
        native_engine_raycast_subtree_bvh_invalidation=subtree_bvh_invalidation)
    target_link_libraries(tn-native-engine-raycast-test PRIVATE tn_engine_scene)
    target_compile_definitions(tn-native-engine-raycast-test PRIVATE
        TN_RAYCASTER_REFERENCE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/scene/raycaster_reference.json"
        TN_LOD_REFERENCE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/scene/lod_reference.json")
    find_program(TN_RAYCAST_NODE node REQUIRED)
    foreach(kind raycaster lod)
        add_test(NAME native_engine_${kind}_reference_current
            COMMAND ${TN_RAYCAST_NODE} --import tsx
                packages/runtime-native/tests/native-engine/scene/raycast-reference.ts --check --${kind}
            WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/../..)
        set_tests_properties(native_engine_${kind}_reference_current PROPERTIES LABELS "native-engine")
    endforeach()
endif()

# PRD-508 phase 2: the native OrthographicCamera's projection matrix and its inverse, bit-for-bit
# against the pinned three (ortho_projection_reference.json): zoom, asymmetric frusta, view offsets,
# both renderer coordinate systems and reversed depth. The test reads its table from disk, which a
# Wasm test under node cannot; the camera itself compiles the same there.
if(NOT EMSCRIPTEN)
    tn_native_engine_test(tn-native-engine-ortho-projection-test tests/native-engine/projection/ortho_projection_test.cpp
        native_engine_ortho_projection=ortho_projection)
    target_link_libraries(tn-native-engine-ortho-projection-test PRIVATE tn_engine_scene)
    target_compile_definitions(tn-native-engine-ortho-projection-test PRIVATE
        TN_ORTHO_PROJECTION_REFERENCE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/projection/ortho_projection_reference.json")
endif()

# PRD-531: three's `MathUtils` functions and the constants the minimal template imports, bit-exact
# against the pinned three (mathutils_reference.json). The test drives the binding registry, so it
# proves the bound surface, and reads its table from disk, which a Wasm test under node cannot.
if(NOT EMSCRIPTEN)
    tn_native_engine_test(tn-native-engine-mathutils-test tests/native-engine/mathutils/mathutils_test.cpp
        native_engine_mathutils=mathutils)
    target_link_libraries(tn-native-engine-mathutils-test PRIVATE tn_engine_bindings)
    target_include_directories(tn-native-engine-mathutils-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
    target_compile_definitions(tn-native-engine-mathutils-test PRIVATE
        TN_MATHUTILS_REFERENCE="${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/mathutils/mathutils_reference.json")
endif()

# PRD-519 phase 2: frozen static subtrees, against packages/core/src/static-transform.ts.
tn_native_engine_test(tn-native-engine-static-transform-test tests/native-engine/scene/static_transform_test.cpp
    native_engine_static_transform=static_transform)
target_link_libraries(tn-native-engine-static-transform-test PRIVATE tn_engine_scene)
target_include_directories(tn-native-engine-static-transform-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/scene)

# PRD-752 phase 4: the job pool runs each item once, and the matrix walk on it is the one-thread walk, bit for bit.
tn_native_engine_test(tn-native-engine-job-pool-test tests/native-engine/scene/job_pool_test.cpp
    native_engine_job_pool=for_each_once
    native_engine_job_pool_item_failure=item_failure_reaches_the_caller
    native_engine_job_pool_dispatch_floor=dispatch_floor
    native_engine_job_pool_workers_cover_the_machine=workers_cover_the_machine
    native_engine_job_pool_fails_closed=pool_fails_closed_when_no_worker_starts
    native_engine_matrix_walk_jobs=matrix_walk_jobs
    native_engine_concurrent_quaternion_writes=concurrent_quaternion_writes
    native_engine_matrix_walk_threshold=matrix_walk_threshold
    native_engine_job_pool_starts_on_need=pool_starts_on_need
    native_engine_job_pool_is_always_on=pool_is_always_on)
target_link_libraries(tn-native-engine-job-pool-test PRIVATE tn_engine_scene)

# The engine's JSON reader and writer (header-only), against JSON.parse, JSON.stringify and
# Number::toString.
tn_native_engine_test(tn-native-engine-json-test tests/native-engine/json/json_test.cpp
    native_engine_json=corpus native_engine_json_limits=limits)
target_include_directories(tn-native-engine-json-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src
    ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/json)

# PRD-529 phase 1: the playtest device protocol on the native engine.
add_library(tn_engine_inspect STATIC src/engine/inspect/endpoint.cpp)
tn_native_engine_target(tn_engine_inspect)
target_link_libraries(tn_engine_inspect PUBLIC tn_engine_scene)
target_include_directories(tn_engine_inspect PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
tn_native_engine_test(tn-native-engine-inspect-test tests/native-engine/inspect/inspect_test.cpp
    native_engine_inspect_protocol=protocol native_engine_inspect_input_tick=input_tick
    native_engine_inspect_render_only=render_only)
target_link_libraries(tn-native-engine-inspect-test PRIVATE tn_engine_inspect tn_engine_world)
target_include_directories(tn-native-engine-inspect-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine/inspect)

# The native side of the differential fixture runner (PRD-498): run-native.ts spawns the driver.
add_library(tn_fixture_driver STATIC tests/native-engine/fixture/driver.cpp)
tn_native_engine_target(tn_fixture_driver)
target_include_directories(tn_fixture_driver PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/tests/native-engine)
if(TARGET tn_engine_gltf)
    # The `gltf` fixture op loads a repository file through the native loader.
    target_link_libraries(tn_fixture_driver PUBLIC tn_engine_gltf)
    target_compile_definitions(tn_fixture_driver PRIVATE TN_FIXTURE_GLTF=1)
endif()
target_link_libraries(tn_fixture_driver PUBLIC tn_engine_foundation tn_engine_bindings)
if(EMSCRIPTEN)
    # The driver (a test tool) reports unsupported fixtures by exception; engine code never throws.
    target_compile_options(tn_fixture_driver PUBLIC -fwasm-exceptions)
    target_link_options(tn_fixture_driver PUBLIC -fwasm-exceptions)
endif()
add_executable(tn-native-engine-fixture-driver tests/native-engine/fixture/main.cpp)
target_link_libraries(tn-native-engine-fixture-driver PRIVATE tn_fixture_driver)
tn_native_engine_target(tn-native-engine-fixture-driver)
# The differential ctests run it, so every test aggregate rebuilds it.
set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-fixture-driver)
tn_native_engine_test(tn-native-engine-fixture-protocol-test tests/native-engine/fixture_driver_test.cpp
    native_engine_fixture_protocol=protocol native_engine_fixture_node_materials=node_materials
    native_engine_fixture_light_targets=light_targets)
target_link_libraries(tn-native-engine-fixture-protocol-test PRIVATE tn_fixture_driver)

# PRD-501 phases 1 and 2 and PRD-508 phase 2: the ported math and scene classes against the pinned
# three, one ctest per fixture prefix. Each case is the differential runner over its prefix and the
# host driver; a mismatch and a blocked row both fail it, because a row nobody ran is a row nobody
# proved. Emscripten needs node and the host-built driver, which an Emscripten build has neither of.
if(NOT EMSCRIPTEN)
    find_program(TN_PNPM_EXECUTABLE pnpm)
    if(TN_PNPM_EXECUTABLE)
        foreach(math_case "math_core:math-core-*" "math_edges:math-edges-*" "math_euler:math-euler-*" "math_primitives:math-primitives-*" "math_array:math-array-*" "scene_transforms:scene-transforms-*" "scene_cameras:scene-cameras-*" "scene_object_bounds:scene-object-bounds-*" "geometry:geometry-*" "geometry_derived:geometry-derived-*" "material_props:materials-props-*" "light_props:lights-props-*")
            string(REPLACE ":" ";" math_pair "${math_case}")
            list(GET math_pair 0 math_name)
            list(GET math_pair 1 math_glob)
            add_test(NAME native_engine_${math_name}
                COMMAND ${TN_PNPM_EXECUTABLE} --filter @threenative/three-native exec tsx
                    tests/compatibility/run-native.ts
                    --driver $<TARGET_FILE:tn-native-engine-fixture-driver>
                    --only "${math_glob}"
                    --out ${CMAKE_CURRENT_BINARY_DIR}/${math_name}.json)
            set_tests_properties(native_engine_${math_name} PROPERTIES LABELS "native-engine")
        endforeach()
        # Each committed table is what the pinned three (or the core module it mirrors) produces today.
        foreach(reference
                "animation_reference_current:packages/three-native/tests/animation/animation-reference.ts"
                "static_transform_reference_current:packages/runtime-native/tests/native-engine/scene/static-transform-reference.ts"
                "ortho_projection_reference_current:packages/runtime-native/tests/native-engine/projection/ortho_projection-reference.ts"
                "mathutils_reference_current:packages/runtime-native/tests/native-engine/mathutils/mathutils-reference.ts"
                "skeleton_reference_current:packages/runtime-native/tests/native-engine/animation/skeleton-reference.ts"
                "skinned_palette_reference_current:packages/runtime-native/tests/native-engine/animation/skinned-palette-reference.ts"
                "json_reference_current:packages/runtime-native/tests/native-engine/json/json-reference.ts"
                "inspect_methods_current:packages/runtime-native/tests/native-engine/inspect/protocol-methods.ts"
                "projection_plan_reference_current:packages/runtime-native/tests/native-engine/projection/projection-reference.ts"
                "camera_cull_reference_current:packages/runtime-native/tests/native-engine/visibility/camera-cull-reference.ts"
                "world_heights_reference_current:packages/runtime-native/tests/native-engine/world/heights-reference.ts"
                "world_package_reference_current:packages/runtime-native/tests/native-engine/world/world-package-reference.ts"
                "vsm_reference_current:packages/runtime-native/tests/native-engine/vsm/vsm-reference.ts"
                "probes_reference_current:packages/runtime-native/tests/native-engine/probes/probes-reference.ts"
                "loop_reference_current:packages/runtime-native/tests/native-engine/loop/loop-reference.ts"
                "world_tiles_reference_current:packages/runtime-native/tests/native-engine/world/world-tiles-reference.ts")
            string(REPLACE ":" ";" reference_pair "${reference}")
            list(GET reference_pair 0 reference_name)
            list(GET reference_pair 1 reference_script)
            add_test(NAME native_engine_${reference_name}
                COMMAND ${TN_PNPM_EXECUTABLE} --workspace-root exec tsx ${reference_script} --check
                WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/../..)
            set_tests_properties(native_engine_${reference_name} PROPERTIES LABELS "native-engine")
        endforeach()
        unset(math_case)
        unset(math_pair)
        unset(reference)
        unset(reference_pair)
    else()
        message(WARNING "pnpm not found: the native_engine_math_* and native_engine_scene_* fixture cases are not registered")
    endif()
endif()

if(EMSCRIPTEN)
    # The C ABI as a module for the browser-JS back end (PRD-532); it runs under node as well.
    add_executable(tn-native-engine-abi-module EXCLUDE_FROM_ALL tests/native-engine/wasm/abi_module.cpp)
    target_link_libraries(tn-native-engine-abi-module PRIVATE tn_engine_abi)
    tn_native_engine_target(tn-native-engine-abi-module)
    target_link_options(tn-native-engine-abi-module PRIVATE --no-entry -sMODULARIZE=1 -sEXPORT_NAME=createTnAbi
        -sENVIRONMENT=node,web -sALLOW_MEMORY_GROWTH=1 -sALLOW_TABLE_GROWTH=1
        "-sEXPORTED_FUNCTIONS=_tn_engine_version,_tn_context_create,_tn_context_destroy,_tn_type_id,_tn_object_release,_tn_object_engine_references,_tn_object_sole_holders,_tn_object_drawn_under,_tn_ownership_epoch,_tn_construct,_tn_invoke,_tn_update_matrix,_tn_get,_tn_set,_tn_get_numbered,_tn_set_numbered,_tn_invoke_numbered,_tn_memory,_tn_memory_changed,_tn_memory_claims,_tn_column,_tn_set_callback,_tn_diagnostic_release,_tnw_attribute_view,_tnw_attribute_view_release,_tnw_attribute_defer,_tnw_fire_before_render,_tnw_sweep_trace,_tnw_tsl_dump,_tn_tsl_call,_tn_tsl_release,_tn_tsl_set,_tn_tsl_set_uniform,_tn_tsl_set_uniforms,_tn_tsl_reads,_tn_tsl_effect_parameter,_tn_anim_tick,_tn_anim_pose,_malloc,_free"
        "-sEXPORTED_RUNTIME_METHODS=wasmMemory,HEAPU8,HEAPU32,HEAPF64,UTF8ToString,stringToUTF8,lengthBytesUTF8,addFunction")
    target_include_directories(tn-native-engine-abi-module PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
    set_property(GLOBAL APPEND PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS tn-native-engine-abi-module)
    find_program(TN_PNPM_EXECUTABLE pnpm)
    if(TN_PNPM_EXECUTABLE)
        # The browser-JS back end over the real Wasm ABI, under node.
        add_test(NAME native_engine_wasm_browser_backend
            COMMAND ${TN_PNPM_EXECUTABLE} --filter @threenative/three-native exec tsx tests/browser-backend-smoke.ts
                $<TARGET_FILE:tn-native-engine-abi-module>)
        set_tests_properties(native_engine_wasm_browser_backend PROPERTIES LABELS "native-engine"
            PASS_REGULAR_EXPRESSION "TN_BROWSER_BACKEND_OK")
        # The Three.js API parity sweep (PRD-960): no gap the baseline does not list, none it lists fixed.
        add_test(NAME native_engine_wasm_api_sweep
            COMMAND ${TN_PNPM_EXECUTABLE} --filter @threenative/three-native exec tsx tests/compatibility/sweep.ts
                $<TARGET_FILE:tn-native-engine-abi-module> --check tests/compatibility/sweep-baseline.json)
        set_tests_properties(native_engine_wasm_api_sweep PROPERTIES LABELS "native-engine"
            PASS_REGULAR_EXPRESSION "TN_SWEEP_OK")
        # Wrappers keep their JS state while the engine references them; a detached subtree goes.
        add_test(NAME native_engine_wasm_browser_gc
            COMMAND ${TN_PNPM_EXECUTABLE} --filter @threenative/three-native exec tsx --expose-gc tests/browser-backend-gc.ts
                $<TARGET_FILE:tn-native-engine-abi-module>)
        set_tests_properties(native_engine_wasm_browser_gc PROPERTIES LABELS "native-engine"
            PASS_REGULAR_EXPRESSION "TN_BROWSER_GC_OK")
    endif()
    # PRD-573 slice 7: the browser host a web game gets under `engine: "threenative"`, an ES module beside
    # its .wasm in build/web/. Outside the default set: build it with `--target tn-native-engine-web`.
    add_executable(tn-native-engine-web EXCLUDE_FROM_ALL src/engine/wasm/web_host.cpp)
    # A few calls per frame, the rest is load time: size first, for LIMITS.webEngineBytes.
    set_source_files_properties(src/engine/wasm/web_host.cpp PROPERTIES COMPILE_OPTIONS "-Os")
    target_link_libraries(tn-native-engine-web PRIVATE tn_engine_abi tn_engine_renderer)
    if(TARGET tn_engine_gltf AND NOT TARGET tn_engine_meshopt)
        # The web bake emits meshopt geometry for this engine (create-threenative webRuntimeDecoders),
        # so a web engine without the decoder would refuse every cooked model: same error as no cgltf.
        add_custom_command(TARGET tn-native-engine-web PRE_LINK
            COMMAND ${CMAKE_COMMAND} -E echo "TN_WEB_ENGINE_DEPS_MISSING: third_party/meshopt is not provisioned. Run node scripts/download-deps.mjs --only meshopt, then reconfigure."
            COMMAND ${CMAKE_COMMAND} -E false
            VERBATIM)
    endif()
    if(NOT TN_ACL_FOUND)
        # Same reason: the web bake compresses animation clips for this engine.
        add_custom_command(TARGET tn-native-engine-web PRE_LINK
            COMMAND ${CMAKE_COMMAND} -E echo "TN_WEB_ENGINE_DEPS_MISSING: third_party/acl or third_party/rtm is not provisioned. Run node scripts/download-deps.mjs --only acl, then --only rtm, then reconfigure."
            COMMAND ${CMAKE_COMMAND} -E false
            VERBATIM)
    endif()
    if(TARGET tn_engine_gltf)
        target_link_libraries(tn-native-engine-web PRIVATE tn_engine_gltf)
        target_compile_definitions(tn-native-engine-web PRIVATE TN_WEB_GLTF=1)
    else()
        # A web engine with no glTF loader refuses every model at runtime (TN_WASM_GLTF_UNAVAILABLE),
        # so building one is an error, not a quieter engine. Only this target fails; a configure
        # that never builds it is unaffected.
        add_custom_command(TARGET tn-native-engine-web PRE_LINK
            COMMAND ${CMAKE_COMMAND} -E echo "TN_WEB_ENGINE_DEPS_MISSING: third_party/cgltf is not provisioned. Run node scripts/download-deps.mjs --only cgltf, also stb and webp-source, then reconfigure."
            COMMAND ${CMAKE_COMMAND} -E false
            VERBATIM)
    endif()
    target_include_directories(tn-native-engine-web PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
    tn_native_engine_target(tn-native-engine-web)
    set_target_properties(tn-native-engine-web PROPERTIES SUFFIX ".mjs"
        RUNTIME_OUTPUT_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/build/web)
    # The module names the sources it was built from, and `prepack` refuses a stale one
    # (scripts/web-engine-stamp.mjs): a pack after an engine commit shipped the older Wasm.
    find_program(TN_NODE_EXECUTABLE node REQUIRED NO_CMAKE_FIND_ROOT_PATH)
    if(TN_WEB_THREADS)
        # The job pool's workers (foundation/job_pool.h) start as pthreads on the first walk that needs them,
        # not with the module: a preloaded pool put 3 idle workers in the page that only hosts the game's
        # worker. A job never waits on a worker that has not started (the caller runs the items it finds).
        # The node ABI check below cannot start this glue (no `node` environment); the stamp ties it to the
        # same sources as the single-thread module, which that check runs on.
        set_target_properties(tn-native-engine-web PROPERTIES OUTPUT_NAME tn-native-engine-web-threads)
        # dlmalloc, not mimalloc: mimalloc over emmalloc did not hand freed multi-MB blocks (decoded images, PNG
        # scratch, model files) back for reuse, so one Strata world peaked at 2.6-2.9 GB of the 4 GB heap and the
        # next world's load hit the cap: a pool worker died, the page froze or crashed (2026-11-05). dlmalloc holds
        # the same switch sequence at 1.3 GB. It gives back FB1's lock win (CPU frame p50 -4% to -7%, 2026-10-30).
        target_link_options(tn-native-engine-web PRIVATE -sPTHREAD_POOL_SIZE=0 -sPTHREAD_POOL_SIZE_STRICT=0 -sMALLOC=dlmalloc)
        add_custom_command(TARGET tn-native-engine-web POST_BUILD
            COMMAND ${TN_NODE_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/scripts/web-engine-stamp.mjs --write tn-native-engine-web-threads
            VERBATIM)
    else()
        add_custom_command(TARGET tn-native-engine-web POST_BUILD
            COMMAND ${TN_NODE_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/scripts/web-engine-stamp.mjs --write
            VERBATIM)
        # The module speaks this tree's facade's web host ABI and refuses any other (scripts/web-host-abi.mjs):
        # an older facade on a newer module drew every frame without post (39295d1f3).
        add_custom_command(TARGET tn-native-engine-web POST_BUILD
            COMMAND ${TN_NODE_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/scripts/web-host-abi.mjs
            VERBATIM)
    endif()
    # `--emit-symbol-map` writes `<module>.symbols`, the C++ name of each function index. The module itself
    # carries no names, so without the map a browser profile reads `wasm-function[1234]`.
    target_link_options(tn-native-engine-web PRIVATE -Oz --no-entry --emit-symbol-map -sMODULARIZE=1 -sEXPORT_ES6=1
        # The whole 32-bit address space: a game the size of Midway (161 MB of GLBs, decoded on the
        # engine side) ran past emscripten's 2 GB default maximum and failed with std::bad_alloc.
        # `worker`: a game can run in a worker on an OffscreenCanvas (PRD-752); without it the glue
        # reads `document` while the module loads.
        -sASSERTIONS=0 -sEXPORT_NAME=createTnWeb -sENVIRONMENT=web,worker -sMAXIMUM_MEMORY=4GB -sALLOW_TABLE_GROWTH=1
        "-sEXPORTED_FUNCTIONS=_tn_engine_version,_tn_context_create,_tn_context_destroy,_tn_type_id,_tn_object_release,_tn_object_engine_references,_tn_object_sole_holders,_tn_object_drawn_under,_tn_ownership_epoch,_tn_construct,_tn_invoke,_tn_update_matrix,_tn_get,_tn_set,_tn_set_callback,_tn_diagnostic_release,_tnw_attribute_view,_tnw_attribute_view_release,_tnw_web_init,_tnw_web_host_abi,_tnw_web_threads,_tnw_web_poll,_tnw_web_error,_tnw_web_adapter,_tnw_web_frame_work,_tnw_web_resize,_tnw_web_render,_tnw_web_prepare_environment,_tnw_web_set_presentation_hold,_tnw_web_set_page_in_use,_tnw_web_compile_async,_tnw_web_compile_status,_tnw_web_frame,_tnw_web_staged_draw_frame,_tn_tsl_call,_tn_tsl_release,_tn_tsl_set,_tn_tsl_set_uniform,_tn_tsl_set_uniforms,_tn_tsl_reads,_tn_tsl_effect_parameter,_tn_anim_tick,_tn_anim_pose,_tnw_web_set_post,_malloc,_free,_tnw_web_renderer_state,_tnw_web_load_gltf,_tnw_web_load_gltf_begin,_tnw_web_load_gltf_completion,_tnw_web_load_gltf_done,_tnw_web_load_gltf_finish,_tnw_web_load_error,_tnw_web_gltf_file,_tnw_web_gltf_image,_tnw_web_has_decoded_image,_tnw_web_gltf_files_clear,_tnw_web_render_target,_tnw_web_read_target,_tnw_web_read_target_take,_tnw_web_capture_face,_tnw_web_compute,_tnw_web_compute_flush,_tnw_web_read_storage,_tnw_web_read_storage_size,_tnw_web_read_storage_take,_tnw_web_delete_storage,_tnw_web_init_texture,_tnw_web_texture_image,_tnw_web_copy_texture,_tnw_web_read_mrt,_tnw_web_device_limit,_tnw_web_clear_target,_tnw_web_device_feature"
        "-sEXPORTED_RUNTIME_METHODS=wasmMemory,HEAPU8,HEAPU32,HEAPF64,UTF8ToString,stringToUTF8,lengthBytesUTF8,addFunction,specialHTMLTargets")
endif()

# The math fixture cases spawn the driver, so the aggregate target has to build it too.
get_property(tn_native_engine_core_test_targets GLOBAL PROPERTY TN_NATIVE_ENGINE_TEST_TARGETS)
add_custom_target(tn-native-engine-core-tests DEPENDS ${tn_native_engine_core_test_targets}
    tn-native-engine-fixture-driver)
