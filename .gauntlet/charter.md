# Narva city assets quality charter

## Goal
Revamp the complete modular city-war kit to the realistic AAA visual quality demonstrated by the user's three reference images and make the final assets accessible in the Cloudflare shared library.

## Constraints
Preserve all 76 existing module identifiers, validated controls, material override semantics and named connectors. Cover all asset families visible in the references. Use metres, +Y up, +Z front and the 40 m transport grid. Keep geometry editable. Fetch new textures and scans through the ThreeNative Asset MCP. Use Poly Haven scans or existing procedural vegetation. Preserve other agents' edits. Work on assets/narva-city and existing PR #847. Publishing assets is authorized. Merging source requires user direction.

## Quality bar
Compare the full atlas, each asset family, and representative street-level close-ups to image-1.png, image-2.png and image-3.png in /home/joao/.codex/attachments/79cac9fd-c802-47c6-bd11-21bb7153c127/.
Require credible architectural silhouettes, actual window and door depth, detailed damage and exposed structure, surface-specific PBR response, consistent physical texture scale, localized weathering, convincing vegetation and seasonal transitions, connected terrain and streets, and believable small props and vehicles. Flat placeholder faces, stretched scans, toy-like silhouettes, floating seams, generic bright flecks and low-detail hero objects fail. A gain over the baseline alone is insufficient.

## Evidence method
Use the existing Asset Library viewer and exported GLBs. Capture matching full views and close-ups in headed Chromium using the WebGPU browser recipe and record adapter.info. At least two captures per comparison arm. Save evidence here and user-visible screenshots in Downloads/ThreeNative-Asset-Library/Narva.
Run procedural package typecheck and build, relevant Narva and Cloudflare catalog tests, glTF validation, socket and finish override checks. Check final live catalog browse, thumbnails and bytes after publication. Fresh read-only critics inspect artifacts and supplied references, using the exact skill critic protocol. A whole-artifact critic must judge every family and overall integration before completion.

## Baseline
Source commit 9cafaff36. Existing 76-item atlas and live-library screenshot preserved in evidence/baseline. Earlier checks proved asset delivery and limited visual improvements. They did not prove the whole-kit AAA bar. Fresh baseline review pending.

## Budget
No user time, token, cost or round limit. No fixed round count.

## Termination conditions
1. Bar passed by a fresh whole-artifact critic with required evidence.
2. User stop or an explicit user budget is exhausted.
3. Verified hard external blocker.
4. Two consecutive whole-artifact rounds yield no meaningful improvement and evidence explains why further rounds are unlikely to help.
5. Continuing requires destructive, deceptive, unauthorized or policy-violating action.
A stop before PASS leaves the AAA objective incomplete and identifies the highest-value next action.

## Owner reference update and scene reuse
On2026-12-02 the owner supplied references/assembled-quality.png as the visual quality target and references/scene-structure.png as the full-scene structure. These refine the existing bar; the original three sheets remain the modular coverage requirement. Match the second image's raised fortress west of the river, central bridge and opposite checkpoint, industrial/rail corridor beyond the east bank, dense apartment foreground and commercial/parking foreground west. Use the first image for believable materials, construction, water response and scene coherence, without replacing the structure reference's winter/thaw setting. Rebaseline: wave10/map-review has16matched captures and fresh overall FAIL (modest IMPROVEMENT from original).

Prioritize large visible terrain, skyline, architecture and transport corridors before further small-prop details. Existing biome and other kit content may be mixed into the assembled scene only. Reuse current Cloudflare records; create no duplicate submissions for reused assets. Keep Narva standalone pieces and source IDs stable. The scene contains editable named instances/provenance; update its existing catalog record.
