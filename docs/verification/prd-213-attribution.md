# PRD-213: driver-held GPU memory attribution on a physical Pixel 8

**Date:** 2026-12-20. **PRD:** [PRD-213](../PRDs/done/PRD-213-gpu-memory-is-accounted-and-bounded.md).
**Lane:** physical Pixel 8 (API 37.1, wireless adb), serial
`adb-37251FDJH0037Z-LeYscu._adb-tls-connect._tcp`. Every number in this record is from that
phone unless a row says otherwise.

**Build.** Bayview staging copy of the out-of-repo sandbox `fps-framework` at commit `04f930d`
(`@threenative/core`/`physics`/`ui` 0.3.3, `create-threenative` 0.2.6, sky split present). The
three model GLBs (`enemy-terrorist`, `player-viewmodel`, `weapon-ak47`) were copied from
`public/models/` to `public/assets/` so the game's raw asset URLs resolve; no game or engine
source was changed. The APK was built with `THREENATIVE_SKIP_ASSET_PREFLIGHT=1 threenative
build --target android` and logged
`TN_FPS_ASSETS_LOADED:enemy(9 clips),viewmodel,sky,town textures,audio(30)` on every measured
launch. Skipping asset preflight is a packaging caveat, not a runtime allowance: all assets the
game asks for loaded and the Play scene rendered.

## 1. Method

- Session sequence: install the APK once, then per cold launch force-stop `com.threenative.bayview`,
  wait for the process to disappear, optionally seed
  `files/mystral/storage/default.json` for an ablation arm, clear logcat and launch
  `MystralActivity`.
- `dumpsys meminfo com.threenative.bayview` was sampled continuously for 30 to 60 s with host
  timestamps recorded before and after each call (about 2 Hz, one call at a time over adb).
  logcat captured `TN_GPU_TEXTURES`, `TN_GPU_BUFFERS`, `TN_PRESENTS_TICK`, `TN_FPS_BOOT_MS` and
  `TN_FPS_ASSETS_LOADED` with epoch timestamps. At the end of each run the harness also saved
  `/proc/<pid>/status`, `smaps_rollup`, `maps`, `dumpsys gpu` and `dumpsys meminfo` steady state.
- Every device command ran under `flock /tmp/tn-pixel8.lock`. `pixel8-restore.sh` ran before the
  lock was released after each device session.
- Battery temperature read before each launch: 27.3 to 35.0 °C (273 to 350 in `dumpsys battery`
  tenths of a degree), all below the 40.0 °C limit.
- Ablation arms used the game's existing `TN_ABLATE_*` localStorage switches (`SOLDIERS`, `TOWN`,
  `SKY`, `IBL`) and were read back from the app's storage before launch. They hide draws; they do
  not delete materials or textures that were already created, so an ablation drops only the
  textures that no remaining visible mesh uses.

## 2. Requested bytes at steady state

Verbatim steady marker from baseline launch L1 (identical textures and counts in L2 and L3):

```
TN_GPU_TEXTURES:{"totalMB":665,"count":78,"buckets":[{"k":"4096x4096 rgba8unorm-srgb mips13","n":2,"mb":170},{"k":"4096x4096 rgba8unorm mips13","n":2,"mb":170},{"k":"1536x1536x6 rgba8unorm-srgb","n":1,"mb":54},{"k":"1024x1024 rgba8unorm mips11","n":8,"mb":42},{"k":"1024x1024 rgba8unorm-srgb mips11","n":7,"mb":37},{"k":"2048x2048 rgba8unorm","n":2,"mb":32},{"k":"2048x2048 depth24plus","n":2,"mb":32},{"k":"3072x1536 rgba8unorm-srgb mips12","n":1,"mb":23},{"k":"512x512 rgba8unorm mips10","n":12,"mb":15},{"k":"1056x475 rgba16float msaa4","n":1,"mb":15},{"k":"768x1024 rgba16float","n":2,"mb":12},{"k":"1024x512 rgba8unorm mips11","n":4,"mb":10}],"bucketsTotal":22}
TN_GPU_BUFFERS:{"totalMB":31,"count":2196,"buckets":[{"k":"vertex|copysrc|copydst","n":292,"mb":29},{"k":"index|copysrc|copydst","n":79,"mb":1},{"k":"uniform|copydst","n":1822,"mb":0},{"k":"copydst|mapread","n":1,"mb":0},{"k":"copysrc","n":1,"mb":0},{"k":"uniform","n":1,"mb":0}]}
```

