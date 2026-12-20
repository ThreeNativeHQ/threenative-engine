# PRD-370 — Warm-up counts what the GPU creates

**Status:** PARTIAL. **Layer:** engine; honest work accounting and backend identity belong to
the renderer mechanism. **Complexity:** 2 (6–10 files) + 2 (multiple consumers) = **4 → MEDIUM mode**.
**Depends on:** [367](../assets/PRD-367-doctor-explains-shader-compilation.md) and the
[shared execution contract](../assets/README.md); reconcile PRD-360 source-lane changes first.

**Priority:** P2 — Open: reports must separate candidates from real pipelines; absence cannot read as coverage.
## Problem and outcome

The source records a warm-up report of 494 “pipelines” for 101 actual GPU creations. The inspected
`pipelineKey` uses material object identity and incomplete geometry flags. A loading surface and
doctor must distinguish candidate objects from actual programs/pipelines, include late pass work,
and report skipped/incomplete warm-up honestly. This PRD promises truthful accounting, not faster
total startup or a new warm-up scheduling experiment.

## Integration ledger

| # | New thing | Live caller / existing anchor | Replaces | Old path disposition | Negative control |
| --- | --- | --- | --- | --- | --- |
| W1 | Observed pipeline accounting | `packages/core/src/warmup.ts:462`, `pipelineKey`; `packages/core/src/game.ts:887`, warm-up consumer | Material/object heuristic advertised as pipeline count | Delete heuristic as an authoritative count; candidate count labeled separately | Restore material-identity count: shared-program test fails |
| W2 | Reconciled startup coverage report | `packages/core/src/game.ts:854` and `:917`, held/regular warm-up | Success inferred only from walked main list | Existing reports consume 367 observation and first-use coverage | Exclude shadow/output observation: readiness completeness assertion fails |
| W3 | Honest loading and doctor fields | `packages/playtest/src/runner/doctor.ts`, existing formatter; starter `src/render/loading.ts` | Progress conflating queued objects with created pipelines | Existing UI/doctor read defined counts or indeterminate state | Missing observation must not render 100% complete |

## Design decisions

Reuse Three's actual stage/backend keys from 367 after node generation, including vertex/fragment
identity and the backend's render-state inputs. Do not invent another partial hash of blend/depth,
formats, topology, clipping and geometry layout. Before keys exist, work is candidates/unknown,
not a promised exact pipeline total. Never drop an object from needed coverage based solely on the
old heuristic. If exact pre-counting requires doing the compile work, expose indeterminate progress
until observation is available rather than paying for a second speculative walk.

Keep candidate, unique program, unique pipeline, attempted, created, failed, abandoned and late
first-use work separate, with explicit observation boundaries. Cached pipeline reuse and metadata
cache hits are distinct. A skip reason is not completed work. `abandoned:0` means only no abandoned
requests; it does not imply every shadow/output path was compiled. Diagnostics fail closed on
missing data while optional warm-up failure still releases gameplay according to existing startup
policy. Do not introduce a new cover default or change render settings.

**Data change:** evolve existing warm-up report fields with documented compatibility. Audit every
consumer and fixture before removing/renaming `pipelines`; avoid silently changing its units.
Source-lane no-cover logging, `firstUseRender` and concurrency-ceiling docs are recorded as fixed
there, not necessarily merged here. Reuse them if present; verify their regressions in Phase 2.

```mermaid
sequenceDiagram
    participant S as Startup hold
    participant W as Existing warm-up
    participant O as Actual pipeline observation
    participant U as Loading UI and doctor
    S->>W: Request warm-up
    alt No startup cover
        W-->>U: Skipped with reason
    else Cover active
        W->>O: Observe compile and first-use pass work
        alt Complete observation
            O-->>U: Reconciled counts and coverage
        else Failed, timed out or unavailable
            O-->>U: Explicit incomplete or unknown state
        end
    end
    W-->>S: Release under existing startup policy
```

#### Phase 1: Shared programs and state variants count correctly

- [x] The census distinguishes shared programs from distinct pipeline states. proof: `pnpm exec vitest run packages/core/__tests__/warmup.spec.ts`. The focused core suite passes; the real Starter readiness capture contains 88 unique programs and 106 unique device pipeline identities.

Files: EDIT `packages/core/src/warmup.ts` (accounting and candidate selection),
`packages/core/src/game.ts` (consumer), `packages/core/__tests__/warmup.spec.ts` (regressions),
`packages/core/src/pipeline-census.ts` from 367 (shared observer),
`packages/core/__tests__/warmup-default.spec.ts` (default flow). Ledger W1.

Test `should count one observed program when materials differ only in values` and
`should retain distinct pipelines when identical shaders use different render state`. Include
multi-material geometry, skinned/morphed objects and changed target/layout. Baseline mutation is
restoring `pipelineKey` material identity as reported pipelines; both over- and under-count controls
must fail for the relevant reason. Run
`pnpm exec vitest run packages/core/__tests__/warmup.spec.ts packages/core/__tests__/warmup-default.spec.ts`
and shared gates. Drive the actual town on browser/native desktop; reconcile with device creation
events rather than hardcoding the historical 101. User verification: the report shows candidates
and observed pipelines as separate quantities, including state-only variants.

#### Phase 2: Coverage remains honest at first render and in consumers

- [x] Doctor reports missing or late observations as incomplete coverage. proof: `pnpm exec vitest run packages/playtest/__tests__/doctor.spec.ts`. The doctor and pipeline parser suites pass. In the Intel Starter run, both live formats exited 1 with a complete capture and five late render creations.
- [ ] Verify original Bayview on browser and hardware native desktop and run the full template suite. proof: original Bayview launch and `pnpm test:templates` are outstanding. The exact Bayview source is absent, the desktop adapter gate fails, and only focused Starter coverage ran in this lane.

