// PRD-974 spike: numbered and in-memory access for the scriptw bindings, over the engine's own slot caches
// (abi_internal.h). A member name's number indexes one cached slot, so a steady call skips the name lookup.
#include "direct.h"

#include <vector>

#include "engine/abi/abi_internal.h"

namespace {
template <typename Slot>
Slot& slotFor(std::vector<Slot>& slots, uint32_t number) {
    if (number >= slots.size()) slots.resize(number + 1);
    return slots[number];
}
std::vector<tn::abi::GetterSlot> getters;
std::vector<tn::abi::SetterSlot> setters;
std::vector<tn::abi::MethodSlot> methods;
// The memory numbers bindings.json names: 0 is Object3D.position.
const char* const kMemoryFields[] = {"position"};
}  // namespace

extern "C" {

tn_status_t tn_get_numbered(uint32_t number, tn_handle_t self, const char* path, tn_value_t* result, tn_diagnostic_t* diagnostic) {
    return tn::abi::getValue(self, slotFor(getters, number), path, result, diagnostic);
}

tn_status_t tn_set_numbered(uint32_t number, tn_handle_t self, const char* path, const tn_value_t* value, tn_diagnostic_t* diagnostic) {
    if (value != nullptr && value->kind == TN_VALUE_NUMBER)
        return tn::abi::setNumber(self, slotFor(setters, number), path, value->number, diagnostic);
    return tn_set(self, path, value, diagnostic);
}

tn_status_t tn_invoke_numbered(uint32_t number, tn_handle_t self, const char* method, const tn_value_t* args, uint32_t arg_count,
                               tn_value_t* result, tn_diagnostic_t* diagnostic) {
    return tn::abi::invokeMethod(self, slotFor(methods, number), method, args, arg_count, result, diagnostic);
}

// ponytail: the view claim is never returned, so the storage stays pinned for the process; fine for the timing
// workload, not for the churn workload, which runs without "memory".
const void* tn_memory(tn_handle_t self, uint32_t memory, uint64_t* bytes) {
    if (memory >= sizeof(kMemoryFields) / sizeof(kMemoryFields[0])) return nullptr;
    tn_value_t field{};
    tn_diagnostic_t diagnostic{};
    if (tn_get(self, kMemoryFields[memory], &field, &diagnostic) != TN_OK || field.kind != TN_VALUE_HANDLE) {
        tn_diagnostic_release(&diagnostic);
        return nullptr;
    }
    const void* address = nullptr;
    int column = -1;
    if (tn::abi::claimView(field.handle, address, column) == nullptr) return nullptr;
    *bytes = 3 * sizeof(double);
    return address;
}

void tn_memory_changed(tn_handle_t, uint32_t) {}
}