`totalMB` is MiB (`bytes / 1048576`). The 665 MiB textures plus 31 MiB buffers total
**696 MiB requested**. The marker counts JS `device.createTexture` / `createBuffer` sites only,
so the swapchain (`EGL mtrack`), the canvas-2D texture and driver-internal allocations are
outside it.

The requested textures decompose as follows (the marker prints only the top twelve buckets;
smaller buckets hold the remainder):

| Component | MiB | Evidence |
| --- | ---: | --- |
| AK47 4096x4096 maps | **340** | `4096x4096 rgba8unorm-srgb` n=2 170 plus `4096x4096 rgba8unorm` n=2 170. The four 4096² images are `T_Exterior_D`, `T_Exterior_metallic-roughness`, `T_Interior_D`, `T_Interior_metallic-roughness` in `weapon-ak47.f5152792.glb`; they disappear from the marker when soldiers are hidden. |
| Sky and IBL | **89** | 54 (`1536x1536x6 rgba8unorm-srgb` cubemap conversion) + 23 (`3072x1536` equirect background) + 12 (`768x1024 rgba16float` PMREM pair for the 1024x512 IBL source). The sky split is already applied in this build, so the PMREM pair is 12 MiB, not 48 MiB. |
| Town and viewmodel loose textures | **about 120 to 130** | 1024² unorm 42, 1024² sRGB 37, 512² unorm 15, 512² sRGB 9, 1024x512 unorm 10, 1254² sRGB 7, plus smaller buckets. These are the loose JPEG/PNG maps from `public/assets/`; `player-viewmodel.glb` alone carries sixteen 512² PNGs. |
| Shadow maps | **64** | `2048x2048 rgba8unorm` n=2 32 (colour/shadow targets) plus `2048x2048 depth24plus` n=2 32. |
| Frame render targets (1066x475 effective, 0.44 scale) | **26** | `1056x475 rgba16float msaa4` 15 + `1056x475 depth24plus msaa4` 7 + resolve 3 + depth 1 (last two below the top-12 print). |
| Other textures | **about 15 to 25** | Enemy WebP maps, small helper maps and remaining buckets. |
| Buffers | **31** | 292 vertex buffers 29 MiB, 79 index buffers 1 MiB, plus ~1,800 small uniform buffers. |

The marker does not distinguish per-texture ownership for the smaller buckets; the town and
other rows are therefore ranges, not exact splits. The four largest named rows (AK47, sky/IBL,
shadows, frame targets) plus buffers account for 550 MiB of the 696 MiB request.

## 3. Cold launches: driver-held totals next to the request

Five cold launches of the same APK are reported: L1 to L3 at 45 s, `baseline60` at 60 s in the
paired native-UI window, and `slow45` at 45 s under heavier host contention, which had not
finished loading all textures when sampling ended. Steady rows are the `meminfo-steady` capture;
`slow45` is the last sample.

| Run | Temp °C | Requested MiB | `GL mtrack` MiB | `EGL mtrack` MiB | `Graphics` MiB | GL excess | Graphics excess | Process RSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Loading probe, no game content | n/a | 28 | 233.5 | 70.5 | 304.1 | 205.5 | 276.1 | 699.7 |
| Baseline L1 | 27.3 | 696 | 1,376.6 | 90.2 | 1,466.7 | 680.6 | 770.7 | 2,842.9 |
| Baseline L2 | 27.3 | 696 | 1,369.1 | 76.0 | 1,445.1 | 673.1 | 749.1 | 2,465.6 |
| Baseline L3 | 27.8 | 696 | 1,225.2 | 76.0 | 1,301.1 | 529.2 | 605.1 | 2,380.6 |
| Baseline slow45 | 35.0 | 664 | 1,194.0 | 76.0 | 1,270.0 | 530.0 | 606.0 | 2,731.8 |
| Baseline60 (paired window) | 35.7 | 696 | 1,369.4 | 90.2 | 1,459.6 | 673.4 | 763.6 | 2,617.9 |

