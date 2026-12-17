# PRD-1003 — ScriptW census, and the moba game on ScriptW

**Status:** IN PROGRESS · **Owner:** João (2026-12-17) · **Follows:** PRD-985 (#924)

## Problem

Each ScriptW build stops at its first failing stage: bindings holes, then `SC0001` type errors,
then HUD lowering, then runtime `TN_NATIVE_*_UNSUPPORTED`. A new game finds its gaps one wave
at a time. `moba-threenative-poc` (an action-RPG kit game) hit three waves in one evening.

## Tasks

- [ ] T1 `run.mjs --census`: run every static stage report-only, print one deduped table, exit 1 on any hole. Spec test.
- [ ] T2 Shim gaps for moba: `@threenative/core/vfx`, `ctx.sceneResources` + `ISceneResourceOptions`, `assets.memo`,
      `AudioBus.stream`, `viewport.unprojectPosition`, `gpuPose`, `onTierChanged`, `WheelEvent` + listener options, `pose.ts` mesh guards.
- [ ] T3 HUD lowering accepts the moba HUD (`useState`/`useEffect`/`useRef`).
- [ ] T4 moba `--canvas --package` opens with the HUD; 60 s FPS logged.
- [ ] T5 Engine tarballs installed in moba; moba `pnpm test` green.

## Acceptance

- AC-1 `--census` on moba before T2 lists every hole in one run; after T2–T3 it reports 0.
- AC-2 The packaged moba player presents frames with the HUD on Linux X11.
- AC-3 moba `pnpm test` passes on the packed engine.
