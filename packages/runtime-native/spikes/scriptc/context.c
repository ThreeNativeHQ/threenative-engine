/* The context new engine objects are made in, which the generated shim asks for (docs/linking.md, scriptw fork). */
#include "threenative/abi/tn_abi.h"
#include <stdio.h>
#include <stdlib.h>

tn_context_t *tn_context(void) {
  static tn_context_t *context = NULL;
  if (context == NULL) {
#ifdef SCRIPTW_CANVAS
    extern void script_canvas_install(void);
    script_canvas_install();
#endif
    tn_version_info_t module = {TN_CAPABILITY_DIGEST, TN_ENGINE_ABI_VERSION,
      TN_COMPATIBILITY_CONTRACT_VERSION, TN_SCENE_VERSION, TN_SHADER_PACKAGE_VERSION, TN_CAPABILITY_COUNT, 0};
    tn_diagnostic_t diagnostic = {0};
    if (tn_context_create(&context, &module, &diagnostic) != TN_OK) {
      fprintf(stderr, "tn_context_create failed: %s\n", diagnostic.message ? diagnostic.message : "(no message)");
      abort();
    }
  }
  return context;
}

/* Resident memory in bytes, for the churn workload (churn.ts). */
#include <unistd.h>
double spike_rss(void) {
  printf("claims %u\n", tn_memory_claims(tn_context()));
  long size = 0, resident = 0;
  FILE *f = fopen("/proc/self/statm", "r");
  if (f == NULL) return 0;
  if (fscanf(f, "%ld %ld", &size, &resident) != 2) resident = 0;
  fclose(f);
  return (double)resident * (double)sysconf(_SC_PAGESIZE);
}

#if defined(__x86_64__) && defined(__linux__)
/* The game is compiled for x86-64-v2 (target-cpu.mjs). An older CPU stops here with a reason, not on an illegal instruction. */
__attribute__((constructor)) static void require_cpu(void) {
  __builtin_cpu_init();
  if (__builtin_cpu_supports("sse4.2") && __builtin_cpu_supports("popcnt")) return;
  fputs("TN_SCRIPTW_CPU this build needs an x86-64-v2 CPU (SSE4.2 and POPCNT)\n", stderr);
  _Exit(1);
}
#endif
