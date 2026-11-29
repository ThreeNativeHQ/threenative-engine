---
prd_contract: v1
---

# PRD-929 — Existing starter kits: test-lab look and reverse-engineered mechanics

**Status:** PARTIAL — 2026-11-28. Audits 1 and 2 are done and hand-checked; audit 3 (mechanics to MCP cards) is running.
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
Audit 3 (each kit's mechanics against MCP cards, and a 3D source for kits with none) fills the mechanics column
when it lands.

## Phases

### Phase 1 — Audit

- [x] Audit 1 (routing, mechanics depth, playtests, assets, code) triaged. proof: DeepSeek report; hand check 2026-11-28 of `rts/src/scenes/Play.ts:181`, `sailing/src/render/props.ts:295`, `shooter/src/render/surface.ts:47-50`, `puzzle/src/scenes/Play.ts:160-161`, `tower-defense/src/scenes/Battle.ts:89`
- [x] Audit 2 (test-lab look, themed names) triaged into the table above. proof: DeepSeek report; hand check 2026-11-28: no `gridTexture` in kart, snow, tower-defense; `adventure/src/render/hero.ts` 1447 lines; collectathon title "Hop Garden"
- [ ] Audit 3 maps each kit's mechanics to MCP cards and names a 3D source for each kit with none. proof: per-kit table added here

### Phase 2 — Strip to the test-lab look

- [ ] The 11 real-game kits use only test-lab materials, primitives and mechanic names; each one's playtests pass. proof: `TN_TEMPLATE_ONLY=<kit> pnpm exec tsx scripts/verify-template-playtests.ts` per kit
- [ ] The 6 mixed kits: `mannequin-combat.glb`, no `sky.jpg` branch, no extra asset. proof: `.claude/skills/starter-kit-development/scripts/check-kit-assets.sh <kept root>` per kit

### Phase 3 — Mechanics, routing and review

- [ ] Each old kit's mechanics cite reference cards (`file:line`), with a new 3D source mapped first where none fits. proof: citation count per kit + its playtests
- [ ] Each old kit has `aliases`, a reference game and a `Keys:` line. proof: `pnpm --filter create-threenative test`
- [ ] A fresh judge passes each restyled kit's headed WebGPU capture against the test-lab rule. proof: judge verdict per kit in the PR

## Acceptance criteria

- [ ] No kit looks like a finished game: every kit's capture passes the judge. proof: judge verdicts in the PR
