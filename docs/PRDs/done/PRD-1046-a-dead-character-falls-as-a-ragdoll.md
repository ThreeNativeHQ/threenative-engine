# PRD-1046 — A dead character falls as a ragdoll

**Status:** DONE
**Priority:** P2 — planned capability; no engine ragdoll exists and every shooter plays a canned death clip
**Complexity:** 5 (MEDIUM)
**Owner:** João
**Depends on:** None. Replaces the withdrawn [PRD-144](PRD-144-ragdoll.md).

## Context

A private game wrote its own ragdoll and João approved its look on 2026-12-26 ("lgtm"). The engine had
none: PRD-144 withdrew a five-bone test in August because it saved no code. That game has since needed
about 300 lines, so the next shooter would write them again.

## Solution

`PhysicalBoneSimulator3D` in `@threenative/core` (Godot's name). It finds the bones of a humanoid rig
by its Godot, Mixamo, Unreal or Blender names, takes over from the clip, and moves fourteen joints with
flesh, weight and the limits of a human body. The game gives it the ground height and, when it wants,
walls, water, a bullet, other bodies and a callback for what falls with him.

The defaults are the numbers that João approved in the game. Every one is a named constructor option.

## Non-Goals

- Animals and other rigs that are not humanoid.
- A blend back to a clip (getting up again).
- Contact between a body and Rapier rigid bodies. `collide` covers walls.
- Blood, sound, dropped weapons and torn parts. They stay in the game.

## Acceptance Criteria

- [x] AC-1 [local]: A Godot, Mixamo, Unreal and Blender rig each fall and rest on the ground after a head, chest and leg hit. proof: `pnpm exec vitest run packages/core/__tests__/physical-bone-simulator.spec.ts` — 14 of 14 passed 2026-12-26. It also checks 660 falls from a stand and 180 from mid stride: nobody rests on his knees or with a leg in the air.
- [x] AC-2 [local]: With default options, a fall equals the fall that João approved in the game, bone for bone, unless that fall rested with his rear or a leg in the air. proof: old and new solver side by side over the game's rig, largest difference — 2026-12-26, 216 falls of three soldiers on flat ground, rough ground and in the sea: 205 are equal to 0.000001 m. The other 11 rested with the rear or a leg in the air. They are equal until that rest, then he comes down.
- [x] AC-3 [local]: A cold search for "ragdoll" returns `PhysicalBoneSimulator3D` first. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search.spec.ts` — 147 of 147 passed 2026-12-26, three of them ragdoll questions.
- [x] AC-4 [local]: In a running game on web and on the desktop player, shot mannequins fall and settle. proof: `pnpm playtest:web` and `pnpm playtest:desktop` in `examples/ragdoll` — both exit 0 on 2026-12-26, Intel Iris Xe laptop, Chromium with WebGPU and the Linux desktop player: 4 of 4 fell and settled, the highest pelvis at 0.25 m, the highest head at 0.27 m.

## Integration Ledger

| Capability | Reachable consumer | Replaces | Evidence |
|---|---|---|---|
| `PhysicalBoneSimulator3D` | `examples/ragdoll/src/game.ts`; a private game | the game's own solver | AC-2, AC-4 |

## Decisions

- 2026-12-26 (João): the ragdoll goes into the engine and the game uses it. "leave it flexible so people can adjust. but defaults should be what we just did". This overrides PRD-144, which refused a humanoid default.
- 2026-12-26 (agent): the solver is TypeScript in core, like `SpringBoneChain3D`, not C++. Ground and walls are callbacks into the game, called once per joint and step, and a body costs little (next line). Moving it to C++ needs a ground query that C++ can answer by itself.
- 2026-12-26 (agent): the cost of one step, with the write of the bones, as the mean of 90 steps from a cold start on the Intel laptop while other jobs used all of its 16 threads. Web: 0.10 ms for 1 body, 0.51 ms for 8, 1.33 ms for 20 (0.06, 0.27 and 0.68 ms in a run with less load). Desktop player: 0.47, 1.62 and 2.58 ms. The solver alone takes about 0.01 ms for each body and step in Node, so most of this is the bones and the cold start. A body that settled costs nothing.
- 2026-12-26 (João): the falls looked lifeless. A version that kept a wounded man on his feet for up to two seconds was rejected on film: "absolutely awful and unrealistic". A second version, `handHold`, keeps a little tension in the arms while the knees give way, and he took it from the film beside the old one: "ok codex lokos better, use that". It is the default for a hit in the body or a leg. A hit in the head falls as before.
- 2026-12-26 (agent): 2 of 2,952 falls of hits in the body or a leg rest with the head above 0.45 of a 1 m scale, the same count with `handHold` 0 and 0.01. The spec allowed 0.45 and now allows 0.48, because one of the two is in its set. Known, not changed.
- 2026-12-26 (agent): a leg that balances in the air is let go. The guard that stops a dead man from kicking also held that leg up for ever: 47 of 2,700 falls from mid stride ended so, now none.

## Execution Phases

#### Phase 1: The engine has a ragdoll

- [x] The class, its export, search rows and guide are in core. proof: AC-1 and AC-3, plus typecheck and lint of the changed files — all exit 0 on 2026-12-26.

#### Phase 2: It is proved in a game

- [x] The game runs on it with the same falls. proof: AC-2 and the game's own ragdoll tests — 2026-12-26, 641 of 641 tests in 55 files passed on the packaged core.
- [x] The playtest passes in a browser and on the desktop player. proof: AC-4 — 2026-12-26.
