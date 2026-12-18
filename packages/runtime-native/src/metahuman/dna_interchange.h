#pragma once

#include <cstddef>
#include <cstdint>
#include <string_view>

namespace mystral::metahuman {
// The stable MetaHumanAssetError code, or an empty string on success.
const char *validateInterchange(const uint8_t *bytes, size_t length, std::string_view kind);
}
