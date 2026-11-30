# PRD-944 — Stress lab: the Godot 4.7 arm

**Status:** DONE — the measured Godot row is recorded and visible on the dashboard.
**Owner:** João · 2026-11-29
**Depends on:** PRD-770 (the fair window, the ledger and the Unreal arm this arm copies).

## Why

Owner, 2026-11-29: "Any idea of a quick benchmark like the squares rotating we have against godot, but that better represents a real game?" and then "please do stress lab ported to godot then". The cube load test (`benchmark/godot-load-test`) measures draw submission only. The stress lab is a mid-size open-world frame: a town in a forest, a skinned crowd, physics, fires and torches. It already has a ThreeNative arm, a vanilla three.js arm and an Unreal arm. A Godot arm on the same scene gives a speed claim against Godot that a reader can check.

The arm is `sandbox/stress-lab-godot/`. `stress.gd` builds the `real` preset at runtime from the Unreal arm's mesh export (`stress-lab-unreal/tools/export_meshes.mjs`). `tools/run.py` reuses the Unreal arm's quiet-host gate, measure lock, 120-frame window metrics and mean.

### Phase 1 — the same scene, the same work

- [x] The Godot scene matches: the same seeded layout, counts, colours and lights as `Stress.ts`, and a fresh visual judge reads CLOSE at orbit second 10. proof: `sandbox/stress-lab-godot/judge/verdict.md`. Done 2026-11-29: the random state after the build is 4151088404, the same as a replay of the `Stress.ts` call order. The built counts equal the preset. A fresh Opus judge read OVERALL CLOSE (all five criteria CLOSE).
- [x] Godot reports main and shadow draws and triangles as separate fields, from `RenderingServer.viewport_get_render_info`. proof: `python3 tools/run.py selftest`. Done 2026-11-29: selftest ok. An ungated smoke run read 861 main and 1262 shadow draws, and 2.109 M main and 4.082 M shadow triangles. The Wasm arm's main pass is 2.11 M.

### Phase 2 — a measured row on the dashboard

- [x] `stress:loop record --engine godot` takes the arm, and the Overview puts "Godot 4.7, matched look" in the virtual-shadow group. proof: `pnpm exec vitest run scripts/__tests__/stress-loop.spec.ts scripts/__tests__/stress-dashboard.spec.ts scripts/__tests__/stress-fair.spec.ts`. Done 2026-11-29: red 2 of 33 (the spec refused `godot`), then green 57 of 57.
- [x] A `tnmatched` uncapped row, the mean of two gated runs on the RTX 2080, is recorded with `--engine godot --variant "tnmatched&uncapped"`. proof: [ledger row #414](../../stress-loop/ledger.json) and the Overview bar under Virtual shadows. Runs 1 and 4 averaged 192.16 fps, 6.845 ms presented p95, 5.397 ms CPU p95, and 3.501 ms GPU p95. Main and shadow passes measured 856 and 1,110 draws and 2.109 M and 3.679 M triangles. Run 2 captured zero rendered frames, and run 3 was void with foreign load averaging 14.77.

## Blocked on

- None.

## Decisions

- 2026-11-29, coordinator: a new PRD, not a fourth phase on PRD-770, because a PRD has at most three phases (`docs/PRDs/AGENTS.md` R5).
- 2026-11-29, coordinator: the arm runs the release export template, because a debug build is several times slower (PRD-066).
- 2026-11-29, coordinator: Godot 4 has no three-split sun mode. It draws four 2048² cascades (16, 48, 96 and 160 m) against ThreeNative's three clip levels. The split shadow counts show the extra pass.
- 2026-11-29, coordinator: physics is Jolt (Godot 4.7's default) with the same 300 bodies of 4 kg. ThreeNative uses Rapier.
- 2026-11-29, coordinator: Godot runs physics, scripts and rendering in series on one thread. So its CPU frame is their sum (`CpuTime`), not the slowest thread as in Unreal. `Performance.TIME_PROCESS` is a per-second maximum, so `stress.gd` stamps the main loop from the tree and renderer signals.
- 2026-11-29, coordinator: the sky is a clear procedural gradient, because Godot has no stock clouds. The judge reference is the 2026-11-10 ThreeNative frame from the Unreal pair, because the stress lab had no install on 2026-11-29.
- The Godot row uses a native Linux release export with Vulkan Forward+. ThreeNative Wasm rows use the browser. Read the rows as cross-runtime references and keep the shadow workload differences visible.
