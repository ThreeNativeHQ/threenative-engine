---
prd_contract: v1
---

# PRD-1037 — Track Three.js C++ coverage and close parity gaps

**Status:** PARTIAL — both acceptance criteria remain open.
**Priority:** P1 — shared Three.js API gaps send games back through JS and obscure native correctness.
**Owner:** João
**Depends on:** PRD-960 (completed)

## Goal

Every Three.js operation reachable through TN should run in the owned C++ engine on desktop and in that engine compiled to Wasm on web. Keep argument conversion and platform I/O thin. Count JS implementations, stubs and unproven paths as open work. Preserve game imports and observable behavior.

The native registry describes bindings. The PRD-960 sweep describes behavior on exercised shapes. Neither proves execution ownership. A shared Material implementation or TSL dispatch can be native without an individual class binding. A registered function can still defer to JS. Count these signals separately.

## Implementation order

### Phase 1 — Inventory

- [x] Publish the pinned upstream inventory with per-surface rates and stable missing IDs. proof: `pnpm --filter @threenative/three-native coverage:cpp` → 1,279 of 2,726 core IDs, 45 sweep candidates, exit 0
- [x] Reject newly missing or lost IDs against a previous report. proof: `node --test packages/three-native/scripts/cpp-coverage.test.mjs` → 1 passed, clean comparison accepted and missing Vector3.add rejected

### Phase 2 — Establish execution evidence

- [ ] Check a freshly built C++ registry against the committed snapshot in CI and compare the report against the base revision. proof: native registry CI job and coverage regression check
- [ ] Trace direct, shared, factory, TSL and addon paths on both targets. Require a native implementation location and an exercised receiver and overload for credit. proof: native and Wasm conformance runs with a JS fallback control

### Phase 3 — Close gaps

- [ ] Move remaining JS computation into C++ by shared cause, retaining the existing facade. proof: native and Wasm execution reports with no uncovered or fallback IDs
- [ ] Resolve observable mismatches and previously untested signatures. proof: PRD-960 sweep and differential fixtures for uncovered shapes


### Fail-closed differential sweep (required before automated gap closure)

The current `packages/three-native/tests/compatibility/sweep.ts` can report a false fix: `runCases` skips a member if its owning class fails construction and skips inputs refused by upstream, while the baseline check passes the set of **generated** case IDs to `compareBaseline`. A known gap may therefore be marked fixed even though its behavior was never compared. This is a verified source-level risk, not a claim that a particular previous run was false.

- [x] Ratchet actual comparison outcomes, not generated IDs. Record explicit constructor probe verdicts, per-case IDs and per-target outcomes (compared/pass, mismatch/throw, upstream-refused, class-blocked, unsupported or unrun). A previously failing ID is fixed only after a successful comparison of the same receiver and signature on the required target(s). Preserve the existing removed-ID guard. proof: 12 sweep tests passed, including a one-target pass that cannot close a gap. Both targets generated identical IDs. Ten setComponent cases stayed unrun on native instead of clearing.
- [x] Add red/green tests for a known gap still generated but skipped because its class is unavailable or upstream refuses the input, a removed ID, and a genuine successful comparison. Only the last may count as a fix; a supported but untested signature remains unresolved. proof: api-sweep.spec.ts failed before verdict tracking and passed all 9 tests after it.
- [ ] Keep the pinned denominator and per-target registry, actual C++ execution and behavioral-parity receipts separate. Report unknown/skipped routes explicitly; do not credit generic object-return markers as proof of deep state or identity where those are observable. The loop must not declare 100% until both acceptance criteria are met without unexplained skips.

### Evidence checkpoint on Three.js and @types/three 0.188.0

- The freshly built native registry matched the snapshot. The scanner found 1,279 of 2,727 direct core IDs on Node 24.22.1. A diagnostic rerun on the integrity-checked, unpatched npm tarball reproduced 2,726 core IDs. The workspace patch adds BatchedMesh.threeNativeBatchedVelocityPatch and nine incremental WebGPU methods. Retain all ten. The immutable local ID comparison and removed-binding regression passed.
- The Wasm ABI test module now exports the memory the facade reads. The sweep records per-case outcomes separately from receiver probes. Unobserved effects and generic object matches remain unresolved. Independent review caught constructor ID collisions, unobserved effects, numeric edge cases and unsafe baseline replacement.
- After fixing Object3D.lookAt and updateMatrixWorld return values, 230 of 16,385 Wasm cases moved from mismatch to pass with matching transforms. No other outcome changed. The check remains red with 1,498 gaps including 70 failed class probes. There were 6,740 unsupported comparisons, 4,562 class-blocked cases, 405 refusals and 240 untyped methods. All 45 historical binding overlaps reproduced.
- Both native ABI return checks failed before the fix and passed afterward with the transform assertions. Native fixtures retained 96 passes and 111 blocks. The full native signature sweep, route execution traces, CI base comparison and clean final parity remain open.
- The next batch changed BufferGeometry.addGroup, clearGroups and setDrawRange to return undefined. Native geometry_shapes failed three return checks before the fix and passed afterward with group contents and draw range checked. The same 16,385 Wasm cases showed 299 more passes and no other verdict changes, reducing gaps from 1,498 to 1,199. The registry and all 207 native fixture outcomes stayed unchanged. The full sweep still fails.

### Paired sweep

Run `node --import tsx packages/three-native/tests/compatibility/sweep.ts <abi-module.js> --native <tn-native-engine-tsl-js> --out <private-report.json> --check packages/three-native/tests/compatibility/sweep-baseline.json`. The native test executable uses the desktop V8 adapter with the player math default and core-webgpu facade. The Wasm test uses bindWebEngine. Each report records the build hashes, case digest, source revision, verdicts, constructor probes and ABI names observed during the operation.

Both targets ran 16,385 identical IDs. Wasm had 3,549 passes and 1,199 gaps. Native had 3,537 passes and 1,185 gaps. 3,537 passed on both. The paired check failed. The existing TSL corpus still matched all 52 graphs. Independent review found that helper traffic can mask JS computation. ABI names diagnose routing only. 619 Wasm passes and 584 native passes recorded no crossing. All routes still need implementation evidence.

The shared Object3D rotation setters, applyMatrix4 and updateMatrix now return undefined. With non-default inputs and observed quaternion, transform and matrix values, 184 native and 161 Wasm mismatches became passes. Another 23 Wasm updateMatrix cases gained state checks. All 184 pass on both targets. No other verdict changed across the same 16,385 IDs. There are 3,721 paired passes, 1,001 native gaps and 1,038 Wasm gaps. Native scene and geometry_shapes passed. Fixture results and registry IDs stayed unchanged. The paired check still fails.

Independent review exposed identity-only rotation probes and missing observer provenance. The receipts now hash the runner and observers. Replaying the original binaries and corrected builds with identical checks for Euler synchronization, local matrices and world dirtiness yielded 322 native and 299 Wasm fixes. All 16,385 existing IDs kept their post-fix verdicts. Of 174 added shapes, 138 passed on both and 36 remain class-blocked. That gives 3,859 paired passes from 16,559 generated IDs. All 13 sweep unit tests passed.

The native-engine job checks the fresh registry and compares it to the base registry using the same pinned scanner. The step passed locally against b994567a07 with the isolated build path. All 18 native-engine scope tests passed. Hosted CI remains unverified on the draft.

### BatchedMesh bounds

The same six empty and populated bounds comparisons failed before and passed after adding the C++ methods and fields. Independent review found the world box, frustum and matrix precision gaps. Their five cases passed on both targets after fixing object-level bounds and matching float32 instance storage. No other verdict changed. The 16,565 cases now give 3,870 paired passes, 996 native gaps and 1,033 Wasm gaps. The precise Box3 option remains unverified. The native batched_mesh, scene and geometry_shapes checks passed. The 207 fixture outcomes stayed unchanged and 75 related unit tests passed.

The fresh registry now covers 1,283 of 2,727 core IDs (47.05%). All 7,084 inventory IDs remained present. A truncated base report previously passed. The r188 inventory fingerprint now rejects it, and the scanner regression and local CI base comparison passed. Independent review confirmed the recorded IDs and both five-case reductions.

### Executed bindings and clone parity

For isolated test builds, configure both CMake trees with `-DCMAKE_CXX_FLAGS=-DTN_TEST_BINDING_SITES` and rebuild the two sweep targets. The per-case sites record the entered C++ binding at its registration line, separately from ABI traffic. A getter used by a JS method can produce a site, so site counts do not establish ownership. The JS Vector3.add control had no site. Both targets entered bindings_scene.cpp for BatchedMesh.computeBoundingBox and bindings_material.cpp for StorageTexture.clone.

After syncing develop through 3c5bc8c49f, both storage texture clones threw on both targets. Capturing the class name by value fixed the dangling pointer. Independent review found version inheritance. After two source updates both clones now start at version one and retain their shared source and independent offset. Only these two cases changed in each paired repair. Native scene and geometry_shapes passed, 96 fixtures passed and 111 remained blocked, and all 52 TSL graphs matched.

The 15 sweep tests passed. Optional, null and undefined forms added 1,794 IDs and preserved all 16,565 prior verdicts. The 18,359 IDs now include 4,096 paired passes. The additional inputs revealed 15 more gaps on each target, leaving 1,048 Wasm gaps and 1,009 native gaps, including 70 failed constructor probes per target. There are 7,848 unsupported Wasm and 7,899 unsupported native comparisons, 4,752 class-blocked cases and 673 upstream refusals per target. The generator separately reports 240 untyped methods and 1,501 ungenerated classes, methods or signatures. The full sweep remains red.

### Geometry bounds and normals

Both targets failed 88 checks for geometry bounds and normals. The shared bindings now return undefined. Empty WireframeGeometry leaves position absent. The sweep checks bounds, normal values, attribute identity and version changes. Independent review identified two additional morph cases. Both failed before the sphere calculation included absolute and relative morph positions. On 18,361 identical IDs, 90 mismatches became passes per target with no other verdict changes. The 4,186 paired passes still leave 960 Wasm and 921 native gaps, plus unsupported and blocked cases.

A partial position update moved a relative morph endpoint to X = 15 outside a sphere ending at 10. The regression failed before the grow shortcut deferred to full recomputation. All 11 native geometry checks and 63 focused TypeScript tests passed. The package typecheck passed.

### BufferAttribute update ranges

The observer retains the live updateRanges array through a seeded mutation and checks identity, length, start and count. A no-op and a replacement array both fail. Native already returned undefined for addUpdateRange, so observing the effect established 55 native passes before the C++ change. With the same observer hash and all 18,361 IDs retained, returning undefined in the shared bindings fixed 66 Wasm and 11 native mismatches. No other outcome changed. The paired total reached 4,252. The sweep remains red with 894 Wasm and 910 native gaps.

All 64 focused tests and the package typecheck passed. The fresh registry matched at 1,283 of 2,727 direct core IDs, and native fixtures retained 96 passes and 111 blocks.

### Camera projections and live views

PerspectiveCamera and OrthographicCamera expose the C++ view fields through the shared facade. The projection methods now return undefined. The sweep checks view identity, edits, disabled offsets, both matrices and non-finite results for zero dimensions. Of 65 failures per target, 63 mismatches and two throws became passes on 18,391 identical IDs. Independent review identified assignment and copy replacing a retained view. Eight more cases failed, then passed on both targets with the prior verdicts unchanged. The facade preserves the supplied object and detaches old views. This proves those cases only. The internal fields do not increase direct binding coverage.

