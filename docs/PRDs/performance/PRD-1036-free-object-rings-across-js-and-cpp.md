# PRD-1036: free object rings that go through JavaScript and C++

**Status:** in work, found by PRD-1032 (map row S-11).

## Problem

A game removes an object, drops every reference to it, and the memory stays in use until the page closes. This occurs
when the data of the object points back at something that holds it. Plain three.js frees all of these.

Probe on the Wasm module of `ee7e49a225` in Node, with a forced collection after 1,400 safe points:

| Game code | Result |
| --- | --- |
| a group with a child, removed | freed |
| `root.userData.me = root` | freed |
| a mixer on a removed character | freed |
| `child.userData.owner = parent` | stays |
| `root.userData.mixer = mixer` | stays |
| a `WeakMap` with the root as key and its mixer as value | stays |
| `geometry.userData.mesh = mesh` | stays |

**Cause:** a wrapper is a strong root while any C++ object references its object (`settled` in `browser-backend.ts`, the
strong handles in `adapters/v8/adapter.cpp`). The JavaScript collector cannot see that the C++ holder itself lives only
through a wrapper in the same ring. So neither side frees it. Both adapters use the same rule. Native is read in the
code, not measured.

`AnimationPlayer` made such a ring for each character that a game dropped without `dispose()`. PRD-1032 cut that one.

## Direction

A wrapper that only its parent holds becomes an edge from the wrapper of that parent, not a root. The same applies to a
mixer and its root, an action and its mixer, and a mesh and its geometry. The collector then sees the ring.

**Main risk:** a wrapper that is freed too early loses `userData` and class state of a live object. A child can move to
a new parent inside C++, or an ancestor can have no wrapper yet. Each edge needs a test for these moves first.

## Phase 1: the rule and its tests

- [x] The seven cases above are in `tests/browser-backend-gc.ts` and in a V8 adapter test. proof: four are red. Done: both tests hold these seven and four more (material, running mixer, action, whole character). On the old code the same eight of the eleven stay on web and in `native_engine_v8_object_rings`.
- [x] Tests for early release: a child moves to another parent, a parent without a wrapper, an object in two holders. proof: green on the old code. Web is done in `tests/browser-backend-gc.ts`: all three keep their data on `25688614f0`, and exactly the four rings of the table are red. The V8 test has the same three and passes them on the old code. Both tests also have what the repair makes possible: out and in again, clone and copy, a list of materials, a callback with a subclass and a private field, an action alone. Each guard of the repair was taken out once, and a test failed each time (four on desktop, five on web).

## Phase 2: the fix

- [x] Web adapter. proof: all cases free, no early release, and the cost of a safe point with 50,000 wrappers before and after. Done: `TN_BROWSER_GC_OK` with the Wasm module. Node 22, 50,000 wrappers, median of seven paired runs on a loaded PC:

  | Safe point | Before | After |
  | --- | --- | --- |
  | nothing changed | 18.4 µs | 17.4 µs |
  | one child moved | 113 µs | 119 µs |
  | the first after 50,000 new wrappers | 26 ms | 71 ms |
  | the next 140 together | 21 ms | 32 ms |
- [ ] V8 adapter. proof: the same cases in the native test, and the stress lab for 10 minutes. The native test passes, with all 128 V8 and ABI tests. The stress lab has not run. 50,001 wrappers, median of ten paired runs on a loaded PC:

  | Work | Before | After |
  | --- | --- | --- |
  | safe point, nothing changed | 9.9 µs | 10.1 µs |
  | safe point in a pass | 283 µs | 267 µs |
  | small collection after a move | 312 µs | 317 µs |
  | full collection | 2.4 ms | 2.7 ms |
  | the first safe point after 50,001 new wrappers | 3.4 ms | 9.7 ms |
  | the next 40 together | 5.2 ms | 17.9 ms |

  A wrapper costs about 0.4 µs more on desktop and 1.1 µs more on web, once. Objects that stay roots: one with two or more engine references, one in a list of materials, textures and attributes, and one whose holder has no wrapper or is unknown.

## Phase 3: the rest of the JS growth from S-8

- [ ] The open-world kit, 30 minutes there and back (`mp-line30`), median of three runs, minute 5 to 30: JS heap below +5%. Today +5.3, +0.1 and +7.8%, with a peak of 22.3 MB in each run. Over new land +9.7%. proof: the three runs, and the owner of what grows.

## Acceptance

- [x] No object ring of the table stays in memory on web and on desktop. proof: the two tests above. Both pass on `0f1beb7562`.
- [ ] No measurable cost in the stress lab. proof: instructions per tick, two runs for each arm.
