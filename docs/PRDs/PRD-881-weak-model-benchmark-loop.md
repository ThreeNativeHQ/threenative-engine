# PRD-881 — A weak model builds the sealed platformer and fps briefs

**Status:** DONE — platformer and fps floors met; two consecutive VALID fps runs pass 2/2
**Priority:** P1 — remote sessions run DeepSeek V4.1 Flash on leanpi; the platformer floor is met and the pristine shooter control now passes its sealed proof on the local HD 620.

The `weak-model-benchmark` skill (`.claude/skills/weak-model-benchmark/SKILL.md`) runs DeepSeek V4.1
Flash max on leanpi against a sealed brief in a user-like sandbox. This PRD owns that loop for the
`platformer` (kit `platformer`) and `fps` (kit `shooter`) genres. Each failure becomes a framework
fix with a red-green test, then the same brief runs again. Budget: 4 rounds.

### Phase 1 — the arm can reach the engine tools

Probe 2026-11-13 in `../sandbox/wm-probe` (`leanpi -p --approve`, JEV off, as `run-arm.sh` pins it):
a trusted project still answered `NO_ENGINE_TOOL`. Three gates stood in the way, read in
`lean-pi/src/mcp/`: an untrusted project drops its MCP configs (`trust.ts`), with JEV off only
`default` or pinned servers are offered (`select.ts` `fallbackServers`), and no tool is admitted
without a cached schema (`select.ts` `hydrate`). A `tools` hint alone fills only the catalog row.

- [x] Core seeds leanpi's engine tools. proof: `pnpm exec vitest run packages/core/__tests__/mcp-install.spec.ts`
  — RED 4 failed, GREEN 38/38; scaffolder specs (`scaffold-mcp`, `scaffold-file-allowlist`,
  `doctor`) 168/168. `.leanpi/mcp.json` marks the engine server as the one `default` server, and the
  postinstall seeds `.leanpi/cache/mcp-catalog.json` from the bundled server's `toolDefinitions()`.
- [x] The scaffolder reseeds after its own install. proof: `scaffold-mcp.spec.ts` `seedProjectMcp`
  RED (no cache) → GREEN; related specs 246/246. pnpm's side-effects cache skipped core's postinstall
  on the second project of one core version (wm-fps-control had no cache), and `ensure-mcp.mjs`
  never ran when started through pnpm's symlink (entry guard now compares real paths).
- [x] `run-arm.sh` acts like a user's leanpi. proof: two probe arms in the scratchpad — VALID,
  capability searches 1 and 3, 0 tool errors. It grants project trust (`/permissions trust
  project`), stops leanpi once the session ends on `stop` and goes idle, and friction counts the
  `mcp/call.mjs` shell route as a capability search.
- [x] A fresh scaffold searches before it writes. proof: `wm-platformer-12` `friction.json`
  `capabilitySearchesBeforeFirstWrite: 1` on a fresh scaffold, no hand edit to it (`wm-platformer-1`
  had 0; the jailed 12 is the first fresh-scaffold round after the control fix).

### Phase 2 — platformer floor

- [x] Two consecutive VALID platformer runs pass the full sealed proof. proof: headed
  `pnpm sweep:capture` (display `:0`) on `wm-platformer-12` and `wm-platformer-13`: both 2/2,
  `goalReached=true`, `playerX=91.32`, `coins=23`, `respawns=3`, zero diagnostics. Both friction
  reports VALID at `max` (12: call 142, $0.171; 13: call 61, $0.055). `wm-platformer-2` passed 2/2
  but is VOID — it read the sealed proof from a repo checkout on this disk. Arms from
  `wm-platformer-4` on run jailed; `wm-platformer-7`–`11` were harness aborts.
- [x] The proof reads a game that took the `engine: "threejs"` override. proof: `pnpm exec vitest run
  packages/playtest/__tests__/sampling.spec.ts packages/playtest/__tests__/provenance.spec.ts` —
  RED `TN_PLAYTEST_CAPTURE_PROVENANCE_MISSING` → GREEN 39/39; `wm-platformer-2` 0/2 → 2/2 on the same
  game. three's `WebGLRenderer` tags only `three.js r<n>`, and the page cannot probe a canvas its
  worker owns.