All 71 focused tests and the package typecheck passed on Debian. Native camera culling, orthographic projection, scene and geometry_shapes passed. The registry matched and the inventory retained 7,084 IDs. Native fixtures retained 96 passes and 111 blocks. The 18,399-case sweep has 4,325 paired passes, 859 Wasm gaps and 875 native gaps. It remains red. Unsupported, class-blocked and upstream-refused shapes remain open.

### Skeleton poses and palette reads

The C++ binding now exposes init and returns undefined for pose, update and calculateInverses. A palette read resolves pending renderer work without computing a new pose. The facade keeps the same Float32Array through updates and replaces it on init. Review caught a pending update overwriting the initialized palette, a getter erasing local edits and an observer reading the array too late. The regression tests failed before the corrections and passed afterward. The two-bone cases now check held values immediately, local and world matrices, inverse matrices, quaternion and scale.

On 18,405 identical IDs, seven mismatches and two throws became passes on each target. No other verdict changed. The 4,334 paired passes include 887 of the original 1,728 Wasm failures. The check remains red with 856 Wasm and 872 native gaps. Skeleton clone, bone textures and disposal are still open. The fresh registry matched at 1,284 of 2,727 direct core IDs. All seven native skeleton and GPU bind checks passed. Native fixtures retained 96 passes and 111 blocks. The 75 focused tests and package typecheck passed on Debian before the final internal registry snapshot refresh.

### Paired C++ method entries

The isolated trace builds now record the compiler's source location inside the method. 1,133 passing signatures across 16 method names have one matching binding and the same first C++ body on both targets. The binding and body must operate on the object identified by a separate getter. Ambiguous calls stay open. These are signature observations, not a count of fully verified inventory routes.

Independent review caught a receiver ambiguity, repeated measurements and a boolean-only world update check. Negative controls reproduced the gaps. The sweep now checks parent, receiver and child matrices and dirty flags. Review confirmed the three fixes. All 18,405 verdicts per target stayed unchanged, with 4,334 paired passes, 856 Wasm gaps and 872 native gaps. The baseline check remains red. Typecheck, 74 focused tests, scanner regression, registry comparison, native scene and geometry_shapes passed. All 52 native TSL graphs matched. Native fixtures remain at 96 passes and 111 blocked. Direct core stays at 1,284/2,727.

### Material disposal

All 13 exercised material classes returned null instead of undefined. The shared C++ binding now preserves the void return. The observer checks duplicate registration, callback receiver, event type and target, target reset, listener removal, version and name. Independent review caught one-shot dispatch. Its negative control failed before the observer checked listener retention and a second disposal with a fresh event.

Replaying the same strengthened observer against both saved pre-fix binaries and both rebuilds moved exactly 13 mismatches to passes on each target. All 13 have matching receiver and C++ implementation traces. Across 18,405 cases, 4,347 now pass on both targets and 1,146 have paired method entry evidence. The baseline check remains red with 843 Wasm gaps and 859 native gaps. Typecheck, 75 focused tests, C++ material, scene and geometry_shapes, registry snapshot and inventory comparison passed. Native fixtures remain at 96 passes and 111 blocked.

### Explicit texture UV matrix updates

Seven texture classes lacked a readable matrix and explicit updateMatrix. The shared C++ method uses Matrix3.setUvTransform and updates the same owned matrix. Negative controls catch no-op and replacement implementations. Independent review caught that a second getter could refresh a stale array before observation. Snapshotting retained elements immediately exposed seven Wasm mismatches. The nonshared Matrix3 view now reads engine memory by index. Retained reads, numeric descriptors and array iteration failed before their fixes. Automatic renderer updates and matrix overrides remain open.

All 14 cases moved to pass on both targets with identical observers and no other verdict changes. There are 4,361 paired passes across 18,405 cases, 1,153 paired method traces and 914 of 1,728 initial Wasm gaps now passing on both targets. The baseline check remains red with 829 Wasm gaps and 845 native gaps. The fresh registry and inventory comparison passed at 1,286/2,727 direct core bindings. Typecheck, 112 focused tests and C++ material, scene and geometry_shapes passed. Native fixtures remain at 96 passes and 111 blocked.

### Scene hierarchy effects

The sweep now observes return identity, sibling order, parents, event order and payloads, and child transforms for add, remove, attach, clear and removeFromParent. Negative controls rejected a no-op, a different return object and incorrect reparenting. Review found that a cached world matrix could pass attach. The new control reproduced it and now fails when attach skips the world update. Retained children array behavior remains open.

All 1,357 previously opaque cases passed on both targets with matching C++ entries and receiver identities. Prior outcomes and execution IDs were preserved. Paired passes rose to 5,718/18,405 and paired method traces to 2,510. The baseline remains red with 829 Wasm gaps and 845 native gaps. Regenerating only the ignored-field table from the texture sweep removed seven resolved matrix warnings. The table comparison passed without changing the baseline. Typecheck, 137 focused tests, C++ scene and geometry_shapes, registry and inventory comparison passed. Native fixtures remain at 96 passes and 111 blocked.

### Axis and coordinate transforms

For 23 receivers the sweep now checks local and world rotations, translations, quaternion application and coordinate conversion. It detects a wrong axis, a returned copy and incorrect quaternion multiplication order. Review found that equal point and position inputs could hide an incorrect conversion. After reproducing it, the sweep separates the inputs and checks the parent and camera matrices and dirty flags.

All 690 formerly opaque cases passed on both targets. Of 290 additional unit-axis and nonidentity quaternion cases, 230 passed and 60 remain class-blocked. The earlier cases and all earlier paired execution IDs were retained. Of the 920 additional paired passes, 712 have matching C++ traces. Wasm still computes 207 XYZ rotations in JS and one quaternion trace includes multiple crossings. These are open. The totals are 6,638 paired passes in 18,695 cases and 3,222 paired method traces. The baseline remains red with 829 Wasm gaps and 845 native gaps. Typecheck, 182 focused tests, C++ scene and geometry_shapes, registry and inventory comparison passed. Native fixtures remain at 96 passes and 111 blocked.

### Geometry transform state and ordered traces

For 23 geometry receivers the sweep compares mutated position, normal and tangent arrays, versions, identity, bounding boxes and spheres. Negative controls caught no-op transforms and stale bounds. All 575 previously opaque cases passed on both targets and all earlier outcomes stayed unchanged. Of 18,695 cases, 7,213 now pass on both targets. The baseline remains red with 829 Wasm gaps and 845 native gaps.

The single-binding check still matches 3,222 cases. A separate ordered trace requires a unique named call immediately followed by the binding and the first method entry on the same receiver. Independent review confirmed that its 3,933 matches include every single-binding match. The additional 711 include geometry calls that also read attributes. Tests reject repeated calls, intervening dispatches, wrong receivers and duplicate sites. These totals overlap. Typecheck, 206 focused tests, C++ material, scene and geometry_shapes, registry and inventory comparison passed. Native fixtures remain at 96 passes and 111 blocked.

### Curve lengths and cache invalidation

The shared bindings return undefined for arc-length updates and empty path lengths. C++ distinguishes an uninitialized cache from a computed empty array. Review caught a false pass for a repeated cache read. The negative control failed before moving a control point and now detects stale lengths at the same division count.

On both targets 19 mismatches became passes in the same 18,702 cases, including populated paths and a populated spline. All seven new cases pass. The original empty spline is still refused upstream. Paired passes reached 7,235, with 814 Wasm and 830 native gaps. All prior implementation IDs remain, with no new implementation claims. Typecheck, 142 related tests, scene and geometry_shapes, registry and inventory checks passed. Native fixtures stayed at 96 passes and 111 blocked.

### Buffer component reads and writes

The sweep checks the returned receiver, retained array before any reread, storage type, version and component values. Review caught false passes for an array that refreshed on read and an incorrect storage type. A Float16 midpoint rounded twice before the fix. Unit and Wasm checks reproduced the error and passed after conversion at the public precision. Twelve normalized and plain read comparisons matched on both targets.

With the strengthened observer held fixed, Wasm gaps fell from 872 to 793 and native stayed at 889. The native count includes 59 newly exposed Uint8Clamped failures, four previously credited on scalar reads and 55 formerly opaque. The V8 adapter omits the type tag and remains reserved by #1032. The 7,781 paired passes out of 18,702 include 948 of the original 1,728 Wasm gaps. Of 4,003 ordered signature matches, 3,285 matched the single-binding rule. JS shadow reads remain open for execution ownership.

Typecheck and 191 related tests passed. Fresh registry, inventory, scene and geometry_shapes passed. Native fixtures stayed at 96 passes and 111 blocked. Both full sweeps remain red.

### Line distances

Line, LineLoop and LineSegments compute line distances in shared C++. Both targets failed all 11 callable cases before the change. Review and the first implementation run exposed stale browser geometry queries. The revised adapter refreshes retained position data and invalidates the attribute cache. All 11 cases passed with matching ordered execution traces, including a second call after editing the retained array. The default LineLoop without positions remains refused upstream.

Paired passes reached 7,792/18,711. Wasm has 791 gaps and native 887. Ordered C++ signature matches reached 4,014 without losing earlier matches. Direct bindings reached 1,288/2,727. Typecheck, 191 related tests, five raycaster checks, scene, geometry_shapes, scanner regression and fresh registry checks passed. The native fixture comparison retained 96 passes and 111 blocks. Neither acceptance condition is complete.

### Method samples, vector arithmetic and attribute copying

Add `--inventory <after.json>` to the paired sweep with the fresh scanner output. The report joins matching ordered C++ traces to the pinned method owner and retains the exercised receiver in each signature. It lists routes without a sample and signatures without proof separately. Independent review verified that the initial join assigned 4,014 matches to 49 method IDs without changing any verdict. A sample leaves other overloads, receivers and fallback paths open.

The vector comparisons check components, receiver identity and argument contents. Independent review exposed a false pass when both operands were identical. Distinct vectors, a unit normal and interior interpolation now catch those failures. The expanded comparisons include 283 new vector cases. JS arithmetic gains no C++ credit.

The copyAt comparison exposed five Wasm failures with a four-component destination and three-component source. A retained view returned 0 instead of 10 for the fourth value. Uploading the destination width from the source offset fixed all five. Across the same 18,994 cases no other verdict changed. Five newly observed native clamped copies remain wrong. Paired passes reached 8,391. Wasm has 791 gaps and native 892. All previous passing IDs remain green. The 4,064 matching ordered traces now sample 50 of 7,084 inventory IDs. 7,034 lack samples and 14,930 generated signatures lack ordered method evidence. Both acceptance checks remain open.

Typecheck and 196 related tests passed. Debian passed 796 package tests with three scriptw checks skipped after installing the core dependencies. Independent review confirmed the five Wasm repairs without losing earlier passes or traces. The generator check passed separately on desktop.

### Bulk attribute writes and clamped storage

Both targets lacked 91 callable set and copyArray shapes. Raw writes now run in shared C++, which checks the span before changing storage. The first repair passed 83 on both. Review exposed array-like records, explicit undefined offsets, DataView, half rounding and unnecessary whole-buffer uploads. Targeted controls now cover those paths, including a two-element update that had sent all 3,000 elements. All 22 callable oversized-write probes agreed on RangeError and preserved contents. Original upstream refusals remain visible. Rejected calls in the facade do not prove C++ execution.

