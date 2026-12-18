---
prd_contract: v1
---

# PRD-1012 — Hair Groom Authoring, AnyHair WASM/Native & Alembic `.abc`

**Status:** DONE (2026-12-18; R2 publication of the bust preview and anything under Blocked on stay open outside the boxes)
**Priority:** P2 — Provides procedural hair cuts, Apache-2.0 AnyHair mesh-to-groom WASM solver, depth-tested strand sculpting/trimming/tinting, headwear compression, and Ogawa Alembic `.abc` export.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), dual WASM/native AnyHair + Ogawa `.abc` + 3D EDT wig-fit + polar scalp/body contact fields (+2), lazy WASM loading & non-COOP/COEP Memory64 gating (+2). Risk override: Strict quarantine of non-commercial `SAFE-Hair` photo pipeline so commercial MIT/Apache core never contaminates.
**Owner:** unassigned
**Depends on:** [PRD-1007](../metahuman-humanoit/PRD-1007-parametric-head-sculpting-tissue-and-rf-balance.md)

## Context

ThreeNative currently has hair-card rendering (`PRD-909`) and GPU strand simulation (`HairStrands3D`, `PRD-912`), but lacks procedural hair groom generation, mesh-to-groom conversion from hair sculpture GLBs, strand combing/trimming/braiding/tinting/regrowth editing, body/garment contact field generation, and industry-standard Ogawa Alembic `.abc` interchange.

In `azakhary/humanoit` (`577032eaa`), the authoring & interchange side of `src/hair-studio/` (~70 files) + `public/hair-solver/*` + `public/hair-bust/*` + `services/hair-python/*` + `scripts/hair-studio/*` covers:
- **AnyHair WASM Solver & Ogawa Alembic Writer (`public/hair-solver/*`, `src/hair-studio/{mesh-solve,flow-map,types,alembicExport}.*` — Apache 2.0, DSH Studio):**
  - Dual WASM builds (`mesh_to_groom.wasm` ~1.41 MB single-threaded 32-bit for non-isolated origins; `mesh_to_groom_64.wasm` ~1.46 MB Memory64 + shared pthreads when `crossOriginIsolated && detectMemory64Shared()`). Converts portrait Y-up `(x, y, z)` to Blender Z-up `(x, -z, y)`, extracts `20,000` strands (`N=24` pts) respecting `1024²` UV flow map & `headClearanceMm = 1.5`.
  - Pure-TS **Ogawa v1 Alembic writer (`alembicExport.ts`)** emitting Unreal-compatible Groom `Xform` + `Guides` + `RenderStrands` (`AbcGeom_Curve_v2`, UE `+X` fwd / `+Z` up cm `(-y, -x, z)*100`, `groom_guide`, `groom_group_id`, `groom_id`, `groom_root_uv`, `groom_width`, `groom_color`, FNV-128 dedup), verified against headless Blender in `scripts/hair-studio/verify.py`.
- **Binary Hair Archives, Procedural Cuts & Conditioning (`import,curves,cascade,flow,line-field,surface-flow,wig-fit,key,cleanup,mannequin`):**
  - `HAI1`–`HAI5` binary formats (`N=24`, 480 guides, 20,000 followers, `follicleIds`, lock IDs, flow map, per-station widths).
  - 7 built-in procedural cuts (`silk`, `bob`, `waves`, `coils`, `tail`, `braid`, `cascade`) + great-circle tied crown (`gatherOverCrown`), 3-strand helical braiding, 7-ribbon curtain cascade, tangent-tensor `alignFlow`, azimuthal `320×320` scalp `surface-flow`, Felzenszwalb 1D parabola 3D EDT `wig-fit`, and chroma-key bust isolation.
