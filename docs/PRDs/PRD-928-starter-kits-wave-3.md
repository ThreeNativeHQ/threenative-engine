---
prd_contract: v1
---

# PRD-928 — Starter kits wave 3: eight genres on the test-lab look

**Status:** IN PROGRESS — 2026-11-29. 8 of 8 kits merged (portal-puzzle, planet-platformer, squad-commander, metroidvania, arena-fighter, roguelike, survival-crafting, turn-based-tactics). Phase 3 (visual judge per kit, assets check, finish) open.
**Priority:** P1 — owner request, 2026-11-28
**Complexity:** 9 (HIGH) — eight new kits in `packages/create-threenative/templates/`, four on new MCP maps
**Owner:** João
**Depends on:** PRD-922 (the classic-kit pattern; its loop stop rule names this wave). Related: PRD-929 (the same rules applied to the existing kits; a separate session and PR).

## Context

The owner, 2026-11-28, on a Tekken screenshot: "do we have starter kit for a game like this?". The answer was no:
`platform-fighter` answers `--genre fighting` with Smash rules (percent, ring-outs), not one-on-one rules (life
bars, rounds, block, sidestep). The owner then picked a batch: "lets do it all in a batch", and asked for a
DeepSeek audit of what the existing kits need.

Owner rule, same day: "a starter kit cant look like a real game ... we care about mechanics". The Mario kit
(`collectathon`, "Hop Garden") was the example. Every kit, new or old, uses the look in
`.claude/skills/starter-kit-development/SKILL.md` ("The two rules"): the mannequin, the metre-grid test-lab
material, procedural primitives and the procedural sky, with neutral mechanic names.

The reverse-engineer MCP maps **3D games only** (`threenative-reverse-engineer-mcp/AGENTS.md`). That rejects
the 2D sources first proposed (Street Fighter III `3sx`, Ikemen-GO, Cave Story, Brogue, OpenXcom). The sources
below are 3D.

## Kits

| Kit | Reference source (3D) | Card state | Core mechanics |
| --- | --- | --- | --- |
| `arena-fighter` | Bushido Blade decomp (`virtualonno/bushido`, PS1), fallback Power Stone decomp (`Subarasheese/powerstone-decomp`); hit-lag and hitstun from Smash (`super-smash-bros-vetritheretri`) | new map | 1v1 on a locked axis, sidestep off the axis, high/mid/low attacks, block by holding back, launcher and juggle, throw and throw break, life bars, round timer, best of three |
| `portal-puzzle` | GlPortal (`glportal`) | mapped | two linked portals on marked walls, momentum kept through a portal, a carried cube, a floor button, an exit door, a fall that resets |
| `planet-platformer` | Super Mario Galaxy 1+2 (`super-mario-galaxy`, `super-mario-galaxy-2`) | mapped | gravity toward the nearest body, run around a small sphere, jump between gravity fields, spin attack, launch star, star-piece pickups, fall-out reset |
| `squad-commander` | Pikmin 1+2 (`pikmin`, `pikmin-2`) | mapped | followers in a swarm, whistle to call, throw to a target, carry an object back with a carry count, follower loss, a day timer |
| `survival-crafting` | Luanti + Minetest Game (`luanti-org/luanti`, `luanti-org/minetest_game`) | new map | voxel dig and place with dig time per tool, inventory, a crafting grid recipe, health and drowning or fall damage, day/night with hostile spawns at night |
| `metroidvania` | Legacy of Kain: Soul Reaver (`legacy-of-kain-soul-reaver`), Metroid Prime decomp if a 3D map is reachable | mapped (+ optional new) | an ability-gated map, an ability pickup that opens a gate, a health upgrade, save points that respawn you, backtracking route |
| `roguelike` | Azure Dreams decomp (`thingstuffs/azure-dreams-decomp`, PS1), fallback Dark Cloud decomp (`TheMoonPeople/Chronicle`) | new map | turn-based grid steps, a random floor per descent, stairs down, items found on the floor, death resets the run to floor 1 |
| `turn-based-tactics` | UFO: Alien Invasion (`ufoaiorg/ufoai`, GPL, 3D) | new map | time units per soldier, cover that cuts hit chance, line of sight, reaction fire (overwatch), enemy turn, mission win or loss |

A source the scout cannot map to at least 10 grounded cards (scout brief guardrail) moves to its fallback; a genre
with no 3D source left moves to the report, never to an invented card.

## Phases

### Phase 1 — Kits on mapped cards (one lane per kit, `.claude/worktrees/kit-<name>`)

