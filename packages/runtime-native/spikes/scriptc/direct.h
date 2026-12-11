/* PRD-974 spike: the fast entry points the scriptw generator calls with "numbered" and "memory" (docs/linking.md
 * in the fork). They are not in tn_abi.h; direct.cpp implements them over engine/abi/abi_internal.h, which only this
 * repository's own executables may include. */
#ifndef TN_SPIKE_DIRECT_H
#define TN_SPIKE_DIRECT_H
#include "threenative/abi/tn_abi.h"
#ifdef __cplusplus
extern "C" {
#endif
tn_status_t tn_get_numbered(uint32_t number, tn_handle_t self, const char *path, tn_value_t *result, tn_diagnostic_t *diagnostic);
tn_status_t tn_set_numbered(uint32_t number, tn_handle_t self, const char *path, const tn_value_t *value, tn_diagnostic_t *diagnostic);
tn_status_t tn_invoke_numbered(uint32_t number, tn_handle_t self, const char *method, const tn_value_t *args, uint32_t arg_count,
                               tn_value_t *result, tn_diagnostic_t *diagnostic);
const void *tn_memory(tn_handle_t self, uint32_t memory, uint64_t *bytes);
void tn_memory_changed(tn_handle_t self, uint32_t memory);
#ifdef __cplusplus
}
#endif
#endif