The Wasm view descriptor wrote four 64-bit words into space for three. A regression reproduced corruption of the adjacent handle and passed after reserving 32 bytes. Shared U8 storage now preserves clamped writes, including ties to even. The C++ typed write test failed before the change and passed after it. Wasm cleared 17 clamping mismatches. The V8 adapter still needs to identify and return the clamped view after the coordinated base update. All 95 native clamped failures stay open.

The expanded sweep passed 8,578 of 19,319 cases on both targets. Wasm has 790 gaps and native 922. Every earlier case ID and passing verdict survived. Across the original 91 failures and subsequent controls, unresolved clamped inputs changed from missing or throwing to mismatching and received no credit. Ordered C++ matches reached 4,229 across 52 sampled inventory IDs. Direct bindings reached 1,290 of 2,727. Both full checks still fail.

Typecheck, 202 related tests, 11 native geometry checks, scene, geometry_shapes, the scanner regression and fresh registry verification passed. Native fixtures retained 96 passes and 111 blocked. Independent review led to the smaller upload and DataView fixes.

### Texture clone identity and upload history

The first clone probes exposed five Wasm failures and four native failures. Shared C++ now clones texture state, retains shared sources where upstream does and gives depth textures fresh storage. The browser uses the engine source and avoids canvas readback for empty arrays and volumes. Construction with pixels no longer adds an upload. The array texture keeps its wrapR value.

Independent review caught the difference between a sized null volume and an omitted image. A second control caught missing native image depth on both volume shapes. The explicit null GPU allocation in the raw V8 adapter still reports dataReady false. Both public facades preserve upstream source state. Empty volumes can receive copies without uploading missing pixels. The raw material_slots regression failed during repair and passed unchanged afterward.

Both targets passed all eight exercised clone cases with ordered C++ traces. Across 19,320 cases, 8,586 passed on both, up eight with no prior passing ID lost. Wasm has 788 gaps and native 920. There are 4,237 ordered matches across 53 sampled method IDs. Direct core bindings reached 1,291 of 2,727. The global check still fails including unsupported-field table drift. No baseline refresh.

Typecheck and 303 related tests passed. Native scene, geometry_shapes, data_texture_bytes, both V8 texture tests and the fresh registry check passed. Native fixtures retained 96 passes and 111 blocked. The isolated V8 build lacked Dawn headers for the renderer. Three texture-copy checks passed standalone, and the renderer translation unit compiled with cached Dawn headers and separately under Emscripten. GPU rendering remains unverified.

### Texture disposal

Seven receivers returned null and changed upload counters during disposal. All seven now agree on both targets with C++ dispatch, including listeners during and after repeated disposal. The public texture and shared source versions stay unchanged. A standalone texture retires its GPU allocation for every watching renderer. Render target attachments remain under target control.

Review reproduced two regressions in the first fix. A shader could bind the same texture twice across a disposal. A retained draw could mistake a retired view for a current one, including after a public version reset. The stable shader identity and independent renderer revision passed those negative controls and both V8 texture tests. All 52 TSL graphs matched. The six updated player texture assertions passed in the V8 sweep host. The full player and GPU rendering remain unverified.

Typecheck and 807 package tests passed on Debian with three optional skips. Both renderer translation units compiled, native scene and geometry_shapes passed, the registry matched and native fixtures retained 96 passes and 111 blocked. Of 19,320 paired cases, 8,593 passed, including 960 of the original 1,728 Wasm gaps. No prior passing case regressed. The full check still fails with 781 Wasm and 913 native gaps. Ordered C++ traces now match 4,244 cases across 54 sampled method IDs. Neither acceptance condition is complete.

### Scene copies and indirect offsets

Both targets passed 117 hierarchy copies and 138 scalar indirect cases. All 23 array offsets still fail. The engine copies children and publishes each clone before childadded. Game data and clip arrays stay on the JS wrappers and earn no C++ credit. Review exposed incorrect metadata when listeners inserted children or mutated the source. A circular child also attached despite an error. The stronger case failed on both targets before each fix and passed afterward. V8 event delivery still needs an iterator check after the coordinated base update.

Typecheck, 212 focused tests, 14 native tests, scene and geometry_shapes passed. The registry matched and fixtures retained 96 passes and 111 blocked. Paired passes rose by 345 to 8,938 of 19,321. No prior pass regressed. The check remains red with 781 Wasm and 889 native gaps. Ordered C++ traces match 4,382 cases across 55 sampled method IDs. Another 7,029 inventory IDs have no sample. Neither acceptance condition is complete.

### Path and Shape drawing

The new observations cover currentPoint identity, ordered segments, joins, winding, cached lengths and samples. Missing relative coordinates compare the positions of NaNs as well as finite values. On both targets 244 shortened calls threw before the C++ defaults. Review found another 56 explicit undefined arguments that threw. The browser now preserves those slots for the four arc and ellipse methods. All 636 drawing cases pass with ordered C++ traces.

Typecheck, 213 focused tests, scene and geometry_shapes passed. Registry matched and native fixtures retained 96 passes and 111 blocked. Paired passes rose to 9,574 of 19,629 with no prior pass lost. There are 5,018 ordered C++ matches across 63 sampled method IDs and 7,021 inventory IDs without samples. Both acceptance checks stay open. The full check fails with 781 Wasm and 889 native gaps.

### Integrated base and native typed views

The coordinated update to develop at 4ab2f23f38 retained all 9,574 paired passes and 5,018 ordered matches. Both CPU targets rebuilt. The registry matched. The fixture driver retained 96 passes and 111 blocked. Typecheck, 214 focused tests, four HDR tests and 14 native tests passed.

V8 returned -1, 256 and 3.5 in a clamped view. It now preserves the typed array tag and exposes clamped storage. All 95 clamped failures passed. Five empty MRT reads and eight missing flag or metadata cases passed too. The material keeps assigned MRT identity across clone and copy, including an empty assignment and a later clear. Review identified an event conversion that could invalidate its wrapper iterator. Delivery now obtains a local V8 handle first. Eight V8 tests and three ABI tests passed, including the 256-child event check and depth texture clone.

Of 19,629 cases, 9,682 pass together. There are 5,051 ordered C++ matches across 63 sampled method IDs. Game metadata and wrapper flags receive no C++ credit. Both targets still have 781 gaps, including meshPerAttribute assignment with different failure modes. Of the original 1,728 Wasm gaps, 962 pass on both targets. Neither acceptance condition is complete.

### Object lookup and LOD records

The Wasm facade now uses the registered C++ ID lookup. Tests cover the receiver, an invisible subtree, a removed child and an ancestor. Both targets passed 252 ID and insertion cases. Six unavailable classes still block 48 more. Native omitted arguments, stale level arrays, edits that missed distance selection and removal callbacks observing the deleted entry each failed before their fixes. Both targets passed the new edit and removal cases. Six native checks included duplicate records and a listener inserting a level during removal. Direct array restructuring by games remains unverified.

Typecheck, 817 Debian tests and 219 local tests passed with three and two optional ScriptW skips respectively. The local generator ran. Native scene, geometry_shapes and V8 scene and raycaster_lod passed. Fixtures retained 96 passes and 111 blocked. The registry matched. Paired passes rose by 254 to 9,936 of 19,781 with no prior pass lost. Ordered C++ matches rose to 5,307 across 66 sampled method IDs. 7,018 inventory IDs still lack samples and 781 gaps remain on each target. Both acceptance conditions stay open.

### Texture update ranges

Replaying the expanded signatures on the previous binaries found 49 missing methods and seven field mismatches. All 56 now pass on both targets. The 49 method cases have ordered C++ matches. Other classes still block 49 method cases. Review reproduced stale membership after adding or clearing a range. Tests cover membership before a length read, held records, clone isolation and invalid indices. The ABI requires nonnegative safe integers. A separate native probe found Texture.copy unavailable, which remains open.

Both renderer translation units compiled with the WebGPU headers for their platforms. The native compile used the installed Dawn include path and backend define because the isolated V8 build omits them. Post-upload clearing remains unverified on GPU. Typecheck, 219 package tests, four ABI checks, both V8 texture tests and six native range assertions passed. Fixtures retained 96 passes and 111 blocked. Direct core bindings rose to 1,294 of 2,727. Paired passes reached 9,992 of 19,865 with 767 gaps on each target. Of the original 1,728 Wasm gaps, 976 pass on both. Ordered C++ matches reached 5,356 across 68 sampled method IDs, leaving 7,016 without samples. Both acceptance checks remain open.

### Event dispatch and listener identity

The same 19,989 signatures went from 9,998 to 10,234 paired passes. Both targets repaired 234 mismatches, one missing ReadbackBuffer event path and the blocked standalone dispatch. The C++ EventDispatcher constructor is now bound. The four callback methods remain language-side and receive no C++ execution credit. Native callback removal and re-registration passed on graph events. The sweep checks payload and target identity, duplicate listeners, reentrant edits and empty-list cleanup. The browser surface check requires all four methods by exact name.

Local checks passed for eight V8 cases, three ABI cases, TypeScript and 221 focused tests. Native fixtures still have 96 passes and 111 blocked. The global sweep stays red with 767 gaps on each target, 4,992 class-blocked cases, 3,351 unsupported and 715 upstream refusals. Raw core is 1,296/2,727. Ordered C++ evidence remains 5,356 signatures across 68 sampled method IDs. Both acceptance checks remain open.

### Geometry index identity

All 184 setIndex cases pass on both targets. The initial run and the stronger clone check each reproduced 92 mismatches on each target, all on the same numeric-array shapes. C++ now preserves the constructor width chosen before conversion. Both facades keep supplied attributes intact and restore typed prototypes for generated indices and their clones. The ABI test releases the handle and reads back 16-bit, 32-bit and plain attributes. Explicit JS subclass identity after wrapper collection is still unverified.

The paired pass count is 10,418/20,104. All previous IDs and passes remain. Matching ordered C++ signatures increased by 184 to 5,540 across 69 sampled method IDs. There are still 7,015 unsampled IDs. TypeScript, 222 focused tests, eight V8 checks and three ABI checks passed. Native fixtures stayed at 96 passes and 111 blocked. The sweep remains red with 767 gaps per target. Raw core stayed at 1,296/2,727.

### Deindexing and retained arrays

All 69 toNonIndexed cases now match on native and Wasm. Both targets initially lost morph data on 46 cases. The stronger retained-array check then exposed 23 stale Wasm reads after a flush. C++ now expands morph positions and normals using the same raw component copies as ordinary attributes, preserves relative mode and handles partial trailing items. The browser sends retained source edits without uploading storage shadows. The storage test failed before the guard. GPU behavior is unverified.

The paired pass count is 10,487/20,150. Ordered C++ matches reached 5,609 across 70 method IDs. All earlier cases and passes remain. TypeScript, 239 focused tests, six native geometry checks, three ABI cases and eight V8 checks passed. Native fixtures stayed at 96 passes and 111 blocked. Each target still has 767 gaps, 4,992 class-blocked cases, 3,259 unsupported and 715 upstream refusals.

### Shared tangent calculation

