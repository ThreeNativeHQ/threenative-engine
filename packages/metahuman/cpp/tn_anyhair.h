#pragma once

#include <cstdint>

// Native and WASM use the same packed little-endian request and response.
// The returned allocation starts with its byte length and is freed with free().
extern "C" uint8_t *tn_anyhair_solve(const uint8_t *bytes, uint32_t size, uint32_t threads);
extern "C" const char *tn_anyhair_error();
