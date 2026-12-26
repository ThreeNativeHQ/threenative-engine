# PRD-1034: The React HUD costs the same on native as on web

**Status:** PARTIAL. Phase 1 is written and its unit tests pass. Native against web is not measured yet.
**Owner goal (2026-12-25):** "react UI on native must have same performance as on web. no lag at all, including when drawing huds and etc."
**Test ground:** A large outdoor game (owner, 2026-12-25), a HUD whose markers follow the camera in each frame.
**Follows:** #1018 (menus answer at once) and #1030 (the page is drawn on the graphics card, 16 to 18 pictures a second became 48 to 51).

## Problem

On desktop the page is a WebKitGTK view that is drawn offscreen. Each change of the HUD goes this way:

```mermaid
flowchart LR
  A[Game state] -->|up to 8 ms wait| B[Web thread] --> C[React and WebKit] --> D[Draw 8.3 MB] --> E[Merge and compare 8.3 MB] --> F[Upload 8.3 MB] --> G[Screen]
```

A marker of 64 x 64 pixels pays for the full 1920 x 1080 picture three times. The browser pays only for the marker.

## Phases

### Phase 1: pay only for what changed

- [x] The merge scans the picture and writes only the tiles (64 x 64) that changed, into buffers that go round. Proof: `cargo test --lib` in `native/ui-overlay`, 37 passed in 5 of 6 runs (`the_mailbox_learns_how_long_the_games_frames_take` is a wall-clock test that also fails 1 run in 6 on the baseline, at load 110), with `recycled_buffers_catch_up_with_the_pictures_they_missed` and `two_far_parts_of_a_hud_are_two_small_rectangles`.
- [x] The renderer uploads only those tiles. Proof: `gpu_resources_test borrowed_texture_writes` (two far parts arrive and nothing around them does) and `render_database_test overlay_over_frame` (4 + 28 bytes for the parts, 64 for a frame with an unknown base) exit 0 on Debian, Iris Xe, 2026-12-25, with 7 neighbor cases.
- [x] A state of the game wakes the web thread at once, not at its next 8 ms timer. Proof: `a_command_wakes_the_web_thread_once_until_it_is_served` passes, and it fails when `send` only queues.

- [x] A page's frame is read as soon as WebKit commits it. GDK painted the offscreen window on a 60 Hz clock of its own, so each frame waited for it, and a page on a faster monitor could show 60 pictures at most. Proof: `a_page_frame_is_read_as_soon_as_webkit_commits_it`, 3 to 4 ms at the median against 33 ms without the fix, 8 of 8 paired runs (small page, software drawing, 2026-12-25).
- [x] The player always quits. WebKit can deadlock when the thread of its run loop exits while a message of the page arrives. Proof: `a_page_that_keeps_talking_does_not_hold_the_exit`, 0 of 180 runs hang against 9 of 180 with the old exit.

### Phase 2: measure native against web

- [x] One judge times both platforms on the display itself: the screen judge below, 7 runs on web and 16 on desktop players. A `--target web` for `verify-ui-cadence` was written and removed unrun, because the judge measures the same path.
- [ ] Baseline numbers of develop `6464aeb1fb` on the same machine: pictures a second, state to screen, `drawMs`, `copyMs`, frame time with the HUD and without it.
- [ ] The same numbers with phase 1.

### Phase 3: close what is left