Replaced the JS tangent calculation with shared C++ and kept the missing-input diagnostic on the host. The same 48 tangent cases passed on both targets after 26 mismatches each. Cases include retained arrays, mirrored UVs, degenerate UVs, grouped and unused vertices and resizing. The original box, plane and sphere checks now exercise real Wasm with the same five-decimal tolerance. A missing-index regression first overwrote a retained 73 with 0.5. The browser smoke now passes with that edit intact. No GPU or visual result is claimed.

The paired sweep has 10,535 passes across 20,175 cases. All previous passes remain. Ordered C++ matches reached 5,657 across 71 sampled method IDs, with 7,013 IDs still unsampled. Raw core is 1,297/2,727. TypeScript, 189 focused tests, eight V8 and three ABI cases passed. Native fixtures had 96 passes and 111 blocked. Each target still has 767 gaps. The baseline and both acceptance checks remain open.

### LOD transition state

C++ now tracks the transition band and both visible levels, accounts for camera zoom and keeps the current selection until the threshold. The copy loop fixes its initial length and rereads each level after callbacks. A V8 listener appended 32 levels while copying two. The destination received only the original two and the flags changed after delivery. The matched 20,176-case run repaired nine cases per target. Ten LOD transition cases pass, including the new field assignment. The native LOD reference matched 72/72. Three ABI checks, nine V8 checks, Wasm browser smoke, TypeScript and 227 focused tests passed. GPU blending and visual output are unverified.

Paired passes reached 10,545 with all previous cases retained. Ordered C++ matches reached 5,660 across 73 sampled method IDs, leaving 7,011 unsampled. Raw core reached 1,299/2,727. Each target retains 765 gaps. Both acceptance conditions remain open.

### Curve sampling and mutable arc lengths

With the expanded observer, the previous build failed 52 length-cache and three endpoint identity checks on each target. V8 also released a repeated closing handle too early in three spaced samples. C++ now tracks cache replacements and closed path samples. Shared array views send edits to the current revision. Independent review prompted tests for edits, invalidation, repeated closure and malformed Catmull-Rom mappings. The trace collector keeps the template declaration name when an argument carries its own namespace.

The same 20,319 cases now give 11,033 paired passes, up 58 against that RED. All prior passing IDs remain. Of 611 curve sampling cases, 506 passed and 105 upstream refusals remain visible. Wasm smoke, three native ABI groups, eight V8 groups and 227 focused tests passed. Native fixtures retained 96 passes and 111 blocked. Each target still has 765 gaps. The 5,782 ordered matches sample 88 method IDs with 6,996 unsampled. Raw core remains 1,299/2,727. Both acceptance checks stay open.

### Renderable copy and morph state

The strengthened observer exposed 273 copy mismatches and 18 morph-field mismatches on each backend. A preliminary result that changed nine mismatches to unsupported was rejected. The observer now checks actual dictionary and influence edits. Review also added retained-array writes, material slot reversal and child listener reads. The shared C++ engine copies resource references, counts and morph state after children. Facade views preserve material slot aliasing and isolate stale morph writes.

All 291 cases passed on both targets with no lost prior passes. Paired passes reached 11,324/20,319 and each target retains 756 gaps. Raw core reached 1,302/2,727. Ordered C++ matches stayed at 5,782 across 88 sampled method IDs. The new parity results do not establish end-to-end ownership. The focused run passed 228 tests, type checking, Wasm smoke, three ABI groups and eight V8 groups. Native fixtures passed 96 with 111 blocked. Both acceptance checks stay open.

### Precise object bounds and retained morph views

After integrating develop through 25688614f0, the expanded tests on the previous binaries exposed six precise line and point bounds mismatches, seven failures copying cleared material arrays and nine morph reset mismatches per target. Both rebuilt targets now pass these 22 cases. Precise bounds use raw line, point and sprite attributes. Mesh still uses posed vertices. C++ preserves empty material arrays, resets the morph table and leaves instance morphs alone, including at construction. Retained writes are tested across the reset.

Paired passes reached 11,407/20,328. Each target still has 756 gaps. There are 5,786 ordered matches across 89 method IDs with 6,995 unsampled. Raw core remains 1,302/2,727. Debian passed 827 package tests with three skipped and passed type checking. Wasm smoke, three native ABI groups and eight V8 groups passed. Native fixtures passed 96 with 111 blocked. Independent review also flagged explicit empty versus absent morph attributes, insertion order for multiple channels, SkeletonUtils material slots and array rendering as unverified. Both acceptance checks remain open.

### Storage texture dimensions and disposal

Expanded checks failed on all 25 storage texture constructor shapes and all 12 resize calls per target. C++ now allows empty storage dimensions before allocation, retains the GPU extent guard, and retires the prior view on a real resize. The facade exposes the source's live dimensions. Review reproduced stale renderer revisions on shared clones and accidental changes to non-storage sources. The native clone test and the ordinary-source control now pass. No GPU allocation was exercised.

Paired passes reached 11,447/20,328, up 40 including three field reads. Each target retains 732 gaps, 2,512 unsupported and 4,992 class-blocked shapes. Of the initial 1,728 Wasm gaps, 1,007 pass on both. Raw core stays at 1,302/2,727 and ordered C++ matches at 5,786 across 89 sampled method IDs. Wasm smoke, six native ABI groups, eight V8 groups, 231 focused tests and type checking passed. Native fixtures passed 96 with 111 blocked. Both acceptance checks stay open.

### Mesh resource defaults and public type

Both targets failed five checks for default geometry, default material and type lookup. The engine now allocates fresh defaults, preserving explicit null material arguments, and uses the public Mesh type for instanced and batched queries while dispatch retains the internal subclass. The first browser run exposed a fourth cause, conversion of undefined material to null. The constructor bridge now preserves the argument.

All five passed on both targets without losing prior passes. Paired passes reached 11,452/20,328. There are 727 gaps per backend. Ordered matches stayed at 5,786 across 89 method IDs. Raw core stayed at 1,302/2,727. Type checking, 232 focused tests, Wasm smoke, three ABI and eight V8 groups passed. Native fixtures retained 96 passes and 111 blocked. A separate Wasm check rejects null geometry while retaining null material. Batched material array drawing remains unverified. Both acceptance checks stay open.

### Depth image construction and comparison metadata

All 18 constructor probes failed on each target before the fix, including two added controls for supported GPU types. A stronger clone check caught the missing comparison setter. C++ now keeps omitted dimensions separate from zero, preserves exact public type values and copies the nullable comparison mode into an independent depth source. Invalid GPU dimensions and formats are rejected before cache lookup. A non-null comparison mode still permits raw depth loads.

Paired passes reached 11,472/20,330 with all earlier passes retained. Both targets pass the 18 constructors and the stronger clone check. Each still has 715 gaps, 2,506 unsupported and 4,992 class-blocked cases. Ordered matches remain 5,786 across 89 sampled method IDs. Raw core is 1,303/2,727. Type checking, 233 focused tests, Wasm smoke, five ABI and eight V8 groups passed. Debian ran 831 passes and three skips. Native fixtures retained 96 passes and 111 blocked. Both renderer objects compiled. The depth shader emitted a raw load without a comparison sampler. GPU execution and comparison sampling remain unverified. Both acceptance checks stay open.

### Shortened attribute counts and geometry copies

The old builds lost a reduced item count on clone for all eight tested scalar formats. Of 91 previously opaque comparisons, 80 failed on each backend. C++ now preserves the count independently of the full backing store. The public wrappers retain typed prototypes and edge parameters, and Wasm preserves half precision through both copy and clone. Review added two half-source cases and checks for independent index and populated attribute arrays. The final matched comparison fixed 82 Wasm and 80 native failures. All 93 comparisons pass with no prior passes lost. Six further cases remain class-blocked.

Paired passes reached 11,565/20,332. Ordered matches reached 5,846 across 99 method IDs, including receiver checks for the skeleton, batch and LOD calls. Of 6,985 inventory IDs without method samples, 2,567 are methods and the rest are other kinds. Raw core remains 1,303/2,727. The focused geometry edge test, four ABI groups, eight V8 groups, Wasm smoke, type checking and 237 focused tests passed. Native fixtures retained 96 passes and 111 blocked. Each target still has 715 gaps, 2,415 unsupported and 4,992 class-blocked cases. Both acceptance checks stay open.

### Material copies and animation versioning

New observations exposed 45 failing copy and clone cases per backend. Material edits now invalidate renderer caches separately from the public version. An explicit update, a shader feature crossing zero and an animation write retain their distinct effects. Physical node copies preserve existing switches when the source lacks the properties. The engine carries diffuse roughness and retroreflectivity as CPU properties. Their shader effects are still open.

All 45 comparisons passed on both targets without losing a prior pass. Paired passes reached 11,610/20,332. Reading version instead of cached id for receiver tracing yielded 5,859 ordered matches across 100 method IDs. The other 6,984 inventory IDs remain unsampled by this method check. Raw core reached 1,305/2,727. Type checking, 238 focused tests, three ABI and nine V8 groups, Wasm smoke and property tracks passed. All 60 property samples matched, plus the nine zero-crossing probes. Native fixtures retained 96 passes and 111 blocked. Each backend still has 715 gaps, 2,370 unsupported and 4,992 class-blocked cases. Both acceptance checks stay open.

### Texture environment updates and setter probes

Added true and false writes for prototype update flags. The first comparison exposed 14 environment update failures per target. The catalog test caught the missing write-only declaration and the extended run exposed seven direct counter writes on available classes. The engine now keeps the public PMREM counter separate from uploads and tracks invalidations even when a game sets the counter backwards. A pending or ready 2D environment checks this revision before reuse.

All 76 runnable flag cases passed. The expanded sweep gained 90 paired passes without losing a previous pass, reaching 11,700/20,500. It also identified 85 additional class-blocked cases. There are 708 gaps, 2,370 unsupported and 5,077 class-blocked cases per backend. Ordered method matches stayed at 5,859 across 100 method IDs. Raw core reached 1,307/2,727. Type checking, 239 focused tests, four ABI groups, eight V8 groups and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocked. Both renderer objects and the native lifetime regression compiled. The GPU re-bake test has not run. Neither acceptance condition is complete.

### Generated geometry, parameters and draw ranges

The stronger comparison reproduced 158 failures per target across parameter records, retained draw ranges and setDrawRange. The C++ engine keeps the wireframe source and lathe points. The shared view preserves shallow copies and forwards range edits to the engine. Independent review caught an empty-profile crash (reproduced in the fixture driver), first-read copy differences (reproduced on Wasm) and missing constructor isolation checks. Empty profiles now produce empty indexed geometry. The fixture driver serializes live Vector2 references and the original lathe fixture passes unchanged.

Both targets matched 138 constructor shapes including vertex data, indices, groups and isolation, 21 parameter reads and 138 draw-range cases. Paired passes rose by 182 to 11,882/20,500. Each target has 707 gaps, 2,189 unsupported and 5,077 class-blocked cases. All 5,859 ordered method matches across 100 method IDs remain. Reading parameters for shallow copies added crossings on 21 clones, leaving 4,956 single-site matches. Type checking, 242 focused tests, four ABI groups, eight V8 groups and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocked. The baseline check remains red. GPU checks including progress under repeated PMREM updates remain open. Neither acceptance condition is complete.

### Strict upload flags and setter execution evidence

Numeric 1 incorrectly published an update on 31 shapes per target. Two focused tests caught premature range and mipmap writes. The shared C++ setters and upload hooks now require boolean true. Independent review caught a missed first write in the observer and an invalid header trace. A negative control reproduced the former and the engine now traces the texture implementation in material.cpp under the existing source validation.

