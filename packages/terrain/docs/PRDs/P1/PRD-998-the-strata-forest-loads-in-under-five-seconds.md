# PRD-998: The Strata forest loads in under five seconds

Status: PARTIAL. Owner, 2026-12-16: "work also on this loading time ... aim for < 5 second. Use asset
streaming, asset cooking, whatever is available to squeeze this load time." Work rides on PR #937
(branch `perf/strata-loop`), the session's one PR.

## Goal

`GameState.timeToReadyMs` for `?world=forest` is under 5,000 ms: the median of 5 cold-profile runs on
the RTX 2080, real display (x=1920), with the same world, look and walk. The work lands in the engine
(`packages/`) wherever the engine can decide it, so every game loads faster without code of its own.

## Baseline

`q-warmfix-1..5` (real display, `0f842e0302`): `timeToReadyMs` 13.9 to 23.9 s. Timeline of
`q-warmfix-1`: load start 0.39 s, entered 3.44 s, compile settled 4.02 s, framework ready 4.05 s,
ready 15.38 s. So 11.3 s sit in the game's holds (`strata-collar`, `strata-props`, `strata-spawn`),
the held warm-up and the image gate. `TN_STARTUP_OFFSCREEN_BYTES` reports 24 MB awaited, 3.2 MB of it
off screen.

### Phase 1: measure where the held 11 s go

- [x] The engine reports each startup hold's start and settle time and the gap from the last hold to
  the reveal (`TN_STARTUP_HOLDS`), so any game sees which hold costs its load. Unit-tested.
  `StartupReadiness.holdTimings` and the reveal log; red-green `startup-readiness.spec.ts` 41/41.
- [x] Baseline runs with the per-hold report; the PRD names the top costs in ms.
  `holds-1/2`: ready 14.3 and 14.7 s; `strata-spawn` 9.8 and 9.9 s, `strata-props` 6.3 and 6.4 s,
  `strata-collar` 0.35 and 0.39 s, after the last hold 1.45 and 1.5 s. Phase stamps (`phase2-1`, ready
  15.7 s): page load and scene entry 3.25 s; prop assets, surfaces and textures 1.7 s; far forest and
  meadow generation 0.77 s; decode of 431,949 baked records and compile of 70,764 live ones 0.53 s;
  grounding every instance with `preparePose` 3.3 s (5.9 s in `phase-1`); the spawn data, prewarm and
  ground joins after attach about 4 s. Top three: the spawn joins after attach, grounding, page load.

### Phase 2: cut the measured costs in the engine

A main-thread CPU profile of the load (`profile-load.mjs`, unminified build, real display) shows the
main thread busy for about 18 of 19.5 s, so every cut below is CPU time taken off one serial path.

- [x] The prop ground query casts its collider ray only where the drawn ground has no answer
  (`sceneProps.ts`, example and the four starters that carry it). proof: `groundAt` inclusive CPU
  2,027 -> 1,326 ms (`load2` -> `load3` profiles); kit specs 129/129 and preview specs 63/63 pass.
- [x] The collar relief skips its 7x7 cliff scan off talus, where the talus product is 0 anyway
  (`terrain.ts`, example and five starters). proof: a byte comparison of old and new `writeRelief`
  on three synthetic grids with 1,100 talus texels finds 0 different lanes; `writeRelief` inclusive
  CPU 1,483 -> 1,179 ms.
- [ ] One box per measured cost, each with its red-green test and a before/after `timeToReadyMs`
  over 5 runs. Candidates to check against the measurement, not assumed: spawn admission of 502,713
  instances (`TN_ADD_SLICES` 3.26 s at 8 ms slices), awaited off-screen bytes, prop cell prewarm,
  collar build, the image gate's stable-frame window.

## Acceptance criteria

- [ ] Median `timeToReadyMs` under 5,000 ms over 5 cold-profile real-display runs; every loop walk
  passes; the walk GPU p95 holds PRD-994's result; a fresh visual judge returns NEUTRAL on the
  reveal and walk frames.