For every steady row, `Graphics = GL mtrack + EGL mtrack` exactly, and `dumpsys gpu`'s
`Proc <pid> total` equals `Graphics` within 0.01 MiB on the four complete runs and within 1 MiB
on `slow45` (L1: 1,466.7 MiB, L2: 1,445.1 MiB, L3: 1,301.1 MiB, baseline60: 1,459.6 MiB). The
GPU-side service and kernel accounting therefore agree with `meminfo`: the `Graphics` bytes are
attributed to this process, not to a reporting artefact.

`GL excess` is `GL mtrack - requested`; `Graphics excess` is `Graphics - requested` and
includes the EGL swapchain.

### 3a. Cold-launch progression and the old ~480 MiB observation

The old 2026-08-23 record took its first `GL mtrack` sample at 1 to 2 s and called the 480.1 MiB
value a floor. On the current 0.3.3 build, the same process state is lower at 2 s and the
480 MiB level is crossed during the asset-upload staircase:

| t (s) | GL L1 MiB | GL L2 MiB | GL L3 MiB | Requested texture marker at that time | Graphics range MiB |
| ---: | ---: | ---: | ---: | --- | ---: |
| 0.5 | 49 | 49 | 9 | launching, no game content | 9 to 120 |
| 1.0 | 231 | 56 | 58 | launching | 152 to 269 |
| 2.1 | 248 | 248 | 249 | 28 MiB, 4 frame targets | 319 |
| 3.1 | 250 | 250 | 251 | 28 to 115 MiB | 320 to 321 |
| 4.0 to 5.0 | 382 to 478 | 403 to 482 | 251 to 469 | 115 to 142 MiB, 4.5 s L1 | 452 to 557 |
| 6.0 | 547 | 482 | 480 | 142 to 191 MiB | 556 to 623 |
| 9.0 | 617 | 622 | 631 | 210 to 234 MiB | 693 to 707 |
| 15.0 | 684 | 624 | 632 | 254 MiB | 700 to 761 |
| 21.5 | 1,222 | 1,224 | 1,084 | 259 to 601 MiB | 1,160 to 1,298 |
| 43.0 | 1,371 | 1,367 | 1,225 | 665 MiB final | 1,301 to 1,447 |

- `GL mtrack` first reaches 480,000 kB at 4.80 s (L1), 5.23 s (L2) and 4.92 s (L3). At that
  moment the last texture marker was 115 MiB (4.5 s) and `Graphics` was about 554 MiB.
- The 2 to 4 s plateau is flat at 248 to 251 MiB `GL mtrack` and 70.5 MiB `EGL mtrack`, with
  only the four frame render targets (28 MiB) requested. That is the current-build base:
  **319 MiB Graphics before any game asset**.
- The old sample's 480.1 MiB at 1 to 2 s was taken on a different (2026-08-23) build with
  different resolution scale and shadow settings; it is not a steady floor on this build. On
  this build the 480 MiB level is the base (319 MiB Graphics including 70.5 MiB EGL) plus the
  first shadow/PMREM/static textures (about 115 MiB requested) plus about 120 MiB of driver
  allocation above the request at that instant. It is a point on the loading curve, not a fixed
  arena.

### 3b. Paired 60 s launch

`baseline60` ran at 35.7 °C in the same phone session two minutes after `nativeui45` (34.7 °C)
to compare a loaded WebView run with a loaded native-UI run. It reached the full 665 MiB
texture total and held `Graphics` 1,459.6 MiB (`GL mtrack` 1,369.4, `EGL mtrack` 90.2) at 696
MiB requested. `nativeui45` held `Graphics` 1,184.8 MiB (GL 1,152.7, EGL 32.0) at the same
requested total. The paired WebView delta is **275 MiB `Graphics` (217 MiB GL + 58 MiB EGL)**,
while the native-UI run presented more frames (600 presents in 45 s against 442 in 60 s for
baseline60).

## 4. Component attribution

### 4a. Ablation arms

All arms below are physical Pixel 8 runs of the same APK with one or more `TN_ABLATE_*`
localStorage switches. `min` is all four switches at once.