The test build distinguishes setter dispatch from method calls and requires both targets to agree on the receiver, ordered site, implementation and declaring accessor. It found 41 matched setter shapes on two Texture accessors alongside the previous 5,859 method matches across 100 IDs. DataTexture.needsUpdate = true still has two binding sites and receives no execution credit. The 77 extra probes added 38 paired passes and 39 class-blocked cases. Paired parity is 11,920/20,577, with 707 gaps, 2,189 unsupported and 5,116 class-blocked per target. Type checking, 283 focused tests, five native ABI groups, eight V8 groups and Wasm smoke passed. Fixtures retained 96 passes and 111 blocked. The sweep baseline check remains red. Neither acceptance condition is complete.

### Projection and light constructors

Both targets matched 74 camera constructors, including singular projections, matrix independence and scalar defaults. The light observer exposed 61 spot constructors and six power writes without a working power accessor on each target. C++ now derives power from the same intensity used by the renderer, with separate point and spot conversions. All 141 observed cases matched after the change. SpotLight.map is still open.

Paired passes rose to 12,061/20,583 with no losses. Both targets retain 707 gaps, 2,054 unsupported and 5,116 class-blocked. Ordered samples remain 5,900 across 100 methods and two accessors. Direct core is 1,309/2,727. Type checking, 248 focused tests, three ABI groups, eight V8 groups and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocked. The full sweep baseline check remains red. Neither acceptance condition is complete.

### Layered targets, stroke fields, skeleton disposal and storage

With the same 20,610 cases before and after, 79 additional comparisons passed on both targets. They cover 24 layered resizes, 31 line and wireframe observations, four skeleton texture and disposal cases and 20 storage cases. Independent review caught a lost volume upload, listener exceptions clearing skeleton slots, and nine native bulk writes leaving retained arrays stale. Each reproduced before its fix. Six ABI groups, eight V8 groups, a V8 storage probe, Wasm smoke, type checking and 279 focused tests passed. Native fixtures retained 96 passes and 111 blocked. Both player host translation units compiled with their respective WebGPU headers. Debian ran 848 tests with three skipped before the final storage additions.

Paired passes are 12,140/20,610. Each target retains 660 gaps, 2,048 unsupported, 5,117 class-blocked and 715 upstream refusals. Direct core is 1,312/2,727. There are 5,935 ordered matches across 104 sampled IDs, with 6,980 IDs unsampled. The baseline check remains red. Empty storage constructors, vec3 padding, float64 precision, clone type, native JS item paths, overridden disposal, populated volume resizing and GPU behavior remain open. Neither acceptance condition is complete.

### BundleGroup scene state and primitive execution probes

The original class failed construction on both targets. C++ now owns the group, static default, version, strict invalidation and recursive copying. The native facade mirrors JS metadata after cloning, including SkeletonUtils. The same 20,617 cases gained 218 passes on each target with no lost passes or new gaps. Twenty previously blocked cases now report unsupported and remain unresolved. The renderer still traverses the group normally. GPU bundle recording and replay are unverified.

Both targets pass 12,358 cases, with 659 gaps, 2,068 unsupported, 4,886 class-blocked and 715 upstream refusals each. There are 6,122 ordered samples across 130 IDs, including 24 newly instrumented methods, Object3D.copy and BundleGroup.needsUpdate. The remaining 6,954 IDs have no sample. Direct core stays 1,312/2,727. Seven ABI groups, eight V8 groups, native and Wasm clone checks, type checking and 282 focused tests passed. Native fixtures retained 96 passes and 111 blocked. The full baseline check is red. Neither acceptance condition is complete.

### Material state, world queries and retained geometry inputs

Both targets matched 52 previously failing material property reads, including constructor overrides, independent clones, resets, copy and version checks. C++ owns clipIntersection, clipShadows, dithering and precision. Both targets stayed silent on defaults and warned once per field on repeated nondefault writes. These fields still have no renderer effect. A native geometry translation previously updated only the backing store. The two retained storage cases now match Wasm and upstream. Float64 storage precision and C++ item dispatch remain open.

The strengthened world query, lookup and clone observers converted 132 unsupported outcomes to paired passes. All prior passes remain. Counts are 12,544/20,619 paired passes, 607 gaps, 1,936 unsupported, 4,886 class-blocked and 715 upstream refusals per target. There are 6,220 ordered matches across 135 IDs, with 6,949 IDs unsampled. Core direct coverage remains 1,312/2,727. The baseline check is red and neither acceptance condition is complete.

V8 attribute array shutdown aborted 10 times in 50 runs. The core backtrace showed releaseArrayView called during isolate disposal from the static runtime destructor. Disposing the test runtime before static teardown passed 200/200 repetitions. Ten V8 groups including runtime churn and GC release, seven ABI groups, Wasm smoke, 284 focused tests and type checking passed. Native fixtures retained 96 passes and 111 blocked.

### Texture alignment, ray hits and direct storage edits

C++ preserves unpackAlignment through texture writes and clones without advancing upload versions. Seven failing reads and seven new writes matched. The shared geometry slot list now lets Wasm consume raw edits before transforming retained storage, without sending unrelated slots. Both new storage cases matched. Computing normals and tangents from unpublished input arrays remains open.

The ray observer now compares hit order, wrapper identity, point, distance, face and optional components. All 70 previously unsupported cases matched. Eight upstream refusals and optional target overloads remain open. No extra execution credit was inferred from the flat intersection bridge. Paired passes reached 12,630/20,635 with 600 gaps, 1,866 unsupported, 4,893 class-blocked and 715 upstream refusals per target. No previous passes were lost. Ordered matches reached 6,222 across 135 IDs with 6,949 IDs unsampled. Core direct is 1,313/2,727. Eight ABI groups, ten V8 groups, Wasm smoke, 287 focused tests and type checking passed. Native fixtures retained 96 passes and 111 blocked. Baseline comparison remains red. Both acceptance checks remain open.

### Geometry input synchronization

Twelve new comparisons failed on each target before the C++ geometry operations received the caller's latest positions, normals, texture coordinates and indices. All twelve now match. The prior 20,635 outcomes were unchanged. Paired passes reached 12,642/20,647 with 6,234 ordered matches across 135 IDs. Each target still has 600 gaps. Direct inventory was unchanged. Type checking, 287 focused tests, four ABI groups, two V8 groups and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocked. The preceding commit's package suite on CachyOS passed 856 tests with three skipped. GPU data flow, full execution proof and clean exhaustive parity remain open.

### Texture metadata and camera-facing sprite hits

- The expanded paired sweep reproduced 33 texture read mismatches and two sprite hit mismatches. All 35 moved to pass against identical observers and inputs, with no other verdict changes. Relative to the last checkpoint, 28 previously unsupported reads now compare successfully and 70 of 98 new cases pass. The other 28 remain class-blocked. Existing successful cases and ordered samples were retained.
- Shared C++ now stores and clones channel, internalFormat, matrixAutoUpdate, normalized and mipmapsAutoUpdate across texture subclasses. Registry parity caught three inherited classes without bindings. The corrected ABI checks include CanvasTexture, CompressedTexture and CubeTexture. Both real adapters remained silent on defaults and warned once per nondefault field on repeated writes. This proves CPU state only. Renderer support stays open.
- Sprite intersections now use camera-facing triangles, center, rotation, scale, attenuation, UVs and the sprite hit record. Native checks went from five differences to zero. The raycaster suite passed with 107 reference rays, 2,048 BVH rays and 72 LOD cases. Added caller-owned hit arrays, seeded records and multiple roots to the paired sweep.
- TypeScript, 288 focused tests, registry comparison, ten V8 groups, eight ABI groups and the Wasm backend smoke passed. Native fixtures retained 96 passes and 111 blocks. Direct registry count is 1,318/2,727. Both targets pass 12,773/20,745 cases with 567 gaps including failed probes, 1,838 unsupported cases, 4,921 class blocks and 715 upstream refusals. The full check remains red. Ordered traces cover 6,234 matches across 135 sampled IDs with 6,949 unsampled. Both acceptance conditions remain open.

### RectAreaLight scene state and luminous power

- The native generic ABI check failed construction before the binding. With regenerated catalog IDs it passed construction, power, zero-area behavior, copy and clone isolation. Both adapters reported the same C++ setPower body for the three measured writes. These setters remain outside the ordered evidence join. Area-light shading and TSL lighting are still open.
- The same 20,787 cases on the old and rebuilt targets gained 224 paired passes (33 constructors and 191 previously blocked cases). Of the other unblocked cases, 29 were refused upstream and 23 lack an observer. No lost passes, ordered observations or new gaps. Each target now has 12,997 passes, 566 gaps including class probes, 1,861 unsupported, 4,687 blocked and 744 refused. The full check stays red. Ordered matches rose to 6,368 with 135 sampled IDs and 6,949 unsampled.
- TypeScript, 289 focused tests, registry check (1,324/2,727 direct), ten V8 groups, nine ABI groups and Wasm backend smoke passed. Fixtures retained 96 passes and 111 blocks. The preceding texture and sprite checkpoint also passed 857 package tests with three skips on CachyOS. Independent review confirmed the 35 paired corrections and flagged the separate Sprite.modelViewMatrix side effect on hits and misses. Both acceptance conditions stay open.

### Retained Sprite model-view matrix

- Review found the public matrix was missing even when hit records matched. Two new public Sprite.raycast cases threw on both targets before the fix. The C++ implementation now updates the same exposed matrix before testing triangles. Both hit and miss probes pass with mutations, object identity, world matrix and camera inverse checked. Other Object3D and renderer paths remain unverified.
- Native raycaster, registry comparison, ten V8 groups, eight ABI groups, Wasm smoke, TypeScript and 290 focused tests passed. Native fixtures retain 96 passes and 111 blocks. Both targets pass 12,999/20,789 cases, with 566 gaps, 1,861 unsupported, 4,687 blocked and 744 refused. No lost passes or ordered samples. The full check remains red. Independent review verified the previous 224 gains and identified missing explicit undefined argument coverage for RectAreaLight.

### Explicit area-light defaults and observable math results

- After integrating develop through #1044, all 20,789 earlier outcomes, sites and body traces were identical. The inventory hash moved with the Program declaration by two lines. No route changed.
- Explicit undefined arguments made three new RectAreaLight constructor cases throw on each target. The native generic ABI test also failed. Preserving the omitted value on Wasm and applying defaults in the shared C++ constructor moved exactly those three cases to pass. All prior passes and ordered matches remain.
- Matrix3, Matrix4 and Vector3 gained 393 behavioral comparisons, including 292 previously unsupported cases. They check mutated operands, output identity, repeated clone and array results, nonfinite lanes and distinct attribute rows. These math operations still execute JavaScript. They earned no C++ proof.
- The three power writes matched the current RectAreaLight::setPower binding, receiver and body on both targets. Stale-line, duplicate, getter, swapped-order and wrong-owner controls fail closed. Only the setter was sampled. Ordered matches rose to 6,371 across 136 IDs with 6,948 unsampled.
- TypeScript, 359 focused tests, ten V8 groups, nine ABI groups, Wasm smoke and registry comparison passed. Native fixtures retained 96 passes and 111 blocks. Both targets pass 13,395/20,893 cases with 566 gaps including class probes, 1,569 unsupported, 4,687 blocked and 744 refused. The full check remains red and both acceptance conditions remain open.