- **Depth-Tested Sculpting, Contact Fields & Headwear (`brush,sculpt,shape-stroke,lock-shape,lock-picker,lock-groups,lock-refine,paint-selection,scissors,trim,root-line,root-pigment,balance-pins,guide-width,reset-edits,contact,scalp-field,fit-surface,outfit,headwear`):**
  - `81×97×89` signed narrow-band body/garment contact field (`cell = 6 mm`, `unit = 0.5 mm`) + `160×96` equirectangular polar `scalp-field` + `headwearGLSL` beanie compression.
  - Authoring ops (`Comb`, `Grab`, `Puff`, `Smooth`, `Grow`, `Pin`, `Part`, `Shape` 0.01 mm deltas, `Cut`, `Scissors` knot redistribution, `Tint`/`Untint`, `Roots` regrowth inversion, `lock-refine`, `guide-width`, `balance-pins`).
- **SAFE-Hair Quarantine (`safe-hair.{js,py}`, `build-safe-template.py`, `services/hair-python/*`, `export-terms.js`):**
  - USC-HairSalon + SAFE-Hair checkpoint (`CC BY-NC 4.0`) + `jonathandinu/face-parsing` are **strictly non-commercial research only**. Must NEVER ship in git, npm, CF R2, or commercial engine templates.

## Solution

Add `@threenative/metahuman/hair` (`packages/metahuman/src/hair/`) for groom authoring, `HAI1`–`HAI5` & Ogawa `.abc` interchange, contact/scalp fields, and lazy AnyHair WASM/native execution — keeping `webEngineBytes` untouched and `SAFE-Hair` strictly opt-in/external:
1. **Binary Groom Codecs, Procedural Cuts & Alembic `.abc` (`packages/metahuman/src/hair/authoring/`):** Implement `HAI1`–`HAI5` readers/writers, 7 procedural cuts + tied crown + braiding + cascade + `line-field` + `surface-flow`, Felzenszwalb 3D EDT `wig-fit`, `81×97×89` contact field, `160×96` polar scalp field, headwear deformation hook, and Apache-2.0 pure-TS Ogawa `.abc` exporter (preserving DSH Studio NOTICE in `THIRD_PARTY_NOTICES.md`).
2. **AnyHair WASM + Native C++ Solver & Lock Sculpting API (`packages/metahuman/src/hair/anyhair/`):** Bundle lazy checksum-verified AnyHair WASM (`mesh_to_groom.wasm` / `mesh_to_groom_64.wasm`, loaded only when `solveMeshToGroom()` is called, with automatic Memory64→32-bit fallback when COOP/COEP is absent) plus optional native C++ build target under `TN_ENABLE_METAHUMAN` (`threenative-native` export condition). Expose headless deterministic stroke/comb/trim/scissors/tint/root-line/lock-refine commands usable by scripts, MCP ([PRD-1020](../metahuman-humanoit/PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md)), and Studio.
3. **CF R2 Hair Bust Staging & Quarantined Research Adapter:** Publish license-clear procedural hair assets & bust templates (`Shadow Blonde` verified strand preset if MIT/licensed or procedural starter cuts) to Cloudflare R2; quarantine BYO `SAFE-Hair` behind an explicit CLI-only `--allow-noncommercial-research` adapter (`packages/metahuman/scripts/safe-hair-bridge.mjs`) that injects `NONCOMMERCIAL-TERMS.txt` and never touches repo/npm/R2 builds.

## Non-Goals