- [x] The player takes the page's picture right before the present, not before it draws the world, and a present that waits for the next frame boundary takes it there. Proof: the screen judge below, faster in 4 of 4 comparisons (3 to 10 ms).
- [x] A vsync game keeps its refresh rate under a HUD, and its picture does not wait for the next surface image. The guard of long script turns also counted the wait for the vblank, broke in and presented one frame more. Each present now acquires the next image at once. Proof: `player-ui-rate.mjs vsync` fails on the player before (56 and 57 frames a second) and passes after (60 and 60).
- [x] A mouse move during the game's script reaches the page before the frame waits for its present. Proof: the screen judge, faster in 4 of 4 paired runs (1 to 9 ms).
- [x] Closed lever: hold the present until 2.5 ms before the vblank, and take the picture then. With a period estimated from the acquires the game fell to 19 frames a second. With the display's own rate and a brake it kept 60, and was not faster than the player without it: four mirrored runs each, 35 samples a run, load 41 to 82, mouse 49 to 53 ms against 45 to 55 ms, key 61 to 69 ms against 50 to 71 ms.
- [x] A frame that waits for its present goes out before the renderer replaces the targets it shows. The late picture had made one black frame for each change of the sample count or the render scale in play (found in review). Proof: `player-target-change.mjs`, 253 and 269 of 1920 captures dark on the player before the fix, 0 on the fixed player in 3 of 3 runs, 0 on develop (software renderer).
- [x] A menu stays alive while a loaded world shows for the first time. That render uploads all textures and models on the game thread, and nothing served the page in it: 350 to 680 ms in a large outdoor game, and a click on "Settings" showed its picture after 690 to 718 ms. The players before phase 3 had the same block (renders of 392 to 420 ms). The renderer now asks the player between two uploads, program builds or shadow meshes, and the player serves the page at most 20 times a second there. It paints only over a whole frame of the world, and the page's messages wait for the loop. Proof: `player-ui-upload.mjs`, RTX 2080 runs in PR #1043. Red without the fix in 3 of 3 runs, green in 3 of 3. A build that hands the messages over inside the render is red in 3 of 3, and a build that ignores new targets is red in 3 of 3 (36 to 39 captures over an empty world).
- [ ] Each remaining difference to web has a measured cause, and a fix or a closed lever with its number. Open: with vsync a finished frame waits about one refresh longer in the FIFO queue than on web. With vsync off the mouse takes about 30 ms, as on web.
- [ ] The slower first start with an empty shader cache (141 against 123 fps, #1030): the page is part of the cause, or it is not.

### Phase 4: merge

- [x] The newest `origin/develop` is merged in, the tests above run again, and the native coverage record is regenerated as the last step (C++ changed). Order on develop: whoever is ready and green first, one at a time. Report the commit to the engine coordinator. Done: #1034 is merged as `221e8e308a` with the coverage record (81.61%, gate green). The page tests ran again on the player built from that commit, 2026-12-26, load 5 to 12: 11 of 11 pass.

### Phase 5: hold the game's frame rate under a HUD

Owner, 2026-12-26: "we should hold FPS still". The bar: with the HUD on, the game keeps at least 95% of the frames it makes with the HUD paused, in the same run, twice.

- [x] The cost is measured. The HUD's page is paused, resumed and moved to the other half of the processor in turns of 4 s, on the beach of a large outdoor game (1920x1080, RTX 2080, player `221e8e308a`, one run each): 76 frames a second with the HUD, 111 with its threads on the other half and 140 paused, then 54, 89 and 113 in a busier run. The game's thread does the same work with 38% fewer instructions a cycle.
- [x] Closed levers, each measured on that beach or on a page with one moving marker: WebKit without Skia's compositor (76 to 80 frames, 5%), its damage switches (100% of the picture is repainted with each of them), and reading the picture in strips of 64 rows without its empty tiles (the HUD's thread used 31% more processor time in the game, not 40% less).
- [x] The way around the processor works on this card. WPE WebKit hands each picture over as a DMA-BUF with a fence, and Dawn imports it. 1,645 pictures in three runs: 62 a second, none torn, none empty, 0.85 to 1.36 ms of processor time a picture against about 7.5 ms today.
- [ ] The player shows a WPE page (`native/ui-overlay/src/wpe.rs`, `GpuResources::copySharedPicture`). A system without WPE keeps the WebKitGTK page. Until the bar holds it needs `TN_UI_WPE=1`.
- [ ] The bar holds on the beach, twice. First run, 2026-12-26 02:54: void. The graphics card ran out of memory while the game loaded, and the picture was black. On an Intel HD 620 the page uses the memory it uses today (197 MB) and at most 3 picture buffers in 1,600 pictures, with no device error. The cause is the page: another lane measured 6,952 MB in a WPEWebProcess of this branch on the RTX 2080 (03:16).
- [ ] The page process leaks no graphics memory on NVIDIA: a test that fails before the fix, and the memory of the page process measured beside a real game (both are conditions of the coordinator for the merge).
- [ ] A page in WPE takes keys, keyboard layouts, select lists, sound and video like the WebKitGTK page, and the 11 page tests pass on it. So far `ordinary_controls_use_native_focus_and_editing` and `a_page_that_keeps_talking_does_not_hold_the_exit` pass on both pages, 3 of 3 runs each, software renderer.
- [ ] WPE reaches the player of a game. Decided 2026-12-26: as a system package, like WebKitGTK today (`wpewebkit` on Arch, `libwpewebkit-2.0-1` on Debian and Ubuntu), and not in the game's download (148 MB, 42 MB packed, and its processes are looked up in a fixed system folder). Without it, or with a version before 2.54, the game keeps the WebKitGTK page. Debian 13 has 2.48, so it stays on that page.
- [ ] A visual judge that did not write the change returns NEUTRAL or IMPROVEMENT.