### Material stencil state, depth function, override and blend alpha

- The native material ABI failed the new field checks. Both old engines failed all 143 targeted reads across 13 classes. On the same input shapes and observers, 132 exceptions and 11 mismatches changed to pass on each rebuilt target with no other verdict changes. Shared C++ stores eight stencil fields, depthFunc, allowOverride and blendAlpha through construction, assignment, copy and clone. This covers CPU state only. Both real adapters stayed silent at defaults and warned once per option on repeated nondefault writes. Shading and GPU state remain open.
- TypeScript, 361 focused tests, ten V8 groups, eight ABI groups, Wasm smoke and registry comparison passed. Native fixtures kept 96 passes and 111 blocks. Direct coverage stayed 1,324/2,727. Both targets pass 13,538/20,893 with 423 gaps including class probes, 1,569 unsupported, 4,687 blocked and 744 refused. 1,304 of 1,728 original Wasm gaps now pass on both. All 6,371 ordered matches were retained across 136 sampled IDs with 6,948 unsampled. The full check remains red. Independent review confirmed the prior math and power checkpoint and identified a camera-transform test gap for project and unproject.

### ClippingGroup scene state and group constructors

- Native construction failed before the shared C++ change. The first negative run also exposed an unchecked array access in the new test. With the guard in place the old engine reported the missing constructor cleanly. The rebuilt generic ABI passed plane mutation and identity, replacement, copy and clone, including both release orders of a Frustum and its first plane at the same address.
- Both targets moved 228 blocked ClippingGroup cases to pass. Twelve others now report unsupported and stay open. The engine retains planes. The adapter preserves the public array, publishing edits on caller-supplied arrays at the next read. Nonempty planes warn because GPU clipping and shadows remain unsupported.
- Explicit zero-argument comparisons for ClippingGroup and BundleGroup check defaults and instance isolation separately from class probes. Both pass. The baseline no longer emits TN_SWEEP_UNRUN for those IDs. The normal check remains red. The camera control now rejects projection-only implementations on translated and rotated cameras. Independent review confirmed all prior 143 material fixes. Their binding sites do not count as implementation proof.
- Both targets pass 13,767/20,900 with 422 gaps including class probes, 1,581 unsupported, 4,453 blocked and 744 refused. No lost passes or new gaps. Ordered matches reached 6,506 across 136 sampled IDs, 6,948 unsampled. TypeScript, 364 focused tests, ten V8 groups, eight ABI groups, registry comparison and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocks. Both acceptance conditions stay open.

### Standalone LightShadow and RenderTarget disposal

- The old ABI failed standalone construction. A first rebuild exposed three missing node reads. The C++ base binding now owns the camera, maps, viewport, extents and node identities. Host wrappers retain callback and shader references. Copy and clone keep the destination shadow node and transfer the other two. Circular camera or child metadata fails before the destination changes. Independent review led to a negative control for substituted listener errors. Copy from attached shadows, metadata serializers that mutate camera state and renderer updates remain open.
- Both runtimes reproduced extra texture disposal events. C++ retires attachment views without sending those events. The repeated two-attachment comparison checks target identity, explicit texture disposal and the undefined return. A throwing shadow listener stops the second map. RenderTarget.dispose gained a paired implementation sample. No GPU rendering claim.
- The same 20,926 inputs gained 47 passes on both targets. Bare clone without a camera is now refused by upstream and stays unresolved. Both pass 13,814 with 421 gaps including probes, 1,581 unsupported, 4,431 blocked and 745 refused. No lost passes, new gaps or unrun baseline IDs. The standard check still reports fixed entries and stale field data. Ordered matches reached 6,507 across 137 sampled IDs, 6,947 unsampled.
- TypeScript, 370 focused tests, ten V8 groups, the focused ABI checks, registry comparison and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocks. Both acceptance conditions stay open.

### Geometry attribute order and inherited Object3D vectors

- The #1042 integration preserved every outcome, probe, dispatch and body trace. Native ring tests and fuzz passed. Wasm GC reported 2,117 checks across 12 seeds with zero losses or exceptions.
- Stronger observers exercise 78 retained vector reads and 92 geometry attribute cases. Old ABI enumeration failed nine order checks. Both targets disagreed on LatheGeometry and ExtrudeGeometry. The C++ map now keeps insertion order through replacement, deletion, copy and expansion. The facade preserves integer key order. Empty and multiline names take the list path. The prior string split threw on all 23 geometry reads with the expanded cases.
- Per-attribute synchronization initially displaced 750 ordered traces. Both adapters now read the current attribute records in bulk. All prior ordered cases remain. Three more methods have receiver-matched C++ evidence across 69 cases. Both targets gained 170 passes, reaching 13,984/20,926 with 421 gaps including probes, 1,411 unsupported, 4,431 blocked and 745 refused. Ordered matches reached 6,576 across 140 sampled IDs, 6,944 unsampled. No baseline change.
- TypeScript, 372 focused tests, ten V8 groups, focused ABI checks and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocks. The shadow LOD object compiled. The test build lacked WebGPU headers. With the installed WGPU and glTF headers the render database test and loader passed C++ syntax checks only. No GPU run or final clean-build claim.

### Retained matrices and orientation reads

- The nonshared heap test read 0.25 after C++ memory changed to 19. All 52 matrix and matrixWorld observations disagreed on Wasm. Native passed. Both targets matched the 52 rotation and quaternion observations. Negative controls check detached matrices, delayed refresh, stale transforms, disconnected rotations and clone aliasing.
- The Wasm wrapper now reads the current lane when accessing retained Matrix4 elements or their descriptors, matching Matrix3. The shared-memory fast path stays unchanged. All 16 lanes updated without a readDoubles call on the heap-backed path. TypeScript, 396 focused tests, Wasm smoke and GC passed.
- The paired sweep gained 104 passes without new gaps or lost matches. Both targets pass 14,088/20,926 with 421 gaps including probes, 1,307 unsupported, 4,431 blocked and 745 refused. Ordered C++ matches remain 6,576 across 140 sampled IDs. The JS orientation calculations still need C++ execution proof. Neither acceptance condition is met.

### Layer masks and sparse clipping arrays

- The old binding rejected a caller-assigned plane array with holes on both targets. The wrapper keeps that array and sends the occupied planes to C++ in order. Explicit invalid entries still fail atomically. Filling all holes republishes the full list on read. GPU clipping remains unsupported.
- All 27 inherited and Raycaster layer reads match on both targets, including signed masks, index wrapping, assignment, peer isolation and independent graph clones. These tests do not establish C++ ownership of layer operations.
- TypeScript and 377 focused tests passed. Both targets gained 28 passes with one new case, reaching 14,116/20,927 with 421 gaps including probes, 1,280 unsupported, 4,431 blocked and 745 refused. No lost cases or ordered proofs. The preceding matrix commit passed 877 package tests with three skips on CachyOS. Both acceptance conditions stay open.

### SpotLight and IESSpotLight state, copy and shader inputs

- Integrated develop 85a1794443 in 6783fd9f43. Kept the texture view retirement and both dispose tests. Two material_events checks exposed missing renderer revision increments. Restored them without altering uploadVersion(). Both tests passed. Rechecked 20,927 outcomes and 6,576 ordered matches, including three one-line material.cpp site shifts.
- RED against the prior builds with 82 additional cases gave 14,055 passes on each target. The ABI lacked IESSpotLight. Copy reused target and shadow wrappers, shader inputs rejected IES, and the wrapper scan missed meshes on off-tree target and camera branches. Six more self-copy and circular metadata checks failed on both intermediate engines. Wasm also converted four TypeErrors to diagnostic strings.
- GREEN on rebuilt native and Wasm against r188 gave 14,405/21,009 paired passes (+289 over the prior inventory), all prior passes retained. 419 gaps including probes, 1,284 unsupported, 4,186 class-blocked and 780 upstream refusals remain. Ordered matches rose to 6,710. Only 140 route IDs sampled, 6,944 without samples. Neither acceptance condition is met. Strict comparison remains red on fixed baseline entries and a stale field table, with zero new gaps or unrun cases.
- Typecheck, 380 focused tests, registry check, selected ABI and V8 tests and browser smoke passed. Native fixtures 96 passed, 111 blocked. CPU copied_manual_shadow failed twice on stale map state and passed after keying refresh on camera replacement. No visual verdict or forced collection claimed. Texture references are retained, but projected and photometric attenuation remain unsupported. Cyclic clone traversal stops, though self-referencing target ownership remains open.

### Scene disposal and listener exceptions

- RED on the previous builds exposed 19 mismatches per target with the same 21,023 inputs. The scene graph used a JS disposal fallback, lights missed shadow targets and both bridges replaced thrown listener values. The first native object test failed on missing callbacks. After adding the base event, a second BatchedMesh disposal still succeeded and 64 attached shadow checks failed.
- GREEN on rebuilt native and Wasm gives 14,483 paired passes (+78 over 2e6fc0fd44), 419 gaps including probes, 1,220 unsupported, 4,186 class-blocked and 780 upstream refusals. No IDs, passes or ordered matches lost. No new gaps or unrun cases. Strict comparison stays red for fixed baseline entries and the stale field table. The engine dispatches before releasing owned resources, re-reads mutable slots between callbacks and keeps shared geometry and materials usable. The adapters preserve thrown values across nested method calls.
- 6,782 ordered matches and 149 sampled route IDs (+9), 6,935 without samples. Independent review prompted a nested exception identity test and narrower Wasm error classification. Reran after moving disposal bodies to scene classes. Typecheck, 381 focused tests, registry check, selected ABI and V8 cases and browser smoke passed. Native fixtures 96 passed, 111 blocked.
- Open work includes morph textures, general graph listener re-entry after an exception, root circular metadata, retained light color on copy and renderer cache release. ReadbackBuffer still uses JS. No graphics or full-build acceptance claim.

### ProjectorLight state and inherited spotlight operations

- RED on 9cbc4f5c9c with 88 additional inputs showed 264 blocked and 69 missing or throwing projector cases. Browser construction failed, and native construction and both shader input calls failed. The new C++ class keeps SpotLight as the scene type and preserves concrete wrapper identity, nullable aspect and copied state on both engines.
- GREEN against r188 gave 14,773/21,111 paired passes (+290), 6,919 ordered matches (+137) and no prior losses. Still 149 sampled route IDs and 6,935 unsampled. Across both engines 418 gaps including probes, 1,228 unsupported, 3,941 class-blocked and 815 upstream refusals remain. Strict comparison stays red on fixed entries and stale field data, with no unrun cases or new gaps.
- Typecheck, 382 focused tests, registry check, selected ABI and V8 cases and browser smoke passed. Native fixtures 96 passed, 111 blocked. The projection shader still lacks rectangular attenuation and warns at construction. No lighting credit. ProjectorLight still has eight unsupported observations including directional copies and six retained fields, plus 35 upstream refusals.

### Storage attribute dimensions and clone identity

The ABI regression reproduced a default stride of one when itemSize was omitted. C++ now retains missing width and public count separately from a safe internal stride and drawable count. Storage clones preserve their class, independent arrays and unpublished CPU edits. The Wasm clone reads these edits without uploading them to the original. Instanced attributes retain meshPerAttribute through copy. Renderer stepping and invalid or partial copy ranges remain open.