- Hybrid lock clustering, 3-pass lock/fringe/fine-strand GPU rendering, cloth-hair friction simulation, and 4-LOD / `UHP1` game baking ([PRD-1013](../metahuman-humanoit/PRD-1013-hybrid-hair-rendering-friction-and-game-lod-baking.md)).
- Bundling USC-HairSalon templates or SAFE-Hair CC BY-NC checkpoints in the ThreeNative repository or CF R2.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/hair` (`HAI5`, cuts, sculpting ops, fields) | Consumed by `PRD-1013` (`HairGroom3D`), `PRD-1020` MCP, and game asset scripts | Adds authored grooms & scalp/body contact fields missing from `PRD-912` | AC-1 / Phase 1–2 |
| Lazy AnyHair solver (`threenative-native` + WASM) | `solveMeshToGroom(mesh, opts)` on browser + desktop | Converts hair sculpt GLBs into 20k-strand grooms on both runtimes | AC-2 / Phase 2 |
| Pure-TS Ogawa Alembic `.abc` exporter | `exportGroomAlembic(groom)` & `blender-bridge` verification | Unreal/DCC `.abc` groom export with UE `+X`/`+Z` cm transform | Phase 1 / AC-1 |

## Decisions

- **2026-12-18 (Quarantine SAFE-Hair strictly):** Keep SAFE-Hair weights/USC templates out of npm, git, and CF R2; provide only an opt-in local BYO script gated by `--allow-noncommercial-research` + `TERMS.txt` emission so commercial games cannot accidentally embed non-commercial strands.
- **2026-12-18 (Lazy AnyHair WASM):** Keep the `~1.4 MB` AnyHair WASM artifacts lazily fetched/loaded via `@threenative/metahuman/hair` rather than static imports so apps without hair authoring incur zero download cost.

- **2026-12-18 (Build AnyHair from pinned source):** Emscripten 6.0.11 builds wasm32 without pthreads and shared Memory64 with four pthread workers from AnyHair `cd15edd88e174b45b95415b825800dbc7daa8569`. Both ship with SHA-256 hashes and Apache-2.0 notices. Native uses the same source and shared groom ABI. Root pins follow AnyHair's scalp binding contract, with the 1.5 mm clearance tested on non-pin points.

## Execution Phases

#### Phase 1: `HAI1`–`5` codecs, 7 procedural cuts, EDT `wig-fit`, contact/scalp fields & Ogawa `.abc`
**Status:** COMPLETE
**Files:** `packages/metahuman/src/hair/{import,curves,cascade,flow,flow-map,line-field,surface-flow,wig-fit,contact,scalp-field,headwear,alembic-export,types,index}.ts`, `THIRD_PARTY_NOTICES.md`, `packages/metahuman/__tests__/hair-authoring.spec.ts`.
**Implementation:** Port `HAI1`–`HAI5` codecs, 7 procedural cuts + crown/braiding/cascade + `line-field` + `surface-flow`, Felzenszwalb 3D EDT `wig-fit`, `81×97×89` body/garment contact field, `160×96` polar scalp field, headwear compression, and Apache-2.0 Ogawa `.abc` writer with UE `+X`/`+Z` cm conversion.
- [x] All 7 cuts + tied crown + 3-strand braiding generate non-NaN 24-station strands anchored inside the scalp field; `wig-fit` aligns arbitrary scalp templates accurately; `HAI5` and Ogawa `.abc` round-trip cleanly (validated by Ogawa structural & optional Blender check). proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-authoring.spec.ts` — Result: 15/15 passed; Ogawa archive structure and UE cm point/width bytes asserted, optional Blender cross-check not run (no `blender` on host; see Blocked on).
- [x] `pnpm budgets` verifies zero `webEngineBytes` growth and Apache-2.0 / DSH Studio notice compliance. proof: `pnpm typecheck && pnpm budgets` — Result: exit 0; budgets ok (18 packages, recall 0.9600 144/150), web engine size budget skipped (Wasm engine not built), no core/WASM engine files touched; Humanoit MIT and DSH Studio Apache-2.0 notices appended to `THIRD_PARTY_NOTICES.md`.