Files: EDIT `packages/core/src/game.ts` (skip/first-use report integration),
`packages/core/__tests__/startup-ready-bound.spec.ts` (readiness controls),
`packages/playtest/src/runner/doctor.ts` (coverage summary),
`packages/playtest/__tests__/doctor.spec.ts` (unknown/incomplete output),
`packages/create-threenative/templates/starter/src/render/loading.ts` (progress consumer).
Ledger W2/W3. Split if the consumer census identifies additional live callers needing migration.

Exercise no-cover, cover, failed compile, timeout, metadata-cache hit and first-use shadow/output
paths. Where PRD-360's first-use rendering landed, keep its pixel-identical behavior and zero late
creation criterion for the covered scene; do not claim this for intentionally unseen future
materials. Missing instrumentation is unknown and cannot become a successful zero. Introduce a
material after readiness and require it to appear as late work in the existing hitch diagnostics.

Tests `should report skipped when no cover exists`, `should report incomplete when first-use work
is unobserved`, and `should avoid complete progress when pipeline totals are unknown`. Disable
shadow/output observation and observe the real scenario coverage assertion fail. Run
`pnpm exec vitest run packages/core/__tests__/startup-ready-bound.spec.ts packages/playtest/__tests__/doctor.spec.ts`,
`pnpm test:templates`, shared runtime gates and the same town scenario on browser/native desktop.
No physical device required for count-only claims. User verification: a loading surface shows known
progress or an indeterminate state, and doctor explains skip/late/incomplete outcomes.

## Acceptance criteria

- [x] Every live report/progress consumer distinguishes candidates, programs and actual pipelines. proof: `pnpm exec vitest run packages/playtest/__tests__/scene-overview.spec.ts packages/create-threenative/__tests__/loading-screen.spec.ts`. Doctor prints separate counts, while the loading templates use the runtime coverage status. The scene-overview tests and 26 loading-screen checks pass.
- [x] Shared-value and state-only variants produce the correct observed identities without missed work. proof: `pnpm exec vitest run packages/core/__tests__/{pipeline-census,warmup,warmup-default,startup-timeline}.spec.ts` passed all 128 tests. The shared program fixture records one program and two device pipeline identities.
- [x] Skip, failure, timeout, absent observation and late work cannot masquerade as full coverage. proof: `pnpm exec vitest run packages/core/__tests__/startup-ready-bound.spec.ts packages/core/__tests__/warmup.spec.ts packages/playtest/__tests__/pipeline-timing.spec.ts`. The focused warm-up, startup-readiness and pipeline parser tests pass. The live doctor exits 1 on observed late work, and a per-material ceiling cannot pass when material attribution is unavailable.
- [x] PRD-360 source-lane fixes are reconciled with explicit commit evidence. proof: `pnpm exec vitest run packages/core/__tests__/{pipeline-census,warmup,warmup-default,startup-timeline}.spec.ts` passed all 128 tests. See the source, covered-pass and worker-ceiling anchors below.

**Verification notes**

- Census and warm-up regressions: 115 passing tests in `pipeline-census.spec.ts` and
  `warmup.spec.ts`. Before the correction, two assertions failed: two failed/pending requests
  read as creations, and an unavailable opening census read as complete.
- Launch and doctor: wired at the first accepted world draw and the live startup bridge. The
  initial startup assertion failed before reconciliation existed. The scene-overview negative
  controls failed for a missing live census, absent warm-up, and missing distinct count labels.
  The owned desktop Starter run also exposed that a world draw under the loader can precede
  warm-up settlement. The census preserves that first-present marker and now separately records
  the entered scene's first accepted draw. The boundary regression failed with the old marker
  and passed after the change.
- PRD-360 source `dbe029782b`: the no-cover path now logs an explicit skip. The landed
  `4e939bda1f` covered world-pass renderer and `da06260493` startup flow supply the equivalent
  first-use render. The two-worker Android ceiling is documented by the existing
  `ensureCompilePool` binding and the source-lane concurrency record. Keep the current scene
  compile default and existing covered scheduling.
- Compatibility: `IWarmUpReport.pipelines` stays a deprecated candidate-count alias.
  Startup markers report `candidates` and `observed` directly. The v1 census
  `counts.creations` wire field counts requests, including failed and pending work. Its optional
  `firstSceneDraw` receipt carries a monotonic boundary and reconciled settled-event count.
- Browser Starter on Intel WebGPU: production readiness passed. The census recorded 50
  settled creations at both warm-up settlement and the first accepted scene draw. A separate
  live doctor sample recorded five subsequent render creations and reported incomplete coverage
  with 38 candidates, 42 warm-up program identities and 43 warm-up pipeline creations.
  Replaying the full readiness report captured 106 successful requests, 88 distinct programs
  and 106 pipeline identities, with 50 late render creations. Direct device work cannot satisfy
  the older per-material ceiling because the material provenance is unknown.
- Native desktop Starter: the React HUD scenario passed on llvmpipe with `--allow-software`.
  Hardware proof failed `TN_PLAYTEST_SOFTWARE_ADAPTER`; `nvidia-smi` reported a driver/library
  version mismatch with NVML 620.85. Startup reported the owned native JavaScript census
  unavailable. No native count or timing claim is made.
- Original town proof subject: the recorded `sandbox/prd360-bayview-live` directory is absent.
  The available alternate Bayview copy differs from the frozen source manifest. Starter kit
  tests can verify the shipped paths, but cannot close the original-town checkbox.

## Decisions

2026-12-15 — The epic tracks verification instructions as notes under the repository filing rules. The remaining original-town and full-template verification stays open.
