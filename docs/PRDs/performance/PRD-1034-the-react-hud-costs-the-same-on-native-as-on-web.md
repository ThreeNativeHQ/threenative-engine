# PRD-1034: The React HUD costs the same on native as on web

**Status:** PARTIAL. Phases 1, 3 and 4 are on develop. Phase 5, the page that stays on the graphics card, is on develop (#1044, `ab7cacd3f7`) and is the default on Linux where the system can run it (#1046). Against web the game is faster and a new state reaches the HUD about one refresh sooner than before. The p95 of the delay is still behind web (AC-2).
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
- [ ] Each remaining difference to web has a measured cause, and a fix or a closed lever with its number. With vsync a finished frame waits about one refresh longer in the FIFO queue than on web. With vsync off the mouse takes about 30 ms, as on web. The cause is measured and both levers below are closed as a default. Open: the cause of the click delay in AC-4. An opt-in for a later frame start is a decision of the owner.
- [x] Closed as a default: 2 swapchain images in place of 3. At 60 Hz the mouse median fell from 30 to 32 ms to 25 and 28 ms, but a large game on a 144 Hz display fell from 118 and 125 to 97 and 90 frames a second in one place, and from 72 and 72 to 65 and 64 in another (two pairs in both orders, load 6 to 9, 2026-12-26, test layer only).
- [x] Closed as a default: a frame that starts later while there is spare time. A steady light game gained about 10 to 15 ms for mouse and key and lost no refresh (two pairs). A light game with a rare jump of 20 ms lost 2 to 3 refreshes in 12 s against 0 today, and the guard for heavy games turned the lever off in many light runs (load 3 to 6, 2026-12-26, test layer only). The display queue is the buffer that hides a slow frame.
- [ ] The slower first start with an empty shader cache (141 against 123 fps, #1030): the page is part of the cause, or it is not.

### Phase 4: merge

- [x] The newest `origin/develop` is merged in, the tests above run again, and the native coverage record is regenerated as the last step (C++ changed). Order on develop: whoever is ready and green first, one at a time. Report the commit to the engine coordinator. Done: #1034 is merged as `221e8e308a` with the coverage record (81.61%, gate green). The page tests ran again on the player built from that commit, 2026-12-26, load 5 to 12: 11 of 11 pass.

### Phase 5: hold the game's frame rate under a HUD

Owner, 2026-12-26: "we should hold FPS still". The bar: with the HUD on, the game keeps at least 95% of the frames it makes with the HUD paused, in the same run, twice.

- [x] The cost is measured. The HUD's page is paused, resumed and moved to the other half of the processor in turns of 4 s, on the beach of a large outdoor game (1920x1080, RTX 2080, player `221e8e308a`, one run each): 76 frames a second with the HUD, 111 with its threads on the other half and 140 paused, then 54, 89 and 113 in a busier run. The game's thread does the same work with 38% fewer instructions a cycle.
- [x] Closed levers, each measured on that beach or on a page with one moving marker: WebKit without Skia's compositor (76 to 80 frames, 5%), its damage switches (100% of the picture is repainted with each of them), and reading the picture in strips of 64 rows without its empty tiles (the HUD's thread used 31% more processor time in the game, not 40% less).
- [x] The way around the processor works on this card. WPE WebKit hands each picture over as a DMA-BUF with a fence, and Dawn imports it. 1,645 pictures in three runs: 62 a second, none torn, none empty, 0.85 to 1.36 ms of processor time a picture against about 7.5 ms today.
- [x] The player shows a WPE page (`native/ui-overlay/src/wpe.rs`, `GpuResources::copySharedPicture`) with `TN_UI_WPE=1`. It is **off by default**, and then the device asks for the same features as before. A system without WPE WebKit 2.54, or without WebKit's sandbox (`bwrap`), keeps the WebKitGTK page. Proof: `a_system_without_the_sandbox_keeps_the_webkitgtk_page`. Without the check WebKit ends the whole process (exit 134).
- [ ] The bar holds on the beach, twice. Not in the strict reading. Frames a second, RTX 2080, 1920x1080, one run each, load 18 to 33 (other jobs on the PC):

  | Run | Page | HUD on, one half of the processor | HUD on, the player's own placement | HUD paused |
  | --- | --- | --- | --- | --- |
  | pair3 | WebKitGTK | 37 | 74 | 101 |
  | pair3 | WPE | 71 | 98 | 87 |
  | pair4 | WebKitGTK | 30 | 74 | 80 |
  | pair4 | WPE | 86 | 105 | 107 |
  | pair5, final player | WebKitGTK | 44 | 79 | 100 |
  | pair5, final player | WPE | 67 | 82 | 79 |

  With the placement that a player gets on this processor (game on one half, page on the other), WPE keeps 98% or more of the frames in all three pairs, and WebKitGTK 73% to 93%. With all threads on one half, as on a processor with one cache, WPE keeps 80% to 85%, and WebKitGTK 37% to 44%. The runs are short and the PC was busy, so a quiet repeat is open.
- [x] The page process leaks no memory. A picture that the graphics card cannot share was refused and WebKit never got it back, so it made a new 8 MB buffer for each picture. Such a picture now goes through memory. Proof: `a_page_whose_pictures_cannot_be_shared_is_shown_and_does_not_grow`, red before (908 refusals, no picture), green after (210 pictures, no growth). That this also filled the card at 02:54 and 03:16 is likely and not proven.
- [x] The graphics memory of the page process in the real game, NVIDIA RTX 2080: WPE at most 584, 563 and 578 MiB, WebKitGTK 589, 574 and 572 MiB in the same three turns. No device error in either.
- [x] CSS animations draw at the page's clock. WPE drew 190 to 200 pictures a second and the game showed the newest one only. Proof: `a_css_animation_draws_no_more_than_the_page_clock`.
- [x] Text looks the same. The first visual judge returned REGRESSION: small text was up to 14 pixels narrower, because WPE has its own hinting default. Proof of the repair: `text_is_as_wide_in_both_pages`, red with 190, 225 and 378 pixels against 200, 227 and 385, green with equal widths.
- [x] A picture that the game refuses late does not replace a newer one. Proof: `a_picture_that_is_refused_late_does_not_replace_a_newer_one` (the order rule only).
- [x] The page tests pass on the final player (`9e3fab7fa1`) with `TN_UI_WPE=1`. Proof, 2026-12-26: overlay, input, keyboard, bridge, video, target change, latency and upload in software with no graphics device, and rate on the RTX 2080 (67, 62, 67 and 60 pictures a second). The same player passes them with the WebKitGTK page: latency and rate on the card, the others in software.
- [x] A game state is in the page's next picture at once. **Cause:** the headless window of WPE has no screen, so WebKit drew the page on a timer of its own, 16 ms apart and in step with nothing. The page now gets a screen whose beat follows the game: at once after a state or an input, otherwise 60 times a second. Proof: `a_state_of_the_game_is_in_the_pages_next_picture_at_once`, 40 states at every phase of a 16 ms clock. Red on develop (median 9.3 ms, slowest 16.4 ms) and red with the fix but without the screen (10.8 and 21.0 ms), green with it (0.8 and 3.6 ms).
  - Two levers that were closed here on 2026-12-26 work with this beat: an early answer to the page, and a present that waits for the picture of a new state (at most 5 ms, and not in the last 3 ms before the vblank). Their recorded reason, that the page needs longer to draw, was wrong.
  - A HUD that draws nothing for its last few states, as a hidden one, or whose process died, holds no present. The same test covers both, and fails without the rule. Limit: after four states without a picture the page counts as quiet. So in a game that sends a value for each frame that its HUD does not show, the next visible change can come one refresh late.
  - A page with a CSS animation draws up to two pictures in a beat (90 a second against 44 on the beach of the large game). The processor time of its process stayed the same (208 against 209 ms a second), one run each.
  - The large game does not get slower: with the HUD on and the player's own thread placement 143 frames a second against 146 with the page paused, and 136 against 141 on the player before. With all threads on one half of the processor 136 and 127. One run each, load 5 to 6.
  - The page tests pass on the final player with both pages: overlay, input, keyboard, bridge, video, target change and upload in software, latency in software (WPE) and on the RTX 2080 (WebKitGTK), rate on the RTX 2080 (both).
- [x] Keys and mouse reach the game before each picture. The player gave them to the game at its 60 Hz tick only, so 4 of 50 keys missed a whole frame, and on a faster monitor the mouse moved the camera only 60 times a second. A browser gives them before each frame. This is on for every game. Proof: `player-real-input.mjs` with core's `InputMap`: 40 taps give 40 presses and 40 releases in turn, and 100 pixels of mouse movement arrive as 100, for a game that reads its input at each frame and for one that reads it at each tick with taps shorter than a tick. With a planted fault, latches cleared at a frame without a tick, 17 and 22 of the 40 presses arrive. Red before with "the game never saw input in a frame without a tick", green after.
- [x] The check of WebKit's sandbox ends after 2 s when the sandbox hangs, and the game keeps the WebKitGTK page. Proof: `a_system_without_the_sandbox_is_seen_before_wpe_starts` with a program that hangs.
- [ ] **Product gate (João, 2026-12-26): a packaged Linux game starts with the fast HUD from its delivered artifact.** The player installs nothing, sets no variable and runs no command. A slow HUD only because the library is not in the package is not completion. This replaces the decision of the same day to depend on a system package. Until this box is ticked, the new page is runtime ready, not product ready. Proof: the package that a real build of a game makes, on a clean supported system without WPE WebKit and without flags. The log names `{"engine":"wpe"}`. Then the frame cost of the whole game, measured apart from the HUD's own cost and the input delay. João's go on 2026-12-26: WebKit's sandbox runs where the system lets it start, and the page runs without it elsewhere, as Ubuntu 24.04 does not. "It just works everywhere." The package carries WPE WebKit 2.54.5, built on Ubuntu 24.04, in `wpe/` (66 MB to download, 167 MB unpacked). The page draws on the card that the game uses, so a laptop with two cards gets it too. Proof, 2026-12-26: the package of a scaffolded starter game in clean containers without WebKit, Intel Iris Xe, real display. Ubuntu 24.04, Ubuntu 26.04, Debian 13, Arch and Fedora, each with and without the sandbox: `{"engine":"wpe"}`, and the HUD is in each picture. Open, so the box stays open: the archive is not public, and the finished package did not run on an NVIDIA card. Not run on AMD.
- [x] The page is the default on Linux where WPE WebKit 2.54 or later is installed and the graphics device imports its pictures (João, 2026-12-26, after proofs on Intel and Wayland). `TN_UI_WPE=0` asks for the WebKitGTK page, and `TN_UI_PAGE` in the log names the page and the reason. Proof, RTX 2080: with nothing set the overlay test runs WPE where it is installed and WebKitGTK where it is not, and `TN_UI_WPE=0` gives WebKitGTK. The card check of the test (`TN_UI_PICTURES=shared`) fails in the last two cases, as it must.
- [x] An older WPE WebKit keeps the WebKitGTK page. Proof: the overlay test on Debian 13 beside its WPE WebKit 2.48.3, `TN_UI_WPE_REFUSED: wpe_display_headless_new is missing`, then PASS.
- [x] Other cards than NVIDIA. The page takes the picture layouts that Dawn names for the device. Proof: the overlay test on an Intel HD 620, pictures shared with Intel's layout `0x100000000000002`, which the old fixed list did not have. The RTX 2080 uses `0x300000000606014`. Not run on AMD.
- [x] A Wayland session. The player asks SDL for X11 with either page (`run.cpp`, `v8_main.cpp`), so each game runs through XWayland there. Proof: the overlay test inside Weston 15 (headless, OpenGL renderer) with its XWayland, both pages, pictures shared. A native Wayland window does not exist in the player and is another feature.
- [x] More than 60 pictures a second on a faster monitor: the refresh rate of the window's screen, at most 120. In the large game at 240 Hz, 240 pictures a second made the mean frame with the HUD on 7.0 to 7.3 ms against 6.4 to 6.5 ms before, and 120 made it 6.7 to 6.9 against 6.6 to 6.8 ms. Two pairs each, load 5 to 9.
- [x] The memory of the page's process stays flat. Proof: the large game for 10.5 minutes on the Intel HD 620, 172 MB on the card and 273 to 291 MB of memory from the first to the last look.
- [x] A select list, a page process that dies, and a window that changes its size. Proof: `player-ui-select.mjs` and `player-ui-resize.mjs`, both pages, RTX 2080.
- [x] The start is not slower, although the page now starts after the graphics device. Time to the menu of the large game, 4 runs each: 1.79 to 1.88 s with the new page, 1.82 to 1.93 s with the old page, 2.06 to 2.22 s before.
- [x] The game keeps its frames on a slow graphics card. The first pairs on the Intel HD 620 failed: the new page gave 41 pictures a second on the beach of the large game, and the WebKitGTK page 45 to 47. The page's script and a CSS animation each drew a picture, about 100 a second, and the game took about 45. Now the page works first and one picture shows both. Proof, `a_css_animation_and_a_moving_hud_share_one_picture`: 345 to 361 pictures in 3 s before, inside its limit of 120 to 210 after. Final pairs in turns, two runs each, load 3 to 5, 69 to 81 °C, at the same points of the beach: 42 to 57 against 39 to 45 with the WebKitGTK page.
- [x] GTK logs no fault. Since #1034 a committed picture was read before GTK gave the page its new size, so GTK logged a critical fault at the start and at each new size, and a playtest counts that as an error of the game. Proof: `a_page_is_drawn_only_after_gtk_gave_it_its_size` counts 61, 61 and 62 faults before and none after. The racing kit's own `test:native`, software renderer, failed 8 of 8 runs before and passes 8 of 8 now.
- [x] Windows, macOS, Android and iOS start as before. The page starts after the graphics device only under `__linux__` without `__ANDROID__` (`run.cpp`), and only there Dawn is asked for the shared pictures (`context.cpp`).
- [x] The start menu looks like on web. A fresh visual judge returned NEUTRAL for the menu and the game, and saw a brighter first button in the menu. It has the focus, and WPE shows the focus style as Chrome does (mean colour 111, 90, 63 against 110, 90, 63). The WebKitGTK page never showed it (79 to 90, 67 to 74, 52 to 54).
- [x] The page answers for the devices and settings of the PC as the WebKitGTK page does. João saw it first: a menu button lost its hover movement. **Cause:** a headless display names no input device, so `@media (hover:hover)` was false, and Tailwind puts each `hover:` class there. A comparison of 40 answers found more: the desktop's dark mode, its language, touch events on a PC without a touchscreen, double clicks (each press counted as a first one) and the font of unstyled buttons and fields. Proof: `player-ui-overlay.mjs`, red with `media 00000`, green after on both pages: the media answers, no touch, the pixels of a hovered element and back, and a double click. Different on purpose, as in Chrome: the page has the focus and shows the browser's focus ring, a middle press gives `auxclick`, and a drag selects text. Different and unseen: `screen.width` is the window's. The wheel and the cursor's shape never reach either page.
- [x] A page whose process dies comes back, with both pages: the game gets its keys and presses back at once, the page loads again up to 3 times a minute, and then it leaves the screen with `TN_UI_PAGE_GONE`. Proof: `player-ui-select.mjs` kills the page 4 times (HUD back after the first, K reaches the game, nothing on the screen after the last).
- [x] A film shows its own colors. **Cause:** WebKit's GL video sink gives a solid green picture on an NVIDIA card (RTX 2080). With the NVIDIA driver loaded, the WPE page plays without that sink (`WEBKIT_GST_DISABLE_GL_SINK=1`, a value of the user wins). The WebKitGTK page keeps it: without it the same film took 63 to 67 % of a core instead of 43 to 46 %. Proof: `player-ui-video.mjs` with a red film on the RTX 2080, center 0,129,0 with the sink and red without it. Cost, 1080p at 60 pictures a second, one run each: 77 % of one core in the page's process against 38 %. The WebKitGTK page needs 43 % there.
- [x] A PC with two or more graphics cards, one of them with the NVIDIA driver, keeps the WebKitGTK page, decided before the page starts. WebKit's headless display takes the first card it finds (`WPEDisplayHeadless.cpp`, 2.54.5), and the player cannot see from the page which card that is. Proof: unit test of the decision, both directions. Two cards: not tested on real hardware. Two cards without the NVIDIA driver get the new page, and a refused picture goes through memory there, also not tested.
- [ ] With the NVIDIA driver, a refused picture cannot go through memory: `gbm_bo_map failed` (RTX 2080, forced with an empty layout list). So `TN_UI_WPE=1` does not force the page where the card names no layouts, and a picture refused later leaves the game without a HUD, named once in the log. A way out, not tried: let WebKit draw without a graphics device then.
- [ ] A game whose WPE page never draws has no HUD until it starts with `TN_UI_WPE=0`. The log says so after 10 s (`TN_UI_WPE_NO_PICTURE`). The WebKitGTK page cannot take over in the same process, because both libraries register types of the same names. Not reproduced.
- [ ] Open: an automated test of a refused import and of the fences. The slowest mouse and key delays at 60 Hz, 10 to 20 ms longer than on web (AC-2).
- [x] A page at rest draws a hover as soon as web does. **Cause:** a page at rest listens to the beat only after it has handled the hover, so the beat that came at once was lost and the next came one refresh later. Now the beat comes again after 2, 4 and 8 ms until the page draws. Proof: unit test `a_page_at_rest_draws_its_news_without_waiting_for_a_refresh` (20 ms before, at most 10 ms after), and three rounds in turns on a real screen (table below): hover 50, 59 and 52 ms before, 33, 30 and 35 ms after, web 50, 32 and 16 ms. The blur of a menu was not the cause.
- [x] The hidden display of the tests (gamescope, headless) paces a game wrongly. It hands images back in pairs, so the steps of a game at 60 Hz are 2 to 5 ms and then 30 to 33 ms apart, on the RTX 2080 and on Intel, with both pages. On a real screen the same player steps every 16.3 to 16.8 ms, on X11 and on Wayland (Intel HD 620, 300 steps, three runs). So delays that were measured on the hidden display are up to one refresh too long for native. A gamescope window on a real screen paces correctly (16.3 to 16.9 ms) and still takes test clicks.
- [ ] CI images have no WPE WebKit, so `test:ui-native` prints `TN_UI_WPE_NOT_CHECKED` there and skips its five WPE tests.
- [x] A visual judge that did not write the change returns NEUTRAL or IMPROVEMENT. Proof: a second fresh judge returned NEUTRAL for the boat and the beach on the final player, with ten strings of equal width. Not judged: menus, motion, and exact transparency.

## Acceptance criteria

- [ ] AC-1: A large outdoor game, same machine and scene: native shows at least as many HUD pictures a second as web. CLOSE, one run. With `TN_UI_WPE=1` and the same counter in both pages (load 12 to 15, 2026-12-26 06:57), the HUD changes 54 times a second on native against 59 on web in the boat, and 53 against 56 on the beach. The game itself runs at 139 against 80 fps and at 118 against 80 fps. A busier turn (load about 30) gave 56 native pictures against 34 web changes on the beach, but these two counters differ: web also counts changes that nobody sees, such as those of a hidden part. The older numbers in this box compared them, so they were too low for native.
- [ ] AC-2: State to screen, p95: native is not slower than web, on the same capture, in three paired runs. FAILED at 60 Hz with vsync, a game with 8 ms of script, 25 samples a run, four paired runs in one turn, load 6 to 11, 2026-12-26, final player with `TN_UI_WPE=1`. Medians: key 32 to 35 ms, before 48 to 61 ms, web 16 to 31 ms. Mouse 31 to 34 ms, before 33 to 35 ms, web 17 to 31 ms. In two of the four runs web was one refresh faster (16 to 18 ms) than in the other two (30 to 31 ms). The p95: key 47 to 51 ms against 27 to 37 ms, mouse 41 to 49 ms against 28 to 37 ms. What is left is not the page: a finished picture waits 7 to 24 ms in the display queue, because the frame loop drifts against the refresh. That drift belongs to the hidden test display, see above. Not measured again on a real screen.
- [ ] AC-3: A large outdoor game on native: the HUD adds no more to the frame time (p50 and p99) than it adds on web. MET with `TN_UI_WPE=1`, FAILED with the default page. RTX 2080, 1920x1080, 240 Hz, load 3 to 10, 2026-12-26, HUD hidden every other 4 s, one place in the game, about 1 ms is noise:

  | The HUD adds, in ms | Web, 3 runs | `TN_UI_WPE=1`, 4 runs | Default page, 3 runs |
  | --- | --- | --- | --- |
  | Mean | +1.9, 0.0, -0.2 | +0.1, +1.2, -0.2, -0.3 | +6.3, +5.9, +5.1 |
  | p50 | 0, 0, 0 | -0.3, +0.9, -0.4, -0.4 | +6.7, +6.6, +5.1 |
  | p99 | +8.3, 0, 0 | 0.0, +2.7, -0.1, +0.2 | +18.8, +8.8, +8.6 |

- [ ] AC-4: Click to answer: native is not slower than web. MET at 60 Hz on a real screen with the WPE page, see the second table. Open: 240 Hz on a real screen, and the NVIDIA card there. The first table was measured on the hidden display, which paces native wrongly. A button in the page, the game changes a state, the page shows it. 50 clicks a run, p50 (p95) in ms, same machine and day, no click lost:

  | Display and game | Web | `TN_UI_WPE=1` | Default page |
  | --- | --- | --- | --- |
  | 60 Hz, 8 ms of script, 3 runs | 31, 17, 31 (37, 26, 36) | 38, 36, 38 (51, 59, 55) | 64, 65, 65 (84, 95, 88) |
  | 240 Hz, 2 ms of script, 2 runs | 9, 10 (12, 14) | 18, 19 (25, 25) | 29, 27 (45, 40) |

  On a real screen: Intel HD 620, 60 Hz, 1920x1080, a moving game under both pages, native and Chromium in turns, 30 actions a run, none lost, median (p95) in ms, 2026-12-26. The game stayed at 60 frames a second in all 24 native runs.

  | Page and game | Action | Native | Web |
  | --- | --- | --- | --- |
  | Moving page, 8 ms of script, 6 rounds | Click | 32.2 to 34.0 (37.6 to 47.1) | 31.5 to 49.8 (34.6 to 54.1) |
  | Moving page, 8 ms of script, 6 rounds | Hover | 27.1 to 28.5 (33.2 to 35.5) | 32.1 to 49.5 (35.4 to 55.4) |
  | Page at rest, 2 ms of script, 3 rounds | Click | 41.8 to 43.1 (49.8 to 57.5), before 45.2 to 70.1 | 32.2 to 48.8 (35.0 to 56.0) |
  | Page at rest, 2 ms of script, 3 rounds | Hover | 29.5 to 34.8 (42.6 to 45.6), before 49.6 to 58.9 | 16.3 to 49.6 (24.5 to 55.5) |

  Then the game also waits, at most 3 ms and only after a click on the page, for the page's answer (#1056). Same screen, 3 rounds, click, median (p95) in ms: page at rest 42.3 to 42.5 before, 26.2 to 26.5 (34 to 37) after, web 31.8 to 47.8. Moving page 33.7 to 33.8 before, 27.8 to 28.9 after, web 33.0 to 49.5. 60 frames a second in all runs. At 144 Hz on the hidden display with 1, 4 and 6 ms of script, 10 pairs: mean and p99 of the frame time are the same in 9 pairs, the last one was slower (9.01 against 8.63 ms) at load 18 to 20. Frames longer than 18 ms: 7 in 600 clicks, before 1.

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