| Arm | Requested MiB | GL MiB | EGL MiB | Graphics MiB | GL excess | Graphics delta vs baseline range |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Loading probe (no game content, WebView present) | 28 | 233.5 | 70.5 | 304.1 | 205.5 | base reference |
| Soldiers hidden | 324 | 784.2 | 90.2 | 874.4 | 460.2 | -427 to -593 |
| Town hidden | 632 | 1,170.6 | 76.0 | 1,246.6 | 538.6 | -55 to -220 |
| Sky + IBL hidden | 609 | 1,245.2 | 76.0 | 1,321.2 | 636.2 | no drop beyond spread |
| All hidden (`min`) | 173 | 580.3 | 76.0 | 656.3 | 407.3 | -645 to -810 |
| Native UI (45 s, WebView removed) | 696 | 1,152.7 | 32.0 | 1,184.8 | 456.7 | -115 to -282 (-275 paired) |
| Native UI (30 s runs, two) | 663 | 1,153 to 1,155 | 32.0 | 1,185 to 1,187 | 492 | same |
| Baseline range (L1 to L3) | 696 | 1,225 to 1,377 | 76 to 90 | 1,301 to 1,467 | 529 to 681 | reference |

Reading the arms:

- **The AK47 4K block is the largest single asset cost.** Hiding soldiers drops requested
  bytes by 372 MiB (the 340 MiB 4K maps, 17 MiB other textures and 15 MiB buffers) and drops
  `Graphics` by 427 to 593 MiB. The incremental driver cost on this block is therefore about
  1.2 to 1.6 times its requested bytes. It is not a fixed multiplier across the whole game;
  it is an asset-dependent overhead.
- **Town draw removal saves 64 MiB requested and 55 to 220 MiB Graphics.** Shared target and
  plate materials stay alive, so this understates the whole town's texture cost; the requested
  marker still holds 612 MiB textures when the town group is hidden.
- **Sky and IBL removal saves 87 MiB requested but no resolvable GL drop** against the
  1,225 to 1,377 MiB baseline spread (1,245 MiB observed). The 1,301 to 1,467 MiB spread is
  larger than the 87 MiB request; this arm is recorded as inconclusive, not as a zero effect.
- **Even with everything hidden, 173 MiB is still requested and 656 MiB Graphics is held.**
  Shadows (64 MiB), PMREM (12 MiB), shared target materials and frame targets survive the
  visibility switches. The loading probe is the only zero-game-content base (304 MiB
  Graphics); the min arm is not.
- **WebView overlay is a named GPU and CPU holder.** Flipping the game's UI renderer from
  `web` to `native` removes the WebView (`WebViews: 0`, threads 85 to 45) with the game source
  otherwise unchanged. Three native-UI runs hold GL at 1,153 to 1,155 MiB and EGL at 32.0 MiB
  (Graphics 1,185 to 1,187 MiB), against 1,225 to 1,377 MiB GL and 76 to 90 MiB EGL for the
  WebView baseline. Against all loaded baseline runs that is **+44 to +58 MiB EGL and +71 to
  +224 MiB GL for WebView**, or **+115 to +282 MiB Graphics**; the paired `nativeui45` against
  `baseline60` gives +58 EGL and +217 GL, or **+275 MiB Graphics**. On the CPU side, native UI
  reports 45 threads and 0 WebViews against 84 to 85 threads and 1 WebView; its steady Total PSS
  is 2,074 to 2,153 MiB against 2,602 to 2,711 MiB, and process RSS is 2,179 to 2,228 MiB against
  2,381 to 2,843 MiB. Native UI also reaches Present more often (600 presents in 45 s against
  193 to 442 in the WebView baseline runs), so the GL difference is not explained by fewer
  frames.
- **The residual over base plus request is 329 to 495 MiB.** Taking the loading probe's
  304.1 MiB Graphics base (which already includes 28 MiB of frame targets) and adding the
  game's extra request (668 MiB) gives 972.1 MiB. The measured steady `Graphics` is 1,301 to
  1,467 MiB, leaving 329 to 495 MiB of driver-held bytes beyond the base and the requested
  resources. This residual is the per-resource driver overhead measured by the ablations above
  (upload staging, alignment, mip storage, pipeline and bind-group allocations, the uncounted
  canvas-2D texture and similar). It is not a single fixed arena, and it is not visible to
  `TN_GPU_*` because those markers count only JS-created resources.

### 4b. Where the ~480 MiB floor goes

Combining sections 3 and 4a, the old "~480 MiB floor" is not one component:

| Component | Amount | Status |
| --- | ---: | --- |
| Base runtime, wgpu device, initial render targets and WebView before game content | 304 MiB Graphics (233.5 GL + 70.5 EGL) | Measured on the loading probe; includes 28 MiB requested |
| EGL surface BufferQueue at steady state (WebView build) | 76 to 90 MiB | Separate line in `dumpsys meminfo`; 32.0 MiB with native UI |
| WebView overlay above the native-UI build | 115 to 282 MiB Graphics (44 to 58 EGL + remainder GL) | Measured by the native-UI differential |
| Game requested textures and buffers | 696 MiB | Exact bucket table in section 2 |
| Driver overhead that scales with the game's resources | 329 to 495 MiB above base + request | Measured residual; ablations show about 1.2 to 1.6x incremental cost on the AK47 block |

At the old first-sample moment the 480 MiB `GL mtrack` value is explained by the 233.5 MiB GL
base plus about 87 MiB of newly requested early textures/buffers (the 115 MiB marker minus the
28 MiB already in the base) and about 160 MiB of driver overhead in flight. These rows overlap
and are not additive: the base row is a loading state that includes a WebView surface, while
the WebView row is a differential on top of the full game. At steady state the base plus the
game request increment plus the residual reaches 1.30 to 1.47 GiB `Graphics`. The 2.11x amplification in the original bug table came from dividing the
whole `GL mtrack` at the end of loading by the text-only request while treating the pre-content
base as if it scaled with the request. On this build the base is about 304 MiB `Graphics`
(233.5 MiB GL), and the incremental cost of content is about 1.5 to 1.7 times the additional
request, not a single 2.11x multiplier.

### 4c. What the instruments do not split

The remaining 329 to 495 MiB is inside the wgpu/Mali allocation path. `dumpsys meminfo`
attributes it to the process and `dumpsys gpu` confirms the same process total, but neither
exposes staging versus suballocation versus pipeline cache inside GL. Splitting it further
needs a wgpu allocator trace or an instrumented runtime build. That was not attempted here;
the owner closed the PRD on 2026-12-20 (see the PRD's `## Decisions`).

The 45 s cold launches also do not prove a long-run flat plateau: the last 10 s rose by 82 MiB
(L1), 38 MiB (L2) and 52 MiB (L3) as the final textures and first presented frames completed.
The three primary runs hit the full 665 MiB texture total at 36 to 45 s (baseline60 at about
63 s), so the steady row is the state at that end point, not a soak-tested plateau. A longer
soak was not run.

## 5. wgpu v24.0.3.1 differential rung: not run, recorded open

The regression version list contains `v24.0.3.1` and the default `v25.0.2.2`
(`packages/runtime-native/scripts/download-deps.mjs:65`). Two attempts were made to build the
Android differential artifact:

1. **Locked download refused the Android v24 payload.**
   `node packages/runtime-native/scripts/download-deps.mjs --android --only wgpu-android
   --wgpu-version v24.0.3.1` exited with:
   `TN_NATIVE_DEP_LOCK_MISSING: no lock payload covers .../v24.0.3.1/wgpu-android-aarch64-release.zip`.
   `packages/runtime-native/native-deps.lock.json` carries `wgpu-regression` v24.0.3.1 payloads
   only for Linux x86_64, macOS aarch64 and Windows x86_64 MSVC. No Android payload is under
   the lock, so the downloader refuses the unreviewed release zip.
2. **Source runtime packaging stopped at the V8 receipt gate.**
   `package-android.mjs --allow-source-build` (using a copy of the checkout's `third_party`)
   packaged the JS and physics but Gradle failed at `:app:verifyV8Dependency` with
   `Android V8 build receipt is missing: .../third_party/v8-android/build-receipt.json`.
   Provisioning Android V8 from source (recipe 6, V8 11.0.226.16, depot_tools and both NDK
   ABIs) has no cache in this checkout and is a separate dependency rebuild well beyond the
   one-hour scope; it was not started.

No wgpu v24 number is claimed. The differential rung is left unmeasured and is closed as not
pursued under the owner's 2026-12-20 decision.

## 6. Gate notes

This change is documentation and status only; no package or playtest source changed. Verification
for the docs lane is recorded on the PR and in the final evidence file. Every measured result
above is physical Pixel 8 (API 37.1, wireless adb); no emulator, desktop native host or iOS
number is claimed.