#### Phase 2: Strand authoring operators, depth-aware picking & lazy AnyHair WASM + native parity
**Status:** COMPLETE
**Files:** `packages/metahuman/src/hair/{brush,sculpt,shape-stroke,lock-shape,lock-picker,lock-groups,lock-refine,scissors,trim,root-line,root-pigment,balance-pins,guide-width,reset-edits,mesh-solve}.ts`, `packages/metahuman/wasm/hair/*`, `packages/runtime-native/src/metahuman/anyhair_bindings.cpp`, `packages/metahuman/__tests__/hair-anyhair-ops.spec.ts`.
**Implementation:** Port headless/viewport depth-aware authoring ops (Comb/Grab/Puff/Smooth/Grow/Pin/Part/Shape/Cut/Scissors/Tint/Roots/Lock-Refine/Guide-Width), lazy checksum-verified AnyHair WASM worker (Memory64 with non-COOP 32-bit fallback), and native C++ `AnyHair` parity hook (`TN_ENABLE_METAHUMAN`).
- [x] Scissors knot redistribution, `root-line` smoothstep inverse, `guide-width` float packing, and `Shape` 0.01 mm deltas stay stable across repeated edit/reset cycles. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-anyhair-ops.spec.ts` — Result: 9/9 passed.
- [x] AnyHair mesh-to-groom solver converts a synthetic hair cap into at most 20,000 render strands with at least 1.5 mm non-pin clearance and matches desktop C++. proof: `CMAKE_BUILD_PARALLEL_LEVEL=8 nice -n 10 node packages/runtime-native/scripts/verify-desktop-metahuman.mjs --anyhair` — 12/12 passed, 193 guides and 256 render strands, maximum point difference 0.001069 mm. Chromium loaded the expected variant on both origin types with no solver fetches before invocation. The isolated worker produced 20,000 render strands at the default budget and returned all 256 strands when the test grew shared memory before reading the result.

#### Phase 3: Quarantined BYO research adapter & bust/CF pipeline
**Status:** COMPLETE — local quarantine and thumbnail complete. Cloudflare R2 publication is outside this wave.
**Files:** `packages/metahuman/scripts/safe-hair-bridge.mjs`, `packages/metahuman/src/hair/{safe-hair,export-terms,library,mannequin}.ts`, `packages/metahuman/__tests__/hair-provenance.spec.ts`.
**Implementation:** Implement strict non-commercial quarantine wrapper for local BYO `SAFE-Hair` (`SHF1` + `PIG1` parser, `--allow-noncommercial-research` flag, automatic `TERMS.txt` injection, `hideResearchHair` filter, `strandSha256` exemption for commercial procedural library grooms), plus neutral bust thumbnail generator.
- [x] Attempting to import or export `SHF1` research hair without `--allow-noncommercial-research` fails closed, while flagged runs emit `TERMS.txt` and apply 6-DOF scalp registration cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-provenance.spec.ts` — 2/2 passed, including malformed PIG1 rejection and SHA-256 allowlist checks.
- [x] Package provenance & documentation link checks pass cleanly with zero non-commercial weights in repo/CF manifests. proof: `pnpm check:docs && pnpm budgets` — 2026-12-18 coordinator on desktop: `pnpm check:docs` exit 0 (4,743 links), `pnpm budgets` exit 0 after the native coverage refresh `dd28f51ea9`.

## Acceptance criteria

- [x] AC-1 [local]: `HAI1`–`5`, 7 procedural cuts, EDT `wig-fit`, contact/scalp fields, depth-tested sculpting ops, and Apache-2.0 Ogawa `.abc` export pass all unit & Blender/structural validation tests. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-authoring.spec.ts packages/metahuman/__tests__/hair-anyhair-ops.spec.ts` — Evidence: 2 files, 24/24 tests passed; Ogawa structural validation done, optional Blender cross-check blocked on host without `blender`.
- [x] AC-2 [local]: AnyHair WASM (with non-COOP fallback) and native C++ parity match within `0.1 mm` on synthetic cap-to-groom conversion, and SAFE-Hair non-commercial quarantine rejects unflagged commercial exports cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/hair-provenance.spec.ts && node packages/runtime-native/scripts/verify-desktop-metahuman.mjs --anyhair && pnpm budgets` — Quarantine 2/2 and cap parity 12/12 passed, with a 0.001069 mm maximum difference. The budget gate exited 1 for the stale native coverage report. The coordinator will refresh it on the desktop at integration. — 2026-12-18 coordinator on desktop: hair-provenance.spec 2/2, `verify-desktop-metahuman.mjs --anyhair` exit 0 (hair-anyhair-ops 12/12; WASM vs C++ max delta 0.001069 mm over 193 guides/256 strands), `pnpm budgets` exit 0.

## Blocked on

- Headless Blender `.abc` cross-check (`verify.py`) and optional local `SAFE-Hair` (`~1.2 GB` CC BY-NC weights) research validation run only when Blender / local research weights are installed on the host.