## Acceptance criteria

- [ ] AC-1: A large outdoor game, same machine and scene: native shows at least as many HUD pictures a second as web. NOT PROVEN. Final player at load 19 to 20, one run each, 2026-12-26: beach 43 native against 51 web (game 42 against 60 fps), boat 13 native against 56 web (game 56 against 60 fps). In the boat the page itself published only 21 pictures a second. An earlier round at load 39 to 44 gave 32 native, 16 web and 20 on develop on the beach, but the PC was overloaded and web suffered most. The two counters differ: web counts each frame with a page edit, also an edit that does not change the picture, and native counts pictures that differ. So these HUD numbers do not prove a gap or parity. The frame rates are comparable. Cause of the difference: the game sets `hidden = true` on hidden parts in each frame, which a browser reports as an edit. The web counter now compares the content of the page.
- [ ] AC-2: State to screen, p95: native is not slower than web, on the same capture, in three paired runs.
- [ ] AC-3: A large outdoor game on native: the HUD adds no more to the frame time (p50 and p99) than it adds on web.
- [ ] AC-4: Click to answer: native is not slower than web.
- [x] AC-5: `player-ui-rate`, `player-ui-latency`, `player-ui-overlay`, `player-ui-bridge` and `late_pipelines` pass. Proof, final player, RTX 2080, 2026-12-26: all pass, and `player-ui-video` and `player-target-change` too. Paired in one card turn at load 26 to 38: `hud` 61 and 62 pictures a second against 60 and 60 on develop, `vsync` 60 and 60 frames a second, and 60 and 60 on the player without the black frame fix. At load 72 to 82 the same player missed both limits once (`hud` 56 of 60, `vsync` 51 of 58), so these two tests need a PC that is not overloaded.
- [x] AC-6: A visual judge that did not write the change returns NEUTRAL or IMPROVEMENT on HUD frames before and after. Proof: NEUTRAL on both pairs, RTX 2080, a still HUD over a 3D scene after a marker crossed it, 0 different pixels (2026-12-25). Stills do not show motion. Images: branch `prd-1034-screenshots`.

## The 60 Hz limit

Measured with a small WebKitGTK program and a simulated 144 Hz monitor (2026-12-25): 60 pictures a second through GDK's clock, 143 when each frame is read at its commit. A display without a real monitor behind it, like the hidden one of the tests, gives WebKit no refresh signal, so there the page's own animation stays at 60 while Chrome runs at 240. That is a limit of the test display. A real monitor above 60 Hz is not measured.

## Mouse and key to the screen

A judge moves the real pointer or presses a key, and times the change of a pixel on the display. Both platforms show the same HUD page over a game with 8 ms of script. Hidden 1920x1080 display at 60 Hz, RTX 2080, 30 samples a run, medians in ms, 2026-12-25. Other work ran on the processor (load 5 to 34), so differences of a few ms are noise.

| Player | Mouse | Key | Game frames a second |
| --- | --- | --- | --- |
| Web (Chrome), 7 runs | 20 to 34 | 20 to 45 | not logged |
| develop `6464aeb1fb`, 1 run | 114 | 122 | 49 to 58 |
| Phase 1, 1 run | 70 | 92 | 50 |
| Picture right before the present, 3 runs | 67 to 70 | 80 to 82 | 52 |
| Early acquire, no extra presents, 6 runs | 47 to 53 | 48 to 65 | 60 |
| Mouse before the wait, 4 runs | 41 to 50 | 55 to 66 | 60 |
