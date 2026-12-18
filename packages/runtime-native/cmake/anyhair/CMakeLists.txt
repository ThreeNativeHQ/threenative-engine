cmake_minimum_required(VERSION 3.20)
if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
    project(threenative-anyhair-contract LANGUAGES CXX)
endif()

find_package(Threads REQUIRED)
set(bridge "${CMAKE_CURRENT_LIST_DIR}/../../../metahuman/cpp")
set(solver "${CMAKE_CURRENT_LIST_DIR}/../../third_party/anyhair/any-hair-cd15edd88e174b45b95415b825800dbc7daa8569/native")
if(NOT EXISTS "${solver}/include/mesh_to_groom_c_api.h")
    message(FATAL_ERROR "AnyHair solver source is missing. Run node packages/runtime-native/scripts/download-deps.mjs --only anyhair")
endif()
add_library(threenative-native-anyhair STATIC
    "${bridge}/tn_anyhair.cpp"
    "${solver}/src/spatial_and_manifold.cpp"
    "${solver}/src/flow_and_features.cpp"
    "${solver}/src/geodesic_and_clumps.cpp"
    "${solver}/src/precision_postpass.cpp"
    "${solver}/src/card_geometry.cpp"
    "${solver}/src/c_api.cpp")
set_target_properties(threenative-native-anyhair PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_compile_features(threenative-native-anyhair PRIVATE cxx_std_20)
target_compile_definitions(threenative-native-anyhair PRIVATE MTG_BUILD_DLL)
target_include_directories(threenative-native-anyhair PUBLIC "${bridge}" PRIVATE "${solver}/include")
target_link_libraries(threenative-native-anyhair PRIVATE Threads::Threads)
if(MSVC)
    target_compile_options(threenative-native-anyhair PRIVATE /fp:strict /FIutility /FIclimits)
else()
    target_compile_options(threenative-native-anyhair PRIVATE -ffp-contract=off "SHELL:-include utility" "SHELL:-include climits")
endif()

if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
    add_executable(threenative-anyhair-contract ../../tests/anyhair_contract.cpp)
    target_link_libraries(threenative-anyhair-contract PRIVATE threenative-native-anyhair)
endif()
