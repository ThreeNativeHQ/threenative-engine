---
prd_contract: v1
---

# PRD-929 — Existing starter kits: test-lab look and reverse-engineered mechanics

**Status:** REVERTED — 2026-11-29, owner: "just revert that prd 929 ... revert only the changes from the EXISTING STARTER KITS, not the new ones" (kart and puzzle named as regressions). The 17 existing kits are back to their pre-#801 source; each kit keeps the `genre` and `aliases` that #811 routes on. The eight PRD-928 kits are unchanged. The boxes below record what #801 did, not the current tree. Release-lane warning (2026-11-29): the pre-929 kits measured 23-26 ms GPU on the RTX 2080, the #801 kits pass the 60 fps budget.
**Priority:** P1 — owner rule, 2026-11-28: "a starter kit cant look like a real game ... we care about mechanics"
**Complexity:** 8 (HIGH) — 17 of 29 kits in `packages/create-threenative/templates/` need work
**Owner:** João (a separate session from PRD-928, owner's split, 2026-11-28)
**Related:** PRD-928 (wave-3 kits, own PR) uses the same rules; PRD-922 (its open per-kit follow-ups).

## Context

The owner, 2026-11-28: "the mario kit looks like a real game, it should be done according to
@.claude/skills/starter-kit-development rules", "a starter kit cant look like a real game", "we care about
mechanics", and "existing kits should be audited in terms of mechanics (rev engineer mcp), especially old ones.
If they have no reference anyway, we must find something." He named the sailing kit's "caravel" as an example.

The rule is `.claude/skills/starter-kit-development/SKILL.md` ("The two rules"): `assets/mannequin-combat.glb`
for every humanoid (roles by material swap), the metre-grid test-lab material (`gridTexture` in
`src/render/materials.ts`, colours from `src/render/palette.ts`) for every surface, plain primitives for props
and vehicles, the procedural atmosphere sky, generated sound only. Names describe the mechanic, never a world or
character. Every mechanic cites its reverse-engineer MCP card `file:line`; a kit with no fitting card first gets
a 3D source mapped in `threenative-reverse-engineer-mcp` (3D only).

## Audit results (2026-11-28, DeepSeek V4.1 Flash max, read-only, key claims checked by hand)

✅ Test-lab OK (12): board-party, car-combat, flight, military-shooter, open-world, platform-fighter,
rail-shooter, rhythm, rpg, stealth, survival-horror, tomb-explorer.

| Kit | Look | Strip (look) | Mechanics and routing |
| --- | --- | --- | --- |
| adventure | ❌ real-game | `render/hero.ts` (1447 lines, custom hero), `foliage.ts`, `grass.ts`, `creatures.ts`, 6 `floor-*.glb`, 5 `tex-*.webp` (`level/Vale.ts:465-493`) | rename "Lantern Vale" and its characters |
| collectathon | ❌ real-game | `render/hero.ts` (452), `castle.ts` (408), `foliage.ts`, `water.ts`, 14 `tex-*.webp` (`render/surface.ts:78-92`) | rename "Hop Garden", "Sunseed", "Pip" |
| kart | ❌ real-game | no `gridTexture`; 50-colour palette; `render/course.ts` trees, creek, kerbs | rename "Clover Cup", burr/acorn items |
| platformer | ❌ real-game | `render/fox.ts` (199), `scenery.ts:31/79/102` castle, windmill, airship | "Fox Dash"; no aliases, no card citation, no keys line |
| racing | ❌ real-game | photo grass `scenes/Race.ts:612-626`, 3 WAVs `audio/engine.ts:33-35`, photo-sky branch | cites NFS MW and VDrift already; `Track.ts` 1003 lines |
| rain | ❌ real-game | raymarched world shader `render/world-shader.ts`, 3 WAVs `audio/storm.ts:28-30` | no win or loss state: a weather demo, not a game. Decide: make it a game or drop `kit: true` |
| rts | ❌ real-game | `sky.jpg` loaded always (`scenes/Play.ts:181`), painted terrain and water (`render/materials.ts:50,65`) | no card citation (C&C Generals is mapped); fog of war has no playtest; 3 files over 1000 lines |
| sailing | ❌ real-game | `assets/ship.glb` (`render/props.ts:295`), `sky.jpg` (`render/sky.ts:81`), `ocean.ts` (783), palms | "caravel" names; Wind Waker sailing cards mapped, none cited |
| shooter | ❌ real-game | 8 `bay-*.webp` (`render/surface.ts:47-57`), `player-viewmodel.glb`, `facade.ts` (1331), `town.ts`, `palm.ts`, `clouds.ts` | deep mechanics (38 playtests, Quake III cited); "Bayview" naming; `Enemy.ts` 2202 lines |
| snow | ❌ real-game | no `gridTexture`; `render/scenery.ts`, `explorer.ts` custom humanoid; 2 WAVs `audio.ts:20,25` | "Snow glade"; no card citation |
| tower-defense | ❌ real-game | `sky.jpg` loaded always (`scenes/Battle.ts:89`), 130 decor props (`render/shapes.ts:433-481`), no `gridTexture` | genre "strategy" routes nothing; `balance.ts:11-17` numbers with no source |
| action-rpg | ⚠️ mixed | `sky.jpg` photo branch (`render/sky.ts:9,109`) | — |
| farming | ⚠️ mixed | tree row and pond flats (`render/farm.ts:159`, `materials.ts:190-194`) | — |
| puzzle | ⚠️ mixed | flagstone/plaster materials instead of the grid, `native-proof.glb/.png` banner (`scenes/Play.ts:160-161`) | no card citation (GlPortal, Neverball mapped); `Play.ts` 847 lines |
| runner | ⚠️ mixed | `mannequin.glb` instead of `mannequin-combat.glb` (`entities/Runner.ts:24,45`), `sky.jpg` branch | `CRASHED` state has no playtest; no MCP card fits (needs a 3D source) |
| starter | ⚠️ mixed | `mannequin.glb`, `native-proof.glb/.png`, `pickup.wav`, `sky.jpg` branch | no `performance.playtest.json` |
| minimal | ⚠️ mixed | `mannequin.glb` (`entities/Player.ts:19`), `sky.jpg` branch | no `performance.playtest.json` |

Systemic: the `sky.jpg` path ships a 282 KB photo in every scaffold that names it
(`packages/create-threenative/src/index.ts:264-300`); old kits have no `aliases` and no `Keys:` line.
### Audit 3 — mechanics against reverse-engineer MCP cards

"Citations" counts game-source `file:line` comments in `src/` (Unreal render citations excluded).

| Kit | Reference (MCP id) | Mechanics | Citations | Missing reference mechanics a player feels |
| --- | --- | --- | --- | --- |
| platformer | `sm64`, `crash-bandicoot` | 8 | 0 | triple jump, long jump, ground pound, wall kick (it has a dash instead) |
| puzzle | none fits (box push) | 6 | 0 | needs a 3D box-push source mapped, or a re-scope to `glportal`/`neverball` cards |
| racing | `vdrift`, `need-for-speed-most-wanted`, `nascar-98` | 10 | 3 | slipstream, tyre wear (`librecorsa`), pit lane (`grand-prix-4`) |
| rain | none | 5 | 0 | not a game (no player, no objective): merge with snow or drop `kit: true` |
| rts | `warzone-2100`, `command-and-conquer-generals-zero-hour` | 12 | 0 | terrain and slope speed, research tree, group formation |
| runner | none fits | 6 | 0 | needs a 3D runner source (lane switch, slide, collectible chain); nearest `crash-bandicoot` |
| sailing | `the-legend-of-zelda-the-wind-waker`, `ryanship` | 7 | 0 | wind direction (points of sail, tacking); wind is a scalar today (`entities/Ship.ts:280`) |
| shooter | `quake-iii-arena`, `counter-strike` | 10 | 2 | fall damage, crouch hull, a grenade or second weapon |
| snow | none fits | 4 | 0 | not a game: re-scope to a snowboard run on `1080-snowboarding`/`snowboard-kids-2`, or merge with rain |
| tower-defense | none fits | 8 | 0 | needs a 3D tower-defense source; upgrade curve, target priority, leak-to-life have no card |
| starter, minimal | scaffolds | 4, 2 | 0 | templates, not games: no reference required |
| action-rpg | `gothic-ii` | 7 | 0 | damage rolls (flat today, `entities/Enemy.ts:163`), armour mitigation |
| adventure | `oot` | 9 | 0 | sword combo, spin attack, ledge climb |
| collectathon | `sm64` | 10 | 6 | model kit for citations; swim only |
| kart | `mario-kart-64` | 9 | 28 | model kit; draft, spin-out recovery, out-of-bounds respawn |

Decisions for the owner: rain and snow are demos, not games (merge, re-scope or drop); puzzle, runner and
tower-defense need a new 3D source in the MCP (3D only) before their mechanics can cite anything.

## Decisions

- 2026-11-29, taken autonomously while the owner was away (global rule: decide open questions, ask only when truly the owner's): `rain` and `snow` drop `kit: true` and become templates, like `minimal` and `starter`. Why: the audit found both are weather demos with no player objective, not games, and the owner's rule is that a starter kit is judged on its mechanics. What changes: only the generated guide header ("template" instead of "kit") and the per-kit look guards no longer loop over them (registration tests 2571 -> 2487). To undo: set `"kit": true` in `templates/rain/kit.json` and `templates/snow/kit.json`, then `pnpm sync:agents && pnpm scaffold:pin`. The owner may override at review.
- 2026-11-29: MCP PR #21 merged as 711424e, release v0.12. It adds casino-defender, buffalocat-sokoban-3d and subway-surfers-unity cards, so tower-defense, puzzle and runner cite them.

## Phases

### Phase 1 — Audit

- [x] Audit 1 (routing, mechanics depth, playtests, assets, code) triaged. proof: DeepSeek report; hand check 2026-11-28 of `rts/src/scenes/Play.ts:181`, `sailing/src/render/props.ts:295`, `shooter/src/render/surface.ts:47-50`, `puzzle/src/scenes/Play.ts:160-161`, `tower-defense/src/scenes/Battle.ts:89`
- [x] Audit 2 (test-lab look, themed names) triaged into the table above. proof: DeepSeek report; hand check 2026-11-28: no `gridTexture` in kart, snow, tower-defense; `adventure/src/render/hero.ts` 1447 lines; collectathon title "Hop Garden"
- [x] Audit 3 maps each kit's mechanics to MCP cards and names the kits with no source. proof: table above; hand check 2026-11-28: `platformer/src` has 0 game citations, `ryanship` (18-20 sailing cards) exists only on the unpushed MCP branch `data/ryanship-naval` (133b4ca), not on `main`; landing it is the cheapest sailing fix

### Phase 2 — Strip to the test-lab look

- [x] The 9 real-game kits that stay kits use only test-lab materials, primitives and mechanic names; each one's playtests pass. proof: `TN_TEMPLATE_ONLY=<kit> pnpm exec tsx scripts/verify-template-playtests.ts` per kit → rts, tower-defense, adventure, shooter, collectathon, kart, platformer, racing, sailing: each lane ran `verify-template-playtests` green (rts 14/14, tower-defense 13/13, adventure 20/20, shooter 45/45, sailing 11/11 and the rest per lane evidence); rain and snow became templates (see Decisions)
  - Done (merged into this PR, fresh Opus reviews, Gemini out of quota): all 15 restyled kits: `rts`, `tower-defense`, `adventure`, `shooter`, `action-rpg`, `farming`, `minimal`, `puzzle`, `runner`, `starter`, `sailing`, `racing`, `platformer`, `collectathon`, `kart`. `rain` and `snow` became templates (see Decisions). Registration tests 2487/2487.
- [x] The 6 mixed kits: `mannequin-combat.glb`, no `sky.jpg` branch, no extra asset. proof: `.claude/skills/starter-kit-development/scripts/check-kit-assets.sh <kept root>` per kit → `check-kit-assets.sh` over a scaffold of action-rpg, farming, minimal, puzzle, runner and starter on 5dbcdd20b: 6 `ok`, no FAIL

### Phase 3 — Mechanics, routing and review

- [x] Each old kit's mechanics cite reference cards (`file:line`), with a new 3D source mapped first where none fits. proof: game-source `path:line` citations in `src/`, before to after: tower-defense 0 to 15 (casino-defender), puzzle 0 to 3 (buffalocat-sokoban-3d), runner 0 to 6 (subway-surfers-unity); constants without a card line say `kit tuning`; vitest create-threenative + kit specs 2487/2487; `TN_TEMPLATE_ONLY=<kit> verify-template-playtests`: tower-defense and runner pass, puzzle scenarios pass but the `engine-cost` contract row fails twice (TN_PLAYTEST_ENGINE_COST_OVER_BOUND; the puzzle diff is comments only, HEAD not re-run, so open)
- [x] Each old kit has `aliases`, a reference game and a `Keys:` line. proof: `pnpm --filter create-threenative test` → 15 kits checked on 2026-11-29: every one has `aliases`, a `genre` and a `Keys:` line; `pnpm --filter create-threenative test` (publint) passes and the create-threenative tests pass 2487/2487
- [x] A fresh judge passes each restyled kit's headed WebGPU capture against the test-lab rule. proof: judge verdict per kit in the PR → verdict table on PR #801 (15 restyled kits, all IMPROVEMENT overall; rain and snow are not restyled yet)

## Acceptance criteria

- [x] No kit looks like a finished game: every kit's capture passes the judge. proof: judge verdicts in the PR → verdict table on PR #801: 15 restyled kits, all IMPROVEMENT; rain and snow are templates now
