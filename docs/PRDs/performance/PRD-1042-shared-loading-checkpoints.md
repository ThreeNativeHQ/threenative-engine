# PRD-1042 — Custom loading work shares the frame budget

Status: PARTIAL

## Problem

A game can pace attachment and fetching, yet it must schedule the construction between them itself. Concurrent builders can each spend a full frame. Let a builder await yieldForLoading() between bounded pieces. Use the existing frame headroom, host yield and queue. Keep asset order and visual decisions in the game.

The same consumer also coordinates external startup holds, crowd work before render, slowdown detection, dialogue gain and action rearming. Keep the menu's lazy import, quality tiers, clip selection, mix levels and pointer-lock policy in the game. The existing lossless web model pass stays unchanged because it excludes custom extensions and JPEG rewrites.

### Phase 1 — Share the existing frame queue

- [x] Custom work yields behind a curtain and queues alongside attachments after reveal. proof: `pnpm vitest run packages/core/__tests__/streaming.spec.ts`
- [x] A paused loop leaves no expired queue entries on resume. proof: `pnpm vitest run packages/core/__tests__/streaming.spec.ts`

### Phase 2 — Ship the public entry point

- [x] The installed package exposes the checkpoint. proof: `node --input-type=module -e "import {yieldForLoading} from '@threenative/core'; await yieldForLoading()"`
- [x] Search finds the public entry. proof: `pnpm capabilities:check`

### Phase 3 — Reuse scene lifecycle hooks

- [x] External load scopes preserve callbacks and overlapping holds. proof: `pnpm vitest run packages/core/__tests__/scene-helpers.spec.ts`
- [x] Crowds settle after the last step's matrices are ready. proof: `pnpm vitest run packages/core/__tests__/scene-helpers.spec.ts`
- [x] Two eligible slow windows raise a signal without changing quality. proof: `pnpm vitest run packages/core/__tests__/scene-helpers.spec.ts`
- [x] A scoped duck preserves the slider and overlapping reductions. proof: `pnpm vitest run packages/core/__tests__/audio.spec.ts`
- [x] A consumed action rearms on release. proof: `pnpm vitest run packages/core/__tests__/input.spec.ts`

## Acceptance criteria

- [x] The paired game loads the same geometry through the installed package. proof: [consumer fixture](https://github.com/ThreeNativeHQ/omaha-beach/pull/47) matched the original geometry hash across both orders.
- [ ] A complete game build passes the paired project checks. proof: [game PR](https://github.com/ThreeNativeHQ/omaha-beach/pull/47)

## Blocked on

A game checkout with its full assets and a physical GPU for matched startup and frame measurements.
