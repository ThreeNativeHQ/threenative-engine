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

### Phase 4 — Reuse the editable plane for sampling and drawing

- [x] Cache increasing X and Z axes on packed planes. Read live Y values and retain the original triangle diagonal, including exact cell boundaries. See plane-grid.spec.ts.
- [x] Select intersecting rows from cached coordinates. Support opt-in conservative row clipping, source index changes and restoration. Keep camera, overview, shadow and coastline policy in the game.
- [x] Check the paired consumer on stretched strips with generated heights and camera motion. Compare row ranges, visible sea indices and 200,000 height queries.

### Phase 5 — Share placement and incremental instance uploads

- [x] Use InstancedBatch.pose() for local transform composition in both engine builders and the four consumers in the game. Verify matrix parity against Object3D.
- [x] Give complete rewrites and individual edits distinct upload methods. Reuse addRange for adjacent edits in either order. Retain unrelated records until renderer consumption. See instance-updates.spec.ts.
- [x] Exercise footprint wraparound and crater compaction with live sand particles. Check pending ranges and submitted byte counts on synthetic input, with game visibility and lifetime choices left to the game.

## Acceptance criteria

- [x] The game that uses it removes the global loader and bespoke buffer writer. The 20 original pebble geometries across 19 beds produce identical index, position, normal, UV and colour bytes on two controlled layouts. The paired PR records measurements.
- [ ] Verify a complete cold landing, restart and terrain deformation on the packaged game with target hardware. Keep existing quality and frame limits.
