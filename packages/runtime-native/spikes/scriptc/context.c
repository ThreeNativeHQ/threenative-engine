/* The context new engine objects are made in, which the generated shim asks for (docs/linking.md, scriptw fork). */
#include "threenative/abi/tn_abi.h"
#include <stdio.h>
#include <stdlib.h>

tn_context_t *tn_context(void) {
  static tn_context_t *context = NULL;
  if (context == NULL) {
    tn_version_info_t module = tn_engine_version();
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
  long size = 0, resident = 0;
  FILE *f = fopen("/proc/self/statm", "r");
  if (f == NULL) return 0;
  if (fscanf(f, "%ld %ld", &size, &resident) != 2) resident = 0;
  fclose(f);
  return (double)resident * (double)sysconf(_SC_PAGESIZE);
}
