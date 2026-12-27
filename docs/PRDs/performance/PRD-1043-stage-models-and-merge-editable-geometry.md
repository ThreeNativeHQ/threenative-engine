# PRD-1043 — Stage models and merge editable geometry

Status: PARTIAL

## Problem

A shared cached scene cannot be handed out to independent callers that reparent its nodes. A download-only prefetch still leaves the decoder and first texture upload on the critical path. Separately, compact merged buffers lose the constant offset needed to move a whole piece by vertex number.

### Phase 1 — Keep mutable models independent

- [x] A scoped queue starts a configured loader once per staged path, handles synchronous reentry and delivers the original error to the owner. A second demand gets a fresh scene. See model-queue.spec.ts.
- [x] Decoded scenes join the existing renderer upload queue. One shared promise suffices when two builders only read the same kit.

### Phase 2 — Retain editable ranges

- [x] An optional verticesPerPart on mergeParts reserves fixed ranges for indexed geometry. Padding transforms with the local origin. Index offsets, colours, UVs and normals follow the same layout. Omission preserves compact packing.
- [x] Refuse mixed indexing and short or invalid ranges. Widen the index across 65,535 vertices. See merge-parts.spec.ts.

### Phase 3 — Keep each piece on locally changing terrain

- [x] Bind world-space position and instance buffers to a ground callback. Refresh nearby pieces once per anchor and merge adjacent writes. See ground-offsets.spec.ts.
- [x] Move beach bounds, radius and timber decisions into the consuming adapter. Two overlapping edits on 19 real-mesh beds used 74 ground queries instead of 18,722, with identical output bytes and upload ranges.
- [x] Reject cross-range indices and invalid UV layouts. End outstanding handoffs and stop queued texture submissions on scene disposal. The external loader retains ownership of its transport and resources.

## Acceptance criteria

- [x] The Omaha consumer removes the global loader and bespoke buffer writer. The 20 original pebble geometries across 19 beds produce identical index, position, normal, UV and colour bytes on two controlled layouts. The paired PR records measurements.
- [ ] Verify a complete cold landing, restart and terrain deformation on the packaged game with target hardware. Keep existing quality and frame limits.
