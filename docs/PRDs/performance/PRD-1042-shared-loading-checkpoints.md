# PRD-1042 — Custom loading work shares the frame budget

Status: PARTIAL

## Problem

A game can pace attachment and fetching, yet it must schedule the construction between them itself. Concurrent builders can each spend a full frame. Let a builder await yieldForLoading() between bounded pieces. Use the existing frame headroom, host yield and queue. Keep asset order and visual decisions in the game.

### Phase 1 — Share the existing frame queue

- [ ] Custom work yields behind a curtain and queues alongside attachments after reveal. proof: `pnpm vitest run packages/core/__tests__/streaming.spec.ts`
- [ ] A paused loop leaves no expired queue entries on resume. proof: `pnpm vitest run packages/core/__tests__/streaming.spec.ts`

### Phase 2 — Ship the public entry point

- [ ] The installed package exposes the checkpoint. proof: `node --input-type=module -e "import {yieldForLoading} from '@threenative/core'; await yieldForLoading()"`
- [ ] Search finds the public entry. proof: `pnpm capabilities:check`

## Blocked on

A game checkout with its full assets and a physical GPU for matched startup and frame measurements.
