# PRD-945 — Stress Lab wins against Godot on desktop and web

**Status:** PARTIAL — the native Godot reference is measured and the ThreeNative desktop scene opens. The matched comparisons are underway.
**Priority:** P1 — the current rows mix desktop and browser runtimes and cannot establish either requested win.
**Complexity:** 4 (medium)
**Owner:** João · 2026-11-29
**Depends on:** PRD-770, PRD-944

## Workload and evidence

Use the sandbox Stress Lab `real` scene on João's RTX 2080 desktop. Pin both executables or bundles, the orbit, the preset counts, and 1280×720 at native scale. Use the shared quiet-host gate and two valid repetitions per arm. Keep refresh/pacing, warmup, observation duration, and percentile reduction consistent within each comparison. Report CPU, GPU and presented frame tails and main/shadow work where measured. The historical Unreal rows remain references.

For desktop, use native releases and match the visible workload. Godot 4.7.1 desktop uses Vulkan Forward+ and four sun cascades. PRD-944 row #414 is a starting reference at 192.16 fps and 6.845 ms presented p95. ThreeNative desktop currently needs a packaging correction for a TSL import referenced by the optional Strata layer. Its real-preset smoke build uses the shared noise composition in that unused layer and fixes the window and render scale. It rendered on the RTX 2080 with 4× MSAA and immediate presentation. The smoke includes startup and serves only as render proof. The desktop facade now exports the shared TSL composition. The bundle regression reproduced the exact unbound import (1 failed), then both focused suites passed (18 passed). Production packaging with the corrected facade remains to be verified.

For web, freeze a common preset before timing. Godot Web uses WebGL 2 Compatibility and lacks SSIL. Disable features outside the common preset before proving the scene on both browsers. Use the same physical display, browser, uncapped settings, and build identity checks. A threaded Godot Web release export opened at 1280×720 on the RTX 2080 through ANGLE WebGL 2 with an isolated browser context. Its built counts matched the real preset. Matching the look and timing both browser arms remain open.

### Phase 1 — native desktop pair

- [ ] The released ThreeNative native player runs the Stress Lab real preset at the matched resolution and workload. proof: `pnpm build:desktop`, the RTX 2080 startup log and a reviewed frame with scene counts.
- [ ] Godot native and ThreeNative native have matched steady-state baselines. proof: two valid rows per arm with build identity, host-load record, and timing windows.
- [ ] The ThreeNative desktop result clears the acceptance threshold. proof: gated repeat measurements and visual parity against the frozen reference.

### Phase 2 — browser pair

- [ ] Godot Web and ThreeNative browser Wasm render the frozen common preset. proof: adapter, scene counts, matching reviewed frames and browser startup logs.
- [ ] The ThreeNative browser result clears the acceptance threshold. proof: gated repeat measurements and visual parity against the frozen reference.

## Acceptance criteria

- [ ] Native ThreeNative beats native Godot on uncapped steady-state FPS and stays at or below Godot's presented p95 for the matched scene. proof: two valid runs per runtime on the RTX 2080.
- [ ] ThreeNative web Wasm beats Godot Web on uncapped steady-state FPS and stays at or below Godot's presented p95 for the matched web preset. proof: two valid runs per runtime on the RTX 2080.

## Blocked on

- None. The shared quiet-host gate may delay measurements.

## Decisions

- Use the real scene and one physical machine for acceptance. Preserve preset counts and render resolution through optimizations.
- Treat historical rows as references. Fix the measurement path before using its data to choose optimizations.