- [x] `portal-puzzle` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=portal-puzzle pnpm exec tsx scripts/verify-template-playtests.ts` on `fa13e9173`: 8/8 scenarios, fresh boot and the kit contract pass (2 written opt-outs); assets only `mannequin-combat.glb`; Gemini APPROVE round 2; fresh judge IMPROVEMENT
- [x] `planet-platformer` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=planet-platformer pnpm exec tsx scripts/verify-template-playtests.ts` on `010f0a459`: 11/11 scenarios, real-frame boot and the kit contract pass; p95 3.94 ms, 33 draws, 68,742 triangles; assets only `mannequin-combat.glb`; Gemini APPROVE round 2; fresh judge IMPROVEMENT
- [x] `squad-commander` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=squad-commander pnpm exec tsx scripts/verify-template-playtests.ts` on `f67760a97`: 10/10 scenarios, scaffold boot and 7 enabled contract rows pass (2 written opt-outs); assets only `mannequin-combat.glb`; Gemini APPROVE round 2; fresh judge IMPROVEMENT
- [x] `metroidvania` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=metroidvania pnpm exec tsx scripts/verify-template-playtests.ts` on `4822fa11f`: 12/12 scenarios, headed boot and the kit contract pass, exit 0; assets only `mannequin-combat.glb`; Gemini APPROVE round 2; fresh judge PASS

### Phase 2 — Kits on new maps (MCP release v0.10)

- [x] `arena-fighter` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=arena-fighter pnpm exec tsx scripts/verify-template-playtests.ts` on `d32375286`: 13/13 scenarios, real-frame boot and 7/7 declared contract rows pass; Gemini APPROVE round 2; throw and throw break not built (no 3D card grounds a grab throw, `bushido-blade` `sub-weapon-throw`)
- [x] `survival-crafting` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=survival-crafting pnpm exec tsx scripts/verify-template-playtests.ts` on `a4915deab`: 21/21 headed WebGPU scenarios, development boot and the kit contract pass, exit 0; red/green swim-out fix; assets only `mannequin-combat.glb`; fresh Opus review REJECT then APPROVE (Gemini out of quota)
- [x] `roguelike` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=roguelike pnpm exec tsx scripts/verify-template-playtests.ts` on `cef05071f`: 12/12 scenarios, real-frame boot and 6/6 enabled contract rows pass (headed NVIDIA WebGPU, exit 0); assets only `mannequin-combat.glb`; fresh Opus review APPROVE (Gemini out of quota)
- [x] `turn-based-tactics` passes its playtests and the kit contract. proof: `TN_TEMPLATE_ONLY=turn-based-tactics pnpm exec tsx scripts/verify-template-playtests.ts` on `4465c0e7c`: all headed WebGPU scenarios incl. the dead-mover lock fix (red then green), development boot and the kit contract pass; assets only `mannequin-combat.glb`; fresh Opus review REJECT, APPROVE, then a move-axis fix (Gemini out of quota)

### Phase 3 — Registration and review

- [x] All eight kits registered (`conventions.json`, `capabilities.json`, `build.spec` count, `pnpm scaffold:pin`, `pnpm sync:agents`). proof: `pnpm --filter create-threenative test` → `pnpm --filter create-threenative test` (publint --strict) exit 0; create-threenative unit tests 2652/2652 after the last registration (5314e915f, template count 37)
- [x] A fresh judge passes each new kit's headed WebGPU capture: mechanics readable, test-lab look, nothing broken. proof: judge verdict per kit in the PR → verdict table on PR #800 (8 of 8 PASS or IMPROVEMENT)

## Decisions

- 2026-11-28: the four Phase 2 sources are mapped in reverse-engineer MCP release v0.10 (PR ThreeNativeHQ/threenative-reverse-engineer-mcp#15, Gemini APPROVE round 2): `bushido-blade` 16 cards, `luanti` 19, `minetest-game` 14, `azure-dreams` 17, `ufo-alien-invasion` 17. No fallback was needed. The engine reads `releases/latest`, so no pin bump. Bushido Blade has no grab throw; the arena-fighter throw needs another card or is reported as a shortfall.

## Acceptance criteria

- [x] Each scaffolded new kit's `assets/` holds only `mannequin-combat.glb`. proof: `scripts/check-kit-assets.sh <kept root>` per kit → `check-kit-assets.sh` over a scaffold of all 8 kits: 8 `ok`, no FAIL
- [x] `create-threenative --genre tekken` scaffolds `arena-fighter`. proof: `templateForGenre("tekken")` is `arena-fighter` and `fighting` stays `platform-fighter` in `packages/create-threenative/__tests__/cli.spec.ts` (the `--genre` resolver): 9/9 pass
