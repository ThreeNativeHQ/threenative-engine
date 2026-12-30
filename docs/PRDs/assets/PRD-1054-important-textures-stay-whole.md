# PRD-1054: Important textures stay whole, all others compress by themselves

**Status:** IN PROGRESS
**Priority:** P2
**Complexity:** 4, LOW mode (5 files in `packages/assets`, no new system)
**Depends on:** PRD-351 (quality floor), PR #1087 (a model arrives with its pictures on the card)

## 1. Context

**Problem:** A game must choose for each model whether its color pictures may be compressed. People forget it, or they compress a weapon that fills the screen.

**What exists:** the asset compiler already compresses the pictures of each model, measures the result against a floor (SSIM 0.95, delta E 3) and keeps the original when no codec passes. Two things are missing:

1. `assets.models.textures.overrides` knows a slot and a codec, but no file. `assets.textures.overrides` already has a `glob`.
2. Nothing in the compiler knows which model is important.

**Measured in Omaha Beach (2026-12-29), color pictures without compression, with their smaller copies:**

| Models | Files | On the card |
|---|---|---|
| With a skeleton: all first-person weapons, soldiers, civilians, grenades | 13 | 414 MB |
| Without a skeleton: houses, furniture, bunkers, street and beach props | 100 | 1,651 MB |

A skeleton separates the two groups without a list. One file is on the wrong side: `arms.glb`, the weapons that lie on the ground.

**Owner's rule (2026-12-29):** secondary textures may be compressed when they still look good. Weapons, soldiers and enemies stay as they are.

## 2. Solution

- **The rule:** the color pictures of a model with a skeleton keep every pixel. All other models use the ladder and the floor of today. A lossless repack to fewer bytes and a `maxSize` of the project still apply.
- **Phones:** raw ASTC targets still compress all models, because a phone cannot hold these pictures uncompressed.
- **The exception:** `overrides` of models takes an optional `glob`, with the same meaning as in `assets.textures.overrides`. The first match wins, as it does there. `{ glob: "arms.glb", slot: "baseColorTexture", codec: "none" }` protects a model without a skeleton. A codec for a skinned model turns the protection off.
- **The report:** the build prints one line for each color picture of 1024 pixels or more that stays uncompressed: the file, its size on the card, and the reason (`skinned`, `override`, `jpeg`, `below-floor`, `not-smaller` or `block-size`).

No new option for the normal case. A game that sets nothing gets the safe result.

**Not in this PRD:** the web build of Omaha Beach copies its files itself, so the compiler does not see them. To move it needs its own test of the download size and the look.

## 3. Risks

| Risk | Answer |
|---|---|
| A game with skinned models gets larger files and uses more card memory than today | The report shows it, and one override turns it off. Measure the example games before the merge |
| UASTC passes the floor where ETC1S fails, and can double the download | Print the download size before and after in the report of the build |
| A hero object without a skeleton looks soft | The floor of PRD-351, and one `glob` |

## 4. Phases

### Phase 1: the rule and the exception
- `passes/model-textures.ts`: skip the color slots when the model has a skin and no override matches.
- `compile-config.ts`: accept and check `glob` for models.
- Tests that fail first: a skinned model keeps every pixel of its color, a static model does not, a `glob` changes each of them, and an unknown key still stops the build.

### Phase 2: the report
- `report.ts`: the line for each large uncompressed picture, with its reason.
- Test that fails first: one picture for each reason.

### Phase 3: proof
- The example games: download size and card memory before and after.
- Omaha Beach, on copies of `village/interiors.glb` and `village/street.glb`: close-up pictures before and after, and a blind judge.

## 5. Acceptance criteria

- [x] AC-1: without any setting, the color pictures of a skinned model leave the compiler with zero changed pixels.
- [x] AC-2: a `glob` protects a static model, and another one releases a skinned model.
- [x] AC-3: the build names each color picture of 1024 pixels or more that stays uncompressed, with its reason.
- [x] AC-4: the sizes of the example games before and after are recorded here.
- [ ] AC-5: a blind judge sees no loss at playing distance on the two files of Omaha Beach.

## 6. Results

**2026-12-30, pixel comparison (AC-1).** The 13 skinned files of Omaha Beach (weapons, soldiers, civilians, grenades) and `arms.glb` with one `glob` went through the new pass. Zero of 89.7 million color pixels changed, on a web target and on a desktop target. The relief and shine pictures were left out of this run.

| Cost of the protection | Web | Desktop |
|---|---|---|
| `cast.glb` | 24.38 to 24.71 MB | 24.38 to 35.42 MB |
| `village/people.glb` | 2.43 to 2.28 MB | 2.43 to 7.40 MB |
| The JPEG models | smaller, lossless repack | the same |

A desktop target takes no WebP from the cook, so a WebP color picture becomes a PNG there. It is larger on disk and equal in every pixel.

**2026-12-30, example games (AC-4).** The sizes do not change. Of the 24 tracked models in `examples/` and the templates, seven have a skeleton, and none of these has a color picture. This is read from the GLB files, not from a build. Models that a template downloads later are not in this count.

**2026-12-30, blind judge (AC-5, not passed).** `village/interiors.glb` and `village/street.glb` were compressed with the ETC1S tool of the game, without the ladder and the floor of this compiler. The judge saw square blocks and pink and olive blotches on a stone fireplace in two of three rooms, at normal size. The two street views showed none. The files also grew: 5.72 to 7.28 MB and 11.52 to 13.95 MB. So Omaha Beach keeps these two files uncompressed.

The compressed views ran at a higher render resolution than the others, so the test says nothing about general sharpness. 
**2026-12-30, the same two files through the ladder of this compiler.** It keeps the fireplace stone as it is, because ETC1S falls below the floor. That is the picture with the blotches. In both files it compresses one picture of 97 (`rubble`), and the others stay because KTX2 is not smaller than their WebP. The files go from 5.72 to 5.71 MB and from 11.52 to 9.11 MB. So on the web this rule protects the look, and saves almost no card memory for a game whose pictures are WebP already.

AC-5 stays open for one picture: `rubble` was not in a close-up view.

**Before Omaha Beach can use this compiler for its web build:** the compiler moves the scale of a quantized mesh into its node, and the game reads the mesh without the node. The telephone poles of `street.glb` disappeared in this test.

**Tests.** `packages/assets`: every file passes. `compile.spec.ts` needs Node 20: on Node 24.22.1 the process stops with `Check failed: (location_) != nullptr` near test 35. `develop` without this change does the same, 2 of 2 runs.
