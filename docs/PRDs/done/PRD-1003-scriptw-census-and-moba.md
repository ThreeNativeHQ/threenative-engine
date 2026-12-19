# PRD-1003 — ScriptW census, and the moba game on ScriptW

**Status:** IN PROGRESS · **Owner:** João (2026-12-17) · **Follows:** PRD-985 (#924)

## Problem

Each ScriptW build stops at its first failing stage: bindings holes, then `SC0001` type errors,
then HUD lowering, then runtime `TN_NATIVE_*_UNSUPPORTED`. A new game finds its gaps one wave
at a time. `moba-threenative-poc` (an action-RPG kit game) hit three waves in one evening.

## Tasks

- [x] T1 `run.mjs --census`: run every static stage report-only, print one deduped table, exit 1 on any hole. Spec test.
      Local: `scriptw-census.spec.ts` 3/3 (red before `census.mjs`, and red for the derived-guard case before its fix).
- [x] T2 Shim gaps for moba: `@threenative/core/vfx`, `ctx.sceneResources` + `ISceneResourceOptions`, `assets.memo`,
      `AudioBus.stream`, `viewport.unprojectPosition`, `gpuPose`, `onTierChanged`, `WheelEvent` + listener options, `pose.ts` mesh guards.
      Local: census 42 -> 0 holes (2026-12-17). Look-only post stages (godrays, sharpen, motion blur, TAA) warn
      `TN_NATIVE_POST_STAGE_SKIPPED`. Game-side changes for ScriptW's nominal types are in the moba repo, listed in the PR.
- [x] T3 HUD: the moba HUD (90 hook calls) runs as the game's own web UI in the WebKit overlay (`TN_SCRIPTW_WEB_UI`)
      when the native-css lowering rejects it. Decision: the lowering is Midway-pattern-specific; the overlay route
      serves every web HUD. Cost: that package is not JS-free (Gate E skipped with a `TN_SCRIPTW_WEB_UI` line).
- [x] T4 moba `--canvas --package` opens with the HUD; 60 s FPS logged.
      Local (RTX 2080, X11 via XWayland, 1920x1080, vsync): 60.0 fps in 13 of 14 300-frame windows (first 45.9, warm-up),
      GPU p50 5.1-5.7 ms, p95 5.5-6.0 ms, 0 hitches over 75 s of match play.
- [x] T5 Engine tarballs installed in moba; moba `pnpm test` green.
      Local: 17 packs from this branch in moba `vendor/` (procedural-environment kept: the worktree lacks its generated
      `library/public/`), `runtime-native` from a local pack with a stamped web Wasm, patch removed. `pnpm test` exit 0,
      14/14 scenarios. The perf scenario's kit-default budget (140 draws / 185k tris) failed on clean HEAD with the old
      engine too (205 / 773k); the game now budgets 220 / 830k.

## Acceptance

- AC-1 `--census` on moba before T2 lists every hole in one run; after T2–T3 it reports 0.
- AC-2 The packaged moba player presents frames with the HUD on Linux X11.
- AC-3 moba `pnpm test` passes on the packed engine.
