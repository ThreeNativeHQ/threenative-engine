# PRD-980 — Lossless web model compression

**Status:** DONE
**Priority:** P1 — A large outdoor game needed a custom post-build script to preserve geometry and pixels.
**Complexity:** 4 (MEDIUM)

#### Phase 1 — Preserve authored data
- [x] Provide a web GLB pass for unquantized Meshopt and verified lossless PNG conversion. Test the decoded skinned fixture, unchanged custom extensions and size guard. proof: model-pass.spec.ts passed all 22 tests and assets typecheck passed.

#### Phase 2 — Make the pass findable
- [x] Expose the pass from @threenative/assets, test agent queries through engine MCP and check real game GLBs without writing to the game. proof: 228 tests passed across model, shared image, MCP search and asset cache suites. The built package shrank 92 of 106 GLBs of that game from 140761532 to 116171908 total bytes. All 20419 accessor arrays and 14 recoded images matched.

## Acceptance criteria
- [x] Default cooks stay unchanged. The opt-in pass returns the source on no savings. proof: model-pass.spec.ts and build-profiles.md cover size and decoder requirements.