With identical observers, the previous pair passed 14,779 of 21,179 and the rebuilt pair passed 15,131 (71.44%). All 35 populated setter checks passed. The 14 normalized writes also matched ordered C++ dispatches. Empty no-op samples do not prove ordinary writes. There are 7,133 ordered matches and 156 sampled route IDs. No prior pass or ordered match was lost. The 384 focused tests, package typecheck, ABI, V8 and Wasm smoke checks passed. Native fixtures remain at 96 passes and 111 blocked. The strict sweep remains red with 414 gaps including probes, 1,288 unsupported, 3,535 blocked and 872 refused upstream. The baseline and field table stay unchanged. Both acceptance conditions remain open.

### LightProbe and SphericalHarmonics3

The previous ABI refused construction. The first implementation threw on four short arrays. Shared C++ now computes the harmonics, bounds every lane and tracks omitted values separately from arithmetic NaN. The wrappers retain coefficient arrays and marshal output buffers. Probes retain the supplied harmonics, copy into existing vectors and clone independently. This covers CPU state. Three r188 deprecates LightProbe and ignores it for rendering. Serialization, replacement of individual vector objects and writes of NaN into formerly missing lanes remain unverified.

Old binaries with the expanded inputs passed 15,131 of 21,220. Both rebuilt targets passed 15,368 (72.42%), with no lost IDs, earlier passes or ordered matches. There are 7,268 ordered matches and 156 sampled IDs. The 385 focused checks, typecheck, ABI, V8 and browser smoke passed. Debian ran 888 package tests successfully with three skips before the final observer additions. Native fixtures remain 96 passed and 111 blocked. The unchanged strict gate is red with 412 gaps including probes, 1,291 unsupported, 3,297 blocked and 911 upstream refusals. Independent review found two earlier instanced copy passes omitted the divisor observation. Their reported counts remain provisional until corrected. Both acceptance conditions stay open.

### Instanced copy divisor review

Independent review found two earlier passes that omitted meshPerAttribute. The stronger observers and nine added cases exposed six copy or clone mismatches per target and one constructor error on explicit undefined. Shared C++ distinguishes an absent divisor from zero and one. Native now retains the input array for instanced attributes as well as storage attributes. The renderer still steps once per instance regardless of the public divisor.

Both runs went from 15,370 to 15,377 passes of 21,229 (72.43%), resolving all seven including the two earlier omissions. No prior pass, input ID or ordered trace was lost. There are 7,272 ordered matches and 156 sampled IDs. The ABI, V8, Wasm smoke, Debian typecheck and 889 package tests passed with three package skips. Four renderer checks unexpectedly opened the GPU without the capture lock and are excluded. The native fixtures still have 96 passes and 111 blocked. The unchanged strict gate remains red with 412 gaps including probes, 1,291 unsupported, 3,297 blocked and 911 refusals upstream. Review of harmonics found missing-lane copies and short coefficient lists still need work. Both acceptance conditions stay open.

### Scene shadow-material references and coefficient lists

The new inputs exposed 319 shadow-material mismatches per target. C++ now retains independent customDepthMaterial and customDistanceMaterial slots, distinguishes null from undefined, and leaves destination slots alone on copy. QuadMesh.clone returned a plain Mesh until its wrapper was restored around the C++ clone. The cases check the retained camera, geometry and material. These are state checks, with no new rendering claim. Harmonics set now copies the available prefix before TypeError, including aliased vectors. Borrowed vectors use an internal missing-lane mask to distinguish undefined from NaN.

All 354 targeted cases passed on both engines. The pair reached 15,731 of 21,525 (73.08%), up 354 over the preceding checkpoint. All earlier IDs, passes and ordered traces remain. There are 7,277 ordered matches and 156 sampled IDs. The two new ABI regressions, V8 and browser smoke checks passed. Debian passed 891 tests with three skips before the final QuadMesh wrapper and observer. Native fixtures remain 96 passed and 111 blocked. The unchanged strict gate remains red with 412 gaps including probes, 1,233 unsupported, 3,297 blocked and 911 upstream refusals. Both acceptance conditions remain open.

### Indirect geometry and draw submission

The old pair rejected 75 offset-list cases including 23 existing cases. C++ keeps ordered offsets, validates all records before submission and issues one draw per record. An empty list issues none. Both wrappers retain the caller's array. Mutations reach C++ at scene sync and after a mesh callback. The callback regression also caught two draws losing their separate stores when sharing a geometry. Independent review found stale virtual shadows and cached quads, unvalidated translucent copies, incorrect counters and sparse list edits. The regressions cover those cases. Recorded draw counts describe commands. Triangle counts remain estimates for GPU-written arguments.

All 236 indirect cases passed on both targets. The paired result reached 15,806 of 21,577 (73.25%), up 75, with all earlier IDs, passes and ordered matches retained. Ordered matches reached 7,329 and sampled IDs remain 156. ABI, V8 and Wasm smoke checks passed. Debian passed type checking and 893 tests with three skips. Native fixtures remain 96 passed and 111 blocked. The unchanged strict gate is red with 389 gaps including probes, 1,233 unsupported, 3,297 blocked and 911 upstream refusals. Neither acceptance condition is complete.

I mistakenly ran four render database cases without the capture lock. They selected the RTX 2080 during another lane's measurement. I flagged the overlap and excluded those results. The subsequent indirect record, quad, virtual shadow and callback checks passed under the lock with CPU-only Vulkan (llvmpipe). Headed hardware visual review remains open.

### Shared texture sources, copy and array layers

Texture used seven C++ references fixed at construction, so copy could not follow a replacement Source. Accessors now resolve that source, including in the loader and renderer. Copy preserves the receiving texture, listeners and UV handles. The former Source and existing clones remain usable. DepthTexture takes a private image after marking the incoming source. Both adapters preserve caller-owned pixel data. The tests cover a late fill, byte edits before clone and copy, self-copy, cross-class properties, layer set ownership and a JSON cycle before upload. DataArrayTexture keeps ordered pending indices in C++. The r188 array flag is distinct from the class marker. Selective layer upload and rendering of metadata-only fields remain unverified.

At identical inputs both previous engines passed 15,813 of 21,653. Both rebuilt engines passed 15,867 (73.28%), resolving 54 failures and retaining every earlier ID, pass and ordered match. That is 61 more passes and 76 more inputs than ae6a5da3e0. There are 7,347 ordered matches and 159 sampled IDs. The expanded catalog also exposed 28 more cases on unavailable classes. The unchanged strict gate remains red with 376 gaps including probes, 1,233 unsupported, 3,325 blocked and 911 upstream refusals. The native fixture run passed 96 with 111 blocked. ABI, V8 and browser smoke checks passed. Debian passed type checking and 901 tests with three skips. Both acceptance conditions remain open.

Dawn passed 11 targeted cases with the original fixtures under the capture lock (Null and llvmpipe). The earlier wgpu-native attempt lacked the Null adapter and rejected a PMREM shader parameter named sampler. That backend remains unverified. The Wasm web host compiled. Syntax checks caught a missed glTF data access. After correction, all six checked translation units passed including the loader, both player paths and texture fixtures.

### Live children, geometry arrays and value constructors

The sweep now observes Quaternion, Vector4 and Euler components, defaults, order, class and identity, plus child order during callbacks, splices, traversal and reparenting. Independent review caught the need for direct splices in mesh replacement. C++ now validates the new order, maintains ownership across splices and rejects parent cycles. The cycle test timed out at three seconds before the fix and now passes, including reentrant reparenting, omitted-child lifetime and bone counts. Direct child edits support existing children only. Use add for a new parent. The geometry tests distinguish an absent morph list from an explicit empty list and check retained arrays across assignments. The public groups type now describes the array. The internal JSON view remains available for fixtures.

With identical inputs both targets went from 15,945 to 16,021 passes out of 21,658 (73.97%). That closes 75 mismatches and one exception, with 154 additional passes over 4e47a524f3. Every earlier ID, pass and ordered match remains. The strict check stays red with 376 gaps including probes, 1,084 unsupported, 3,325 class blocked and 911 refused upstream. Ordered matches remain at 7,347 and sampled IDs at 159. Native fixtures passed 96 with 111 blocked. ABI, hierarchy, V8, Wasm smoke and the package type check passed. Debian passed 909 unit tests with three skips, followed by 169 focused local passes after correcting the type imports. Mesh construction and raycasts after retained edits still need separate proof. Both acceptance conditions remain open.

### Mesh construction, retained lists and ray intersections

The C++ picker now clips each material group against the draw range, follows group order and side, and reports the actual face slot. Scalar materials retain BVH acceleration. Instanced and skinned constructors keep material arrays. The shared adapter publishes retained slot and morph changes before use, including edits made before mesh construction. Review exposed unrelated geometry writes on a direct pick, missing sphere initialization for an empty group array and stale reads of the original material list. Added tests for all three. A missing active material produced a generic Wasm error until the ABI marker was mapped to TypeError. Recursive picks still scan retained lists and grouped rays use the triangle loop. No visual claim.

On 21,666 identical inputs native rose from 16,021 to 16,029 passes, Wasm from 16,022 to 16,029 (73.98% paired). No prior IDs, passes or ordered matches were lost. Mesh.getVertexPosition gained a paired C++ sample, taking the total to 160 sampled IDs and 7,349 ordered matches. The strict comparison still reports 376 gaps including probes, 1,084 unsupported, 3,325 class blocked and 911 upstream refusals. Native ray tests went from 14 group differences to zero and the empty-group regression from two differences to zero. All 107 reference rays and 2,048 BVH comparisons matched. ABI, V8 and Wasm smoke passed. Native fixtures passed 96 with 111 blocked. Debian passed 912 tests with three skips before the final error check. After it, 217 focused tests and type checking passed locally. Both acceptance conditions remain open.

### Color and normal-scale observations and flat raycast traces

Against unchanged binaries, 40 previously unsupported field reads on each target now match upstream on class, defaults, retained writes, sibling and peer isolation and clone behavior. The paired pass count is 16,069 of 21,666 (74.17%). All prior cases, passes and ordered entries remain. The strict comparison still reports 376 gaps including probes, 1,044 unsupported, 3,325 blocked and 911 refused upstream. This is stronger observation of existing behavior.

A focused test first failed to recognize the flat intersection helpers. Both targets now agree on the same receiver, exact helper and source location, and first C++ body for 116 calls (57 singular, 59 plural). Mismatched helpers, stale sites, repeated calls, a shadow receiver and point-only dispatch are rejected. Two cases with intervening geometry work remain unproven. This brings ordered matches to 7,465 and sampled IDs to 162. A sample does not establish complete route ownership or target-array behavior. All 122 sweep tests and package type checking passed. Both acceptance conditions remain open.

### Polar coordinates and vector observations

Both targets now compare 121 previously unsupported shapes, 79 new inputs and one former upstream refusal. The out-of-range Vector2.setComponent check first failed as upstream-refused. It now compares the exception type and text and the receiver before and after the call, including a populated receiver. A silent implementation fails. The sweep checks pole clamping at epsilon scale, argument mutation, state after cloning and output identity.

The previous binaries and the instrumented builds both passed 16,270 of 21,745 cases (74.82%). The C++ entries for Spherical and Cylindrical added 70 ordered matches across 11 method IDs, bringing the totals to 7,535 and 173. No previous passes, IDs or ordered matches were lost. JS vector arithmetic, including Vector3 conversions that read C++ polar fields, earns no execution credit. The strict comparison stays red with 376 gaps including probes, 923 unsupported, 3,325 blocked and 910 upstream refusals. All 123 sweep tests, package type checking, ABI, V8 and Wasm smoke passed. Native fixtures retained 96 passes and 111 blocks. Both acceptance conditions remain open.

