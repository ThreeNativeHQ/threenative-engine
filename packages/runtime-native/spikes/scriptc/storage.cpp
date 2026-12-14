// The typed player and JS runtime use the same entry-scoped localStorage files.
#include "storage/local_storage.h"
#include <cstdint>
#include <cstring>
#include <filesystem>

namespace {
using mystral::storage::LocalStorage;
LocalStorage &store() {
  static LocalStorage storage;
  static const bool initialized = [] {
    storage.init(LocalStorage::prepareStorageFile(
        LocalStorage::getStorageDirectory(), TN_PLAYER_ENTRY,
        std::filesystem::current_path().string()));
    return true;
  }();
  (void)initialized;
  return storage;
}
std::string text(const uint8_t *bytes, size_t size) {
  return size ? std::string(reinterpret_cast<const char *>(bytes), size)
              : std::string();
}
} // namespace

extern "C" int32_t playerStorageRead(const uint8_t *bytes, size_t size,
                                     uint8_t *out, size_t capacity) {
  try {
    const auto key = text(bytes, size);
    if (!store().has(key))
      return -1;
    const auto value = store().getItem(key);
    if (value.size() > INT32_MAX)
      return -2;
    if (capacity && capacity == value.size())
      std::memcpy(out, value.data(), capacity);
    return static_cast<int32_t>(value.size());
  } catch (...) {
    return -2;
  }
}

extern "C" bool playerStorageWrite(const uint8_t *key, size_t keySize,
                                   const uint8_t *value, size_t valueSize) {
  try {
    store().setItem(text(key, keySize), text(value, valueSize));
    store().flushIfDirty();
    return true;
  } catch (...) {
    return false;
  }
}