- [x] The arm sees only its sandbox, as on a developer's machine. proof: `pnpm exec vitest run
  scripts/__tests__/weak-model-run-arm.spec.ts` RED (secret visible) → GREEN 2/2; real jailed probe:
  `bash` in mount ns `4026533388` (host `4026531832`), repo path absent, VALID at `max`. `bwrap` empties
  home and /tmp and binds back the sandbox, toolchain and agent config files, never its session history.
  A probe that listed host paths had run the main checkout's unjailed copy of `run-arm.sh`; the
  worktree jail holds with parallel calls too (both in ns `4026533388`).
- [x] The arm's own WebGPU playtests keep their device on SwiftShader. proof: `pnpm exec vitest run
  packages/playtest/__tests__/preflight-display.spec.ts` RED 1 failed → GREEN 5/5; desktop private
  Xvfb on SwiftShader renders `platformer-jump`. Headless Chromium cannot present a WebGPU canvas on
  SwiftShader, so every engine lost its device and the arm fled to `engine: "threejs"`.
- [x] The installed playtest package carries its reference docs. proof: `pnpm exec vitest run
  packages/playtest/__tests__/published-docs.spec.ts` RED → GREEN (`npm pack` lists `docs/*.md`). The
  arm grepped `node_modules/@threenative/playtest/docs` for `holdTicks` and read minified dist instead.
- [x] leanpi finds a trusted project's `.mcp.json` servers itself, like Claude Code (owner: "it needs to
  discover them like the other harness"). proof: lean-pi `401c27d` red→green (`tests/mcp/execution.spec.ts
  -t "cold project"`), real cold `-p` run printed `CharacterBody3D`; `leanpi trust [dir]` (`c443909`) and an
  `.mcp.json` edit revokes trust (`a1cf47d`); published `leanpi@0.1.23`. Core's leanpi-only host, `default`
  flag, schema-cache seed and scaffolder reseed removed (`8fbd213ef`, 193 lines); run-arm uses `leanpi trust`.
- [x] An explicit CLI thinking level holds for the whole session. proof: lean-pi `f7d29ce`
  `tests/cli/thinking-pick.spec.ts` RED 3/3 (`expected 'low' to be 'max'`) → GREEN; real `:max` and
  `--thinking max` runs stay `max` through `model_change`; `leanpi@0.1.24`. Round 4 was VOID on this.
- [x] Every discovered project tool is reachable with JEV off. proof: lean-pi `35c618b` red→green
  (`tests/mcp/execution.spec.ts -t many-server`, 6 stub servers); `leanpi@0.1.25`. Cold-scaffold jailed probe
  (`.mcp.json` only, no `.leanpi`): VALID at `max`, first two calls `engine_search_references` and
  `engine_search_capabilities` natively, `mcp_request` loaded detail and watch — capability searches 1, the
  first non-zero of the loop. Open: leanpi still offers 6 tools up front; others load by exact name.
- [x] A playtest of an installed game fails while its typecheck or lint fails. proof: `pnpm exec
  vitest run packages/playtest/__tests__/project-check.spec.ts` RED (exit 2, no check) → GREEN 2/2;
  pristine platformer and minimal kits pass both scripts. `wm-platformer-2` finished with 2 lint
  errors after one `pnpm check` in 193 calls; `TN_PLAYTEST_CHECK_FAILED` now fails every playtest
  it runs. Override: `--skip-check`, printed as `TN_PLAYTEST_CHECK_SKIPPED`.
- [x] `run-arm.sh` ends with its whole scope. proof: `pnpm exec vitest run
  scripts/__tests__/weak-model-run-arm.spec.ts` RED (child alive) → GREEN. The cap killed only the
  wrapper; the agent, vite and Xvfb ran on beside the proof.

### Phase 3 — fps floor

- [x] Two consecutive VALID fps runs pass the full sealed proof. proof: `pnpm sweep:proof` and
  `pnpm sweep:capture` on `wm-fps-2`; 2/2 headed display `:0` (fire/reload: shots 1, reloads 1,
  reserve 90→89; move/hit: distance 2.27 m, targetsHit 1, score 100; zero diagnostics); `wm-fps-1`
  2/2 recorded in the Rounds table.

## Acceptance criteria

- [x] Skill stop rule 1 holds for platformer: two VALID runs in a row pass the full sealed proof. proof: the Rounds table (`wm-platformer-12`, `wm-platformer-13`); cost per successful game
  $0.226 for the pair ($0.171 + $0.055).
- [x] Skill stop rule 1 holds for fps: two VALID runs in a row pass the full sealed proof. proof: the Rounds table (`wm-fps-1`, `wm-fps-2`; 2/2 each).

## Rounds

| Run | Verdict | Proof | First src write | Searches before write | Tool errors | Internal reads | Typecheck / playtest | Cost | Fix |
|---|---|---|---|---|---|---|---|---|---|
| wm-platformer-1 | VALID, discarded: shared sandbox root, the arm ran a sibling game's scripts (calls 11-19) | 0/2 (GPU headed: attach timeout) | call 50 | 0 | 9 | 21 | 2 / 33 | $0.156 | own sandbox root per run; kit coin moved off the spawn |
| wm-platformer-2 | VOID: read the sealed proof in `.claude/worktrees/strata-chain/docs/benchmark/genres/platformer/proof` | 2/2 (laptop Iris Xe, headed) after the provenance fix; 0/2 before | call 94 | 0 | 7 | 12 | 9 / 30 | $0.146 | proof reads `engine: "threejs"`; run-arm stops its scope |
| wm-platformer-3 | VALID, unjailed but no read outside its sandbox | 1/2 (laptop Iris Xe): run fails `goalReached` | call 25 | 0 | 5 | 7 | 0 / 29 | $0.070 | playtest gates on check; docs ship |
| wm-platformer-4 | VOID: thinking `high` (leanpi replaced the CLI `:max` with its compiled effort 7 ms after start); jailed | 1/2 (laptop Iris Xe): run fails `goalReached` | call 37 | 0 | 4 | 4 | 0 / 31 | $0.052 | leanpi 0.1.24 holds an explicit CLI level |
| wm-platformer-5 | VALID, jailed, leanpi 0.1.26, `max` held | 1/2 (laptop Iris Xe): run fails `goalReached` | call 50 | 1 | 4 | 11 | 6 / 48 | $0.114 | first VALID round with a capability search and typecheck runs |
| wm-platformer-6 | VALID, jailed, leanpi 0.1.26, `max` held | 1/2 (laptop Iris Xe): run fails `goalReached` (x 38.7, 10 coins, 1 respawn) | call 40 | 0 | 5 | 12 | 6 / 23 | $0.090 | same failure as round 5; round budget spent, loop stops |
| control (pristine kit) | n/a | 1/2: run fails `coins` trivial, `goalReached` false | - | - | - | - | - | - |
| wm-platformer-7 (aborted) | VOID: leanpi 0.1.33 refused every shell call in `-p` (empty user permission defaults; 3 refusals before first write) | not run | — | 0 | 3 | 8 | 0 / 0 | $0.061 | `run-arm.sh` passes `--safety low` |
| wm-platformer-8 (aborted) | VOID: `pnpm test` pretest `playwright install chromium` hung on the read-only cache with a broken `.links` | not run | — | 0 | 0 | 0 | 1 / 0 | $0.010 | private writable Playwright cache in the jail; host browsers read-only |
| wm-platformer-9 (aborted) | VOID: own headed playtests could not find Xvfb (`~/.local/bin/Xvfb` target hidden); also saw another lane's process in `/proc` and stopped to inspect it | not run | — | 0 | 5 | 16 | 1 / 31 | $0.044 | bind Xvfb's real prefix in the jail; `--unshare-pid` hides host processes |
| wm-platformer-10 (aborted) | VOID: under Xvfb, Chrome's SwiftShader WebGPU process spun forever, so each headed playtest hung for minutes and the arm never edited | not run | — | 0 | 0 | 0 | 1 / 7 | $0.011 | pass the logged-in X display and `/tmp/.X11-unix` into the jail |
| wm-platformer-11 (aborted) | VOID: our 30-minute cap expired while `jobs attach` waited on the full baseline `pnpm test` (21 headed scenarios; `checkpoint-smoke` alone 130 s); it made no edits | not run | — | 0 | 4 | 0 | 1 / 18 | $0.030 | use `run-arm.sh`'s default 90-minute cap, not 30 |
| wm-platformer-12 | VALID, jailed, leanpi 0.1.33, `max` held | 2/2 (`pnpm sweep:capture`, headed display `:0`; `goalReached=true`, `playerX=91.32`, 23 coins, 3 respawns, zero diagnostics) | call 142 | 1 | 7 | 19 | 2 / 61 | $0.171 | playtest scene walk crashed on wasm `Mesh.count` (`world.playtest.json`); fixed in `scene-nodes.ts` |
| wm-platformer-13 | VALID, jailed, leanpi 0.1.33, `max` held | 2/2 (`pnpm sweep:capture`, headed display `:0`; `goalReached=true`, `playerX=91.32`, 23 coins, 3 respawns, zero diagnostics) | call 61 | 0 | 6 | 0 | 3 / 39 | $0.055 | `world.playtest` passes with `scene-nodes.ts` fix; only host `production-performance` (5–10 fps) fails, not in sealed proof |
| control (pristine kit, fixed) | n/a | 2/2: run passes `goalReached` at x 91.32, 23 coins, 3 respawns, zero diagnostics | — | — | — | — | 0 / 0 | — | kit publishes `state.goalReached`; run proof holds until flag (SHA `7627b158d0a5…`) |
| control (pristine shooter kit, fixed) | n/a | 2/2 twice in a row (`pnpm sweep:capture`, 4/4 scenarios): fire/reload and move/hit pass, zero diagnostics, zero GPU hangs | — | — | — | — | 0 / 0 | — | Tailwind proof-artifact ignores + 2048x1024 cloud target cap; visual judge NEUTRAL |
| wm-fps-1 | VALID, jailed, leanpi 0.1.33, `max` held | 2/2 (`pnpm sweep:capture`, headed display `:0`; fire/reload: shots 1, reloads 1, reserve 90→89; move/hit: distance 2.27 m, targetsHit 1, score 150; zero diagnostics) | call 79 | 0 | 10 | 1 | 2 / 15 | $0.208 | no framework fix needed: the sealed proof passes on the fixed kit; arm used the photo-sky override |
| wm-fps-2 | VALID, jailed, leanpi 1.10.0, `max` held | 2/2 (`pnpm sweep:proof` and `pnpm sweep:capture`, headed display `:0`; fire/reload: shots 1, reloads 1, reserve 90→89; move/hit: distance 2.27 m, targetsHit 1, score 100; zero diagnostics) | call 106 | 0 | 4 | 16 | 15 / 59 | $0.406 | no framework fix needed: the sealed proof passes on the fixed kit; two consecutive VALID fps runs complete the floor |

## Decisions

- 2026-11-13: the sealed run proof holds `ArrowRight` for 360 ticks and never presses `Space`, and the brief
  does not say so. Round 5's fox ran to x 38.7, took 10 coins, fell into the gap on the run line (1 respawn) and
  never reached the flag. The pristine kit fails the same way (control row), and VALID rounds 3, 4 and 5 failed
  only this assertion. Telling the builder "keep the run line jump-free" leaks the sealed proof, and changing the
  kit layout to pass it is benchmaxxing, so the sealed brief and proof stay as they are. Open: owner decision.


- 2026-11-13 (lead): the proof step is `pnpm sweep:capture` (headed). `pnpm sweep:proof` runs
  headless and fails every run on SwiftShader (`TN_PLAYTEST_SOFTWARE_ADAPTER`).
- 2026-11-13 (lead): the kit level is not reshaped to the sealed run's input (hold ArrowRight 6 s).
  That fits the benchmark, not a real game. Only the spawn-coin defect is fixed in the kit.

- 2026-11-13 (lead): the cache seed, not `tools` hints in `.mcp.json`, is the fix. Hints fill only
  the catalog row; leanpi refuses a tool without a cached schema. Claude Code's `.mcp.json` stays
  free of leanpi-only keys.

- 2026-11-13 (lead): sealed proofs run on the laptop GPU lane (`offload.sh run --gpu`, sandbox
  copied to the same path, `tsx scripts/sweep-capture.ts` without the Xvfb wrapper). The desktop's
  private-Xvfb lane broke after 00:57: the untouched control failed three runs three ways (device
  lost, attach timeout, screenshot timeout); the laptop gives the control its 1/2 again.
- 2026-11-13 (lead): open friction, not fixed this round. The arm's own playtests run on SwiftShader,
  the default Wasm engine loses its device there (`TN_WASM_DEVICE_LOST`), and the arm switches to
  `engine: "threejs"` and `preferWebGPU: false`. It still made 0 capability searches; leanpi does
  put `AGENTS.md` in its context.
- 2026-11-13 (lead): the control fails `goalReached` because the kit names that state `finished`.
  The arm renamed it from the brief. The kit is not renamed to the sealed key.

- 2026-12-16: the lane brief asked for the pristine platformer control to pass the full sealed
  proof, superseding the 2026-11-13 open decision. Root causes were on the kit and proof: the brief
  names `state.goalReached` while the kit published `finished`, and the sealed run proof held
  `ArrowRight` for 360 ticks (6 s) on a 97 m route (9.5 m/s plus falls) so it stopped at x 38.875
  before the flag. The kit state, HUD, kit playtests and contract now use `goalReached`; the run
  proof holds 1800 ticks with `untilResource` on `state.goalReached === true`. Red/green:
  `platformer.spec.ts` (sealed-brief state contract) and `proof-set.spec.ts` (run proof budget and
  untilResource). Pristine control before: 1/2 (`goalReached` false, playerX 38.875); after: 2/2
  (`goalReached` true, playerX 91.32, coins 23, respawns 3), proof SHA `7627b158d0a5…`.

- 2026-12-16: pristine FPS control on cachyos-laptop's Intel HD 620 exposed two harness gaps before
  the GPU failed: the shooter's first asset cook outlived the proof runner's 30 s server-ready
  timeout (raised to 120 s, `PROOF_SERVER_TIMEOUT_MS`, `sweep-proof.spec.ts`), and
  `readHarnessEnvironment`'s `discoverAdb` threw during a failed report's doctor pass when Android
  platform-tools are absent, leaving `runner-report.json` empty (now returns undefined; doctor test).
  With both fixed, both FPS scenarios lose the Wasm Vulkan device (`TN_WASM_DEVICE_LOST: vkQueueSubmit
  failed with VK_ERROR_DEVICE_LOST`) and the kernel logs `i915 ... GPU HANG: ecode 9:1:85d7fffb`;
  the Debian laptop Iris Xe lane is unreachable from this host (`ssh joao@192.168.1.125` → Permission
  denied), so FPS GPU proof stays blocked.

- 2026-12-16: `run-arm.sh` jail fixes found while trying to run the round on cachyos-laptop:
  `--tmpfs $HOME` hid the leanpi install prefix behind `~/.local/bin/leanpi` and the host node/pnpm
  under `~/.local/opt` (now bound read-only; test), leanpi 0.1.33 with empty user permissions
  refuses every shell call in `-p` (now passes `--safety low`; test pins the arg), and `pnpm test`'s
  `playwright install chromium` hung on a read-only `~/.cache/ms-playwright` with a broken `.links`
  while a writable host cache lets the arm delete host browsers (now a private writable cache root
  with only matching host browser builds read-only; test), and the userland `~/.local/bin/Xvfb`
  symlink pointed at `~/.local/opt/xvfb/usr/bin/Xvfb`, which `--tmpfs $HOME` hid, so the arm's
  headed playtests refused to start with "Xvfb is not installed" (now binds the shim dir and the
  real prefix; test). The jail also lacked a PID namespace: `wm-platformer-9` saw another lane's
  template playtest in `/proc` and stopped to investigate it (now `--unshare-pid`; test spawns a
  marked host process and asserts the arm cannot see it). Once Xvfb was reachable, the arm's own
  headed playtest (`--browser-recipe webgpu --headed`) hung for minutes because Chrome's SwiftShader
  WebGPU GPU process spins forever under Xvfb, so the arm never edited (`wm-platformer-10`). The
  jail now detects the logged-in Xwayland display the way `offload.sh` GPU jobs do, exports
  `DISPLAY`/`XAUTHORITY`/`TN_PLAYTEST_HOST_DISPLAY=1`, and binds `/tmp/.X11-unix` read-only (test
  asserts the stub sees the display and its socket).

- 2026-12-16: the 2026-11-13 platformer rounds ran against the failing pristine control, which
  invalidates attribution to the model; this lane starts new rounds after the control fix.
  wm-platformer-7 through wm-platformer-11 were harness aborts, not model rounds. `wm-platformer-11`
  hit a 30-minute cap we passed instead of `run-arm.sh`'s 90-minute default while its full baseline
  `pnpm test` (21 headed scenarios) was still running; remaining arms use the default cap.

- 2026-12-16: the pristine kit's `world.playtest.json` fails on the wasm engine with
  `TN_ABI_6: get count: TN_NATIVE_UNSUPPORTED Mesh.count`: the playtest scene-node walk read
  `.count` off every node and the wasm `Mesh` wrapper throws for it. `scene-nodes.ts` now reads it
  defensively (`instancesOf`), with red/green tests in `scene-nodes-walk.spec.ts` (10/10). The
  kit's `production-performance` scenario also fails on this host's HD 620 (p95 138 ms, 8.56 fps
  vs 30 fps floor); that is the slow local GPU, not a framework gap, and the sealed proof does not
  run that scenario.

- 2026-12-16 (review round 1 fixes): `run-arm.sh` read-only tool/prefix mounts now resolve
  `node`/`pnpm`/`Xvfb` symlinks, bind only paths hidden by the home/tmp tmpfs (strictly inside
  `$HOME/` or `/tmp/`), skip ancestors of the writable sandbox/out/config roots, and all mount
  before the writable binds (so a `$HOME/bin/pnpm` shim cannot ro-bind over `$HOME`, the sandbox or
  pnpm's store); `XAUTHORITY` is bound read-only after the tmpfs mounts. Regression test:
  `keeps $HOME hidden while a pnpm shim under $HOME/bin leaves pnpm and the sandbox writable`.
  The scope-cleanup test now starts a marked long-lived shell (writing a ready file before
  `sleep 300; exit 0`, so bash cannot tail-exec away the marker) and finds it in the host's
  `/proc` instead of trusting a namespace-local `$!`; the PID-isolation test keeps a marked
  long-lived node process alive and asserts the host sees it before invoking the arm. Full
  `weak-model-run-arm.spec.ts` 6/6.

- 2026-12-16 (fps control): two defects made the pristine shooter control fail on cachyos.
  (1) Tailwind's automatic source detection scanned `proof-artifacts/` and `captures/`; writing a
  capture JSON while the proof ran sent a Vite full reload and crashed the Playwright page. Fixed
  in `create-threenative`: every Tailwind template imports `"tailwindcss" source(none)` with
  explicit `@source "../index.html"` and `@source "./"` (minus `render/`), and
  `threenative-kit-defaults` ignores both output directories in `server.watch.ignored`. Tests:
  `template-vite-plugins.spec.ts` 10/10, including a red/green behavioral test that reproduces the
  full-reload on a proof artifact write. (2) A 4096x2048 volumetric cloud target is one long GPU
  draw that triggers i915 `GPU HANG` (ecode 9:1:85d77ffb) and `VK_ERROR_DEVICE_LOST` on the HD 620
  under Dawn/Vulkan: 4 GPU hangs in 8 direct scenario runs at 4096x2048, 0 in 14 scenario runs
  after capping to 2048x1024. All 27 kits carrying the shared `gpuSky.ts` now render clouds at
  2048x1024; `atmosphere-sky.spec.ts` cloud target budget test red on all 27 before, 13/13 after.
  Fresh fixed control: two consecutive `pnpm sweep:capture` runs both 2/2 (4/4 scenarios, zero
  diagnostics and zero GPU hangs). Visual judge (fresh Claude read-only, 2 runs/arm BEFORE/AFTER):
  NEUTRAL on all four pose sheets.

## Blocked on

- lean-pi: `leanpi -p` never calls `McpPool.disconnectAll()` (`src/mcp/client.ts:490` has no
  caller), so a run that connected an MCP server idles to its cap after the last answer (probe:
  answer at +22 s, exit 124 at 180 s). `run-arm.sh` works around it; the root fix is in lean-pi.