### Lambert and Phong node materials, shared color and clipping state

The old ABI rejected both constructors. After the first registration, the identical operations exposed missing getters and graph copies. Tests reproduced false shader validation on shadow-only input, ignored lighting switches, missing Phong overrides, MRT wrapper loss and cross-material color retention. Shared C++ now owns both materials, authored lighting and output overrides, map references, blend colors and nullable clipping-plane state. IDs 1–168 remain stable. Independent review caught classic copies inheriting unlit state, key churn and embedded color ownership cycles. Their regressions passed after repair. Existing keys stay unchanged when the added slots are empty.

The same 21,968 cases on both targets rose from 16,291 to 16,763 paired passes (76.31%). Each gained 331 previously blocked, 109 mismatching and 32 throwing inputs. No prior passing or ordered ID was lost. The strict baseline check remains red with 302 gaps, 923 unsupported, 3,127 class-blocked and 910 upstream refusals. Ordered implementation observations reached 7,554. Route samples remain 173 of 7,084. No baseline refresh or full-route credit.

Both focused builds and Wasm smoke passed, plus ABI, V8, 17 material cases, 60 animation samples and 27 projection scenes. Debian type checking passed with 925 unit passes and 3 skips. Native fixtures had 96 passes and 111 blocked. Six syntax checks, the Wasm web host object and 12 locked Dawn software cases passed, including Lambert and Phong environment pixels with combine and reflectivity changes. Hardware, headed visual review, full player imports and clean acceptance builds remain open.

Storage and clone parity do not prove rendering. Geometry, context and custom shadow graph hooks still lack lowering. Texture-backed lighting, specular and environment paths, clipping, wireframe and constant blend rendering remain incomplete. Color views still need broader owner-cycle and custom-descriptor review. Keep both acceptance boxes open.

### Animation clip mode identity and the native glTF decoder

The old bindings threw on numeric modes outside 2500 and 2501. Three r188 keeps the supplied number for action reuse, cloning and serialization, with normal accumulation for every non-additive number. The shared mixer and both bindings now preserve the number. Independent review confirmed the upstream fallback. The V8 regression checks clone and JSON numeric equality, a normal pose at half time and distinct cached actions. The sweep observes ten extra calls including fractional and negative inputs. Its numeric observations still need stricter type checks. The optional root and mode overload of clipAction remains open.

Both targets went from 16,767 to 16,774 passes on the same 21,978 inputs (76.32%). Seven throws resolved, no prior passing or ordered input lost. Strict baseline comparison still fails with 301 gaps, 923 unsupported, 3,127 class-blocked and 910 upstream refusals. There are still 173 sampled routes. Native ABI, V8 and Wasm smoke passed. Native fixtures had 96 passes and 111 blocked. All eight focused animation checks passed including 120 mixer samples, 60 property samples and 26 events. Debian passed type checking and 925 tests with 3 skipped.

The player syntax check with TN_PLAYER_NATIVE_GLTF enabled found three stale texture member uses in image decoding that the disabled configuration missed. Updating the call to use texture source accessors passed both enabled and disabled syntax checks. A full player run remains open.

### Batched mesh reservations, layered targets and image alpha

Against ff37fa516f on the same 22,001 cases both runtimes gained 46 passes (35 mismatches, eight throws and three missing). Compared with the previous 21,978 inputs all passes and ordered observations remain, with 51 more paired passes overall. Now 16,825 paired, 264 gaps including probes, 922 unsupported, 3,134 class-blocked and 913 upstream refusals. Three missing deleteGeometry shapes became unsupported and receive no credit. Ordered observations 7,559, sampled routes 175 of 7,084 including addInstance and optimize, direct core bindings 1,393 of 2,727. Baseline check still exits 1, no baseline changes.

RED then GREEN for active and recycled IDs after rejected reservations, attribute layout and capacity copying, layered clone source versions, multiple attachment types and owners, and premultiplied decoded uploads. Independent review found the allocation order, attachment lifetime and stale mip risks. Scene, ABI, V8, Wasm smoke, web host compilation, five registry tests and 13 locked software renderer checks passed, including transparent mip readback without modifying source bytes. Native fixtures 96 passed, 111 blocked. Debian three-native typecheck and units passed (927 passed, three skipped).

Open work includes public combined batch buffers, pending and disposed errors, custom sorting, additional volume GPU copies and rendering options retained with unsupported diagnostics. The two acceptance criteria remain open.

### Inherited curve execution evidence

The previous matcher rejected the shared CurveT and Path symbols. RED on the ArcCurve tangent control, then 129 sweep tests passed. Debian typecheck and 928 package tests passed, three skipped. Resolve the exact pinned receiver, inherited descriptor, ABI call, C++ overload and first body on both targets. Reject ambiguous receivers, wrong dimensions, nested-first and repeated calls, missing revision reads and missing or duplicate inventory IDs.

On the same binaries and 22,001 shapes as dd6cdf3997, both reports retained identical outcomes, probes, dispatches, bodies, sites, crossings and receiver checks. Ordered paired observations grew by 381 to 7,940 over 184 sampled routes (+9), leaving 6,900 routes without samples and 14,061 signatures without ordered evidence. Paired parity is unchanged at 16,825. The stale baseline still exits 1. No route is certified by a sample alone.

### Packed BatchedMesh geometry and picking

Added two differential cases. Both threw on 9afe8960ee and passed against r188 on both runtimes after the shared C++ change. They read held position and index arrays through optimization, verify a direct edit in the bounds, and check translated ray hits, batchId, face offsets, deletion and the empty untransformed location. Paired 16,827 of 22,003, ordered 7,942. Every prior input, pass and ordered ID remained. Still 264 gaps including probes, 922 unsupported, 3,134 class-blocked, 913 refused, 184 sampled routes, 6,900 without samples. Baseline still exits 1.

Review found two consequences of exposing the packed buffers. Projected culling has to use instance bounds, and picking must restrict triangles to each live visible instance. Reproduced both before fixing. Scene, four native projected cull checks, 34 core cull tests, raycaster (107 rays, 37 hits) and BVH oracle (2,048 rays) passed. Native fixture status unchanged at 96 pass and 111 blocked. V8 and ABI checks, Wasm smoke and CachyOS three-native typecheck plus 232 focused tests passed.

Reservations allocate combined capacity at first add. Independent review also found incomplete triangles crossing slot boundaries, stale views on attribute replacement, full-buffer sort centers and repeated fallback allocations. Added failing regression cases before correcting each. All 15 renderer cases passed on locked llvmpipe, including separate sort centers, a shared fallback normal store and identical single-mesh pixels before and after compaction. Custom sorting, unsized instances and disposed copy semantics still need follow-up. No hardware performance or visual verdict.

### Shared Material.copy observations

Added a failing positive control and negative controls for stale body lines, aliased sources, unobserved argument shapes, receiver identity, duplicate calls, missing or reordered plane synchronization and incorrect inventory ownership. The matcher uses the exact binding and shared Material::copy entry, including the retained-plane path. Facade userData and shader-wrapper copies receive no credit.

All 130 sweep tests passed. Debian typecheck passed with 929 package tests passing and three skipped. Compared with 0904430f10 on both targets the same 22,003 outcomes, probes, bodies, receiver identities, dispatches, sites and crossings were retained. Added 53 ordered observations across nine more routes. Now 7,995 ordered, 193 sampled, 6,891 routes without samples and 14,008 signatures without ordered evidence. No behavior change, 16,827 paired passes and 264 gaps including probes. Baseline check still exits 1.

### Unfinished work after PR #1037

These changes aim to support `LineBasicNodeMaterial` and `FramebufferTexture` on both targets and preserve render-target attachment identity, depth sizing and texture lifetime across copy and resize operations.

## Iteration contract

1. Pin the upstream package, types, TN revision and build. Run coverage with a fresh registry and save the JSON outside the tree. Compare against the last verified report. Keep core, incremental WebGPU, TSL and addon routes visible. Track inherited receivers, static members and argument shapes separately. Type-only declarations inform test generation.
2. Intersect the missing list with fresh sweep failures and fallback traces. Start with shared failures such as BatchedMesh bounds or Skeleton cloning. Reproduce one mismatch against upstream. Fix its cause in the engine, regenerate affected bindings and run the focused test on both targets.
3. Rerun the same workload and compare IDs. Accept only a strict reduction in unresolved work with no new failures. A verified shared implementation can resolve a path even if the raw direct-binding count stays flat. Retain the raw count. Never drop an API, relax an assertion, accept an empty inventory or refresh a baseline to make a failure disappear.
4. On a repeated unchanged set, stop retrying that cause, record the blocker and select another independent group. Stop the worker if nothing actionable remains. Missing tools, stale evidence and stalled work are incomplete outcomes. Resume from the last verified report.

## Acceptance criteria

Last paired measurement at `cee2cff881` on 2026-12-26 (before the unfinished changes) recorded 7,995 ordered observations across 193 of 7,084 route IDs. The other 6,891 routes have no samples. Full C++ ownership remains unverified.

Native and Wasm passed the same 16,827 of 22,003 generated cases (76.48%). Each had 195 mismatches, 10 throws, two missing cases, 922 unsupported cases, 3,134 blocked by class availability and 913 refused by upstream. The 264 gaps include constructor probes. The unfinished changes have no fresh paired result.

- [ ] Every runtime route has current C++ execution proof on both targets, including shared paths. proof: full ownership report with zero unknown, stub or JS implementation IDs
- [ ] All supported signatures agree with upstream on a clean rebuild. proof: fresh native and Wasm differential runs with zero mismatches and zero skipped shapes

The raw registry percentage is a diagnostic. A green regression comparison permits existing gaps. Neither ends the loop. Only both acceptance checks together establish completion.

## Command reference

Run from the workspace root with the pinned dependencies installed.

```sh
pnpm --filter @threenative/three-native coverage:cpp
node packages/three-native/scripts/cpp-coverage.mjs --out before.json
node packages/three-native/scripts/cpp-coverage.mjs --registry fresh-registry.json --check before.json --out after.json --details
node --test packages/three-native/scripts/cpp-coverage.test.mjs
```

Use the output from tn-native-engine-registry-dump as fresh-registry.json. Without that flag the command reads the committed snapshot. Keep reports untracked. The priorities array intersects missing direct bindings with receiver and member names in the saved sweep. Reproduce each candidate before changing code. The optional details table includes signatures and inherited names. The saved sweep is historical evidence.

Core counts each runtime export and own public member once per kind, merging type declarations and reflection. Overloads share a row. WebGPU counts incremental names. Addons use static exports and exclude the aggregate barrel. Class keys, constants, method and callback names, and field access paths measure registry visibility. Static members lack a dedicated channel. Source matches and literal TSL names only suggest places to inspect. A registry miss can therefore be a shared implementation. A direct match cannot prove behavior.

Use --strict only to diagnose unmapped direct IDs. It exits nonzero while any remain. Never loop on that flag alone. Compare with --check against an immutable same-revision report to catch new gaps, lost bindings and disappearing inventory. Invalidate the comparison after an upstream version change and review the API delta explicitly.
