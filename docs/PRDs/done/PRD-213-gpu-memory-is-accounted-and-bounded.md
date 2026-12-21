---
prd_contract: v1
---

# PRD-213 — GPU memory is bounded at the source and the driver gap is measured, not guessed

**Status:** CLOSED (2026-12-20) by owner decision, with the Pixel 8 (API 37.1, wireless adb)
proof recorded in the `## Attribution evidence` section below. Four
complete cold launches on the Pixel 8 measured 696 MiB requested against 1,301 to 1,467 MiB
`Graphics` (GL mtrack + EGL mtrack) and attributed the old ~480 MiB floor to its components.
The sky-split requested GPU total is proved on the Android emulator: 699 MB before and 665 MB
after, a -34 MB delta. The wgpu v24.0.3.1 differential rung and the `public/` texture
compression route are closed, not pursued under `## Decisions`.

**Priority:** P1 - at filing: Pixel 8 measured 849 MB driver-held against 393 MB requested; the
floor and the `public/` route were open. Closed 2026-12-20 (see `## Decisions`).
**Complexity:** +2 for multi-package changes (sandbox game + assets/build pipeline guidance),
+2 investigation system = **4 → MEDIUM mode**. Investigation-first: Phase 1 is measurement with
instrumentation that already exists.

Owns bug 8 from `docs/bugs/mobile-stability-2026-08-23.md`. Explicitly *not* the FPS lever — the
2026-08-23 profile showed the frame is CPU-bound in JS (bug 3), and texture compression was
recorded as the wrong lever for it. This PRD's stake is memory (which feeds bug 4's pressure
hypothesis) and honest accounting.

## Context

Measured on the Pixel 8 (`docs/verification/mobile-stability-2026-08-23.md` §7):

| Source | Amount |
| --- | --- |
| Textures (72) | 379 MB |
| Buffers (2,976) | 14 MB |
| Game total requested | **393 MB** |
| Driver held (`GL mtrack`) | **849 MB** — a 2.16× amplification |
| Process RSS | 1.5–1.6 GB (one exit observed at 2.3 GB) |

Two distinct problems:

**(a) The game asks for too much.** `src/render/sky.ts` assigns one 3072×1536 equirect JPEG to
both `scene.background` and `scene.environment` → the 54 MB cubemap conversion *plus* IBL scratch;
the measured IBL-off experiment (18.3 → 24.8 fps, 849 → 738 MB mtrack) corrected an earlier
inference — the surviving 54 MB cubemap is the background equirect→cubemap conversion, not PMREM.
Separately ~146 MB sits in uncompressed 1024²/2048²/512² textures under `public/`, which would be
~18 MB as ETC2/ASTC — the pipeline can produce those formats but loose `public/` textures never
enter it. Note the layering rule from the bug doc: sky.ts lives in the out-of-repo sandbox game,
so its fix is game-side work guided by this PRD, not engine edits.

**(b) The driver more than doubles what the game asked.** Which component holds the extra ~456 MB
is unknown: retained staging/upload heaps, wgpu-native internal copies or mip-generation scratch,
Mali per-allocation overhead, or a meminfo categorization artefact (`GL mtrack` absorbing graphics
allocations for a Vulkan app). No prior investigation exists beyond the bug-doc table; this is
greenfield with instrumentation ready — `TN_GPU_TEXTURES`/`TN_GPU_BUFFERS` bucket markers beside
the present tick landed yesterday (`bindings.cpp`, commit `d6e21511`, permanent). A differential
lever also already exists: `WGPU_REGRESSION_VERSIONS = ['v24.0.3.1', 'v25.0.2.2']`
(`download-deps.mjs:52-53`).

## Solution

- **Phase 1 attributes the 456 MB** by walking TN_GPU_* buckets while sampling
  `dumpsys meminfo` deltas: if mtrack grows in lockstep with engine-tracked bytes → per-texture
  driver overhead scaling with count/bytes; if it exceeds by a constant → retained scratch/staging.
  One rung on the wgpu regression version as differential evidence.
- **Phase 2 fixes what attribution names**, bounded to what the framework owns: if staging/scratch
  → runtime-side release policy after upload completes (mechanism only); if categorisation →
  document the true ceiling honestly instead of chasing mtrack.
- **Game-side guidance ships as generated-source change**: the sandbox Bayview fix (sky split:
  background keeps the equirect; environment gets a deliberately chosen, smaller IBL source) plus
  routing loose `public/` textures through compression for native builds — recorded here because
  every native game repeats it; the pipeline-routing half lands in `packages/create-threenative`
  build staging where bug 211's preflight already runs.

```mermaid
flowchart TD
    A["TN_GPU_TEXTURES/BUFFERS buckets"] --> B["sample vs dumpsys deltas"]
    B -->|"lockstep"| C["per-texture driver overhead<br/>→ count/bytes policy"]
    B -->|"constant excess"| D["retained scratch/staging<br/>→ release-after-upload"]
    B -->|"neither"| E["meminfo artefact<br/>→ document real ceiling"]
    F["game asks too much"] --> G["sky split (game source)<br/>+ public/ textures through pipeline"]
```

## Integration Ledger

| # | New thing | Live caller (`file:line`, non-test) | Replaces | Old path removed? | Negative control |
|---|-----------|-------------------------------------|----------|-------------------|------------------|
| 1 | Attribution record + decision | `## Attribution evidence` in this PRD, delivered 2026-12-20; it feeds the Decisions and no Phase 2 code site was opened | guessing | n/a | re-run attribution on regression wgpu version → numbers must move or match, recorded either way |
| 2 | public/-texture compression route (if attribution warrants) | closed, not pursued by owner 2026-12-20 (see Decisions); build staging step beside `assertAndroidAssetsDecodable` (`package-android.mjs:513`) was not changed | uncompressed pass-through | pass-through removed for compressible formats | plant an oversized PNG → packaged size drops / gate fires |
| 3 | Sky split (Bayview sandbox source) | `sandbox/fps-framework/src/render/sky.ts` setupSky callers | dual background+environment assignment | replaced in game tree | IBL-off numbers above are the baseline twin |

### Reachability

**How is this reached?** Every native run already emits the bucket markers each present tick; the
build stage runs inside every `--target android` packaging.

**User-facing?** Memory ceiling and battery on device; build output size.

**Full flow:** game requests resources → markers report exact bytes → attribution explains the
driver multiple → policy/guidance bounds both halves → next run's table shows the delta.

**What does this replace?** Inference-by-arithmetic from `dumpsys` alone (the pre-d6e21511 state).

## Execution Phases

#### Phase 1: attribute the 849 − 393 MB

**Files (max 4):** probe extension in sandbox `gpuMemoryProbe.ts` if finer buckets needed (EDIT),
attribution script/note (NEW), evidence record (NEW), this file (EDIT).

- [x] Steady-state walk of buckets vs meminfo samples on device — executed on the physical
      Pixel 8 at 29.9 °C, 53 % battery, discharging over Wi-Fi ADB. Table in the record §3.
      2026-12-20: four complete cold launches of Bayview at 27.3 to 35.7 °C plus three native-UI
      runs and four ablation arms, all under `flock /tmp/tn-pixel8.lock` with
      `pixel8-restore.sh` after each session; tables under `## Attribution evidence` below.
- [x] Deliverable is a named holder, or a demonstrated categorisation artefact with arithmetic.
      Delivered as: the artefact hypothesis is **refuted** (`RssFile` minus `smaps` file `Rss`
      agrees with `GL mtrack` to 0.7 %, record §2), and the excess is proved to be a **~480 MiB
      floor rather than a 2.11x multiplier** — the driver grew by 0.885x of what the game
      requested across the whole asset load (record §3). 70.9 MiB of it is named exactly as the
      surface BufferQueue (record §4). 2026-12-20 physical Pixel 8 attribution: components are
      named next to `TN_GPU_` totals under `## Attribution evidence` below: base runtime +
      WebView + initial targets 304 MiB Graphics before game content, EGL swapchain 76 to 90 MiB
      (32 MiB with native UI), WebView delta 115 to 282 MiB Graphics (275 MiB paired), 696 MiB
      requested resources (AK47 4K maps 340 MiB), and 329 to 495 MiB driver overhead above base
      plus request. The ~480 MiB reading is a point on the cold-launch loading staircase
      (crossed at 4.8 to 5.2 s), not a fixed arena.

#### Phase 2: act on what attribution named

**Files (max 5):** determined by Phase 1 — runtime release policy OR docs-only honesty record,
plus the two certain items regardless:

- [x] Game-side sky split executed in the sandbox tree. `bayview-sky-ibl.jpg` (1024x512) now
      feeds `scene.environment` while `scene.background` keeps the full 3072x1536 equirect.
      **Before** table is measured on the physical Pixel 8; the clean before/after on the
      Android emulator measured 699 MB before and 665 MB after (-34 MB), with the PMREM bucket
      moving from `1536x2048 rgba16float` x2 = 48 MiB to `768x1024 rgba16float` x2 = 12 MiB.
      The mechanism is measured in the desktop-Chrome lane as well, and the browser reproduces
      the device's `1536x2048 rgba16float` x2 = 48 MiB bucket exactly. 2026-12-20: the after
      state (665 MiB textures, 78 textures, plus 31 MiB buffers) also reproduces on the physical
      Pixel 8 in four complete cold launches (see `## Attribution evidence` below).

#### Phase 3: the ceiling is documented where users read it

**Files (max 3):** doctor/health-report note or template AGENTS section naming realistic texture
budgets per target (EDIT), verification record (NEW).

- [x] Landed in `packages/create-threenative/agent-docs/performance-default.md`, the shared
      fragment all seven template `AGENTS.md` files already include, so one edit reaches every
      scaffolded game. It carries the measured Pixel 8 table, the "budget a ~500 MiB floor plus
      what you ask for, not a multiplier" framing that the attribution corrected, and the PMREM
      step table including the trap that 3072 and 2048 cost exactly the same.

## Verification Strategy

Record `docs/verification/prd-213-<date>.md`: attribution table, differential-version numbers,
sky-split before/after. Gates: `pnpm typecheck && pnpm lint && pnpm test`; any package-code
change carries its own red-green per house rules. Device runs named as physical Pixel 8; emulator
runs named as the Android emulator, never as a device.

## Acceptance Criteria

- [x] The extra memory has a named owner, or a proven measurement-artefact explanation with the same rigour. proof: this PRD, `## Attribution evidence` (Pixel 8 (API 37.1, wireless adb), 2026-12-20): four complete cold launches of
      Bayview measured 696 MiB requested (665 MiB textures / 78 plus 31 MiB buffers) against
      1,301 to 1,467 MiB `Graphics` (`GL mtrack` 1,225 to 1,377 plus `EGL mtrack` 76 to 90),
      with `dumpsys gpu` process total matching `Graphics` within 0.01 MiB. Components: base
      runtime + WebView + initial targets 304 MiB Graphics before game content (233.5 GL + 70.5
      EGL, 28 MiB requested); EGL surface queue 76 to 90 MiB (32 MiB native UI); WebView overlay
      +115 to +282 MiB Graphics (275 MiB paired); requested resources named by bucket (AK47 4K
      maps 340, sky/IBL 89, shadows 64, frame targets 26, town/viewmodel about 120 to 130,
      buffers 31); driver overhead above base plus request 329 to 495 MiB. The artefact
      hypothesis is refuted by `RssFile` minus `smaps` agreement (0.7 %), and the old ~480 MiB
      reading is a point on the cold-launch loading staircase (crossed at 4.8 to 5.2 s), not a
      fixed arena. Note the old figure is **435 MiB**, not 456: the bug doc's table mixed
      `kB/1000` with MiB. The remaining wgpu/Mali allocator split is not observable with these
      instruments and is closed under `## Decisions`.
- [x] Bayview's requested GPU total drops by the sky-split amount, shown in TN_GPU_ markers. proof: Android emulator run on `threenative_api35` (x86_64, API 35, 4096-byte pages, `-gpu swiftshader_indirect`, headless) installing `bayview-after.apk` and `bayview-before.apk` and reading steady `TN_GPU_TEXTURES` and `TN_GPU_BUFFERS` logcat markers on 2026-12-20.
      2026-12-20: after (split) requested 665 MB textures + 18 MB buffers = 683 MB; before
      (split toggled back) 699 MB + 18 MB = 717 MB; delta -34 MB. The `1536x2048 rgba16float`
      n=2 48 MB PMREM pair becomes `768x1024 rgba16float` n=2 12 MB (-36 MB); the new 1024x512
      source (~2.7 MB, below the top-12 bucket cut) gives the expected net -33 MiB, within
      marker flooring. The two APKs differ only by the sky split (`bayview-sky-ibl.jpg` added
      and `skyIbl` passed to `setupSky` and `createTownMaterials`); SHA-256 before
      `9f1d47bde367559ece389caf019eaf6ec6bb0786a0bed5bb8bbe05ccadff86f5`, after
      `b1a59072fdf41d1014dae57163cdd448907f3f08fae16a21892ffe057bdfbebf`. Requested bytes
      only; the physical-device driver-held proof and attribution are in the
      `## Attribution evidence` section of this PRD (2026-12-20).
- [x] The realistic per-target memory guidance exists where a cold agent reads it.
- [x] Nothing here claims FPS credit — no frame-rate claim appears in the record.

## Attribution evidence (Pixel 8 (API 37.1, wireless adb), 2026-12-20)

**Build.** Bayview staging copy of the out-of-repo sandbox `fps-framework` at commit `04f930d`
(`@threenative/core`/`physics`/`ui` 0.3.3, `create-threenative` 0.2.6, sky split present). The
three model GLBs (`enemy-terrorist`, `player-viewmodel`, `weapon-ak47`) were copied from
`public/models/` to `public/assets/` so the game's raw asset URLs resolve; no game or engine
source was changed for the baseline build. The APK was built with
`THREENATIVE_SKIP_ASSET_PREFLIGHT=1 threenative build --target android` and logged
`TN_FPS_ASSETS_LOADED:enemy(9 clips),viewmodel,sky,town textures,audio(30)` on every measured
launch. Skipping asset preflight is a packaging caveat; all assets the game asked for loaded and
the Play scene rendered.

**Method.** Session sequence: install the APK once, then per cold launch force-stop
`com.threenative.bayview`, wait for the process to disappear, optionally seed
`files/mystral/storage/default.json` for an ablation arm, clear logcat and launch
`MystralActivity`. `dumpsys meminfo com.threenative.bayview` was sampled continuously for 30 to
60 s with host timestamps around each call (about 2 Hz). logcat captured `TN_GPU_TEXTURES`,
`TN_GPU_BUFFERS`, `TN_PRESENTS_TICK`, `TN_FPS_BOOT_MS` and `TN_FPS_ASSETS_LOADED` with epoch
timestamps. At the end of each run `/proc/<pid>/status`, `smaps_rollup`, `maps`, `dumpsys gpu`
and `dumpsys meminfo` steady state were saved. Every device command ran under
`flock /tmp/tn-pixel8.lock`; `pixel8-restore.sh` ran before the lock was released after every
device session. Battery temperature read before each launch: 27.3 to 35.7 °C, all below 40.0 °C.
Ablation arms used the game's existing `TN_ABLATE_*` localStorage switches and were read back
from app storage before launch. They hide draws; they do not delete materials or textures that
were already created.

### Requested bytes at steady state

Verbatim steady marker from baseline launch L1 (identical textures and counts in L2 and L3):

```
TN_GPU_TEXTURES:{"totalMB":665,"count":78,"buckets":[{"k":"4096x4096 rgba8unorm-srgb mips13","n":2,"mb":170},{"k":"4096x4096 rgba8unorm mips13","n":2,"mb":170},{"k":"1536x1536x6 rgba8unorm-srgb","n":1,"mb":54},{"k":"1024x1024 rgba8unorm mips11","n":8,"mb":42},{"k":"1024x1024 rgba8unorm-srgb mips11","n":7,"mb":37},{"k":"2048x2048 rgba8unorm","n":2,"mb":32},{"k":"2048x2048 depth24plus","n":2,"mb":32},{"k":"3072x1536 rgba8unorm-srgb mips12","n":1,"mb":23},{"k":"512x512 rgba8unorm mips10","n":12,"mb":15},{"k":"1056x475 rgba16float msaa4","n":1,"mb":15},{"k":"768x1024 rgba16float","n":2,"mb":12},{"k":"1024x512 rgba8unorm mips11","n":4,"mb":10}],"bucketsTotal":22}
TN_GPU_BUFFERS:{"totalMB":31,"count":2196,"buckets":[{"k":"vertex|copysrc|copydst","n":292,"mb":29},{"k":"index|copysrc|copydst","n":79,"mb":1},{"k":"uniform|copydst","n":1822,"mb":0},{"k":"copydst|mapread","n":1,"mb":0},{"k":"copysrc","n":1,"mb":0},{"k":"uniform","n":1,"mb":0}]}
```

`totalMB` is MiB (`bytes / 1048576`). The 665 MiB textures plus 31 MiB buffers total
**696 MiB requested**. The marker counts JS `device.createTexture` / `createBuffer` sites only,
so the swapchain (`EGL mtrack`), the canvas-2D texture and driver-internal allocations are
outside it. The requested textures decompose as follows (the marker prints only the top twelve
buckets; smaller buckets hold the remainder):

| Component | MiB | Evidence |
| --- | ---: | --- |
| AK47 4096x4096 maps | **340** | `4096x4096 rgba8unorm-srgb` n=2 170 plus `4096x4096 rgba8unorm` n=2 170. The four 4096² images are `T_Exterior_D`, `T_Exterior_metallic-roughness`, `T_Interior_D`, `T_Interior_metallic-roughness` in `weapon-ak47.f5152792.glb`; they disappear from the marker when soldiers are hidden. |
| Sky and IBL | **89** | 54 (`1536x1536x6 rgba8unorm-srgb` cubemap conversion) + 23 (`3072x1536` equirect background) + 12 (`768x1024 rgba16float` PMREM pair for the 1024x512 IBL source). The sky split is already applied in this build, so the PMREM pair is 12 MiB, not 48 MiB. |
| Town and viewmodel loose textures | **about 120 to 130** | 1024² unorm 42, 1024² sRGB 37, 512² unorm 15, 512² sRGB 9, 1024x512 unorm 10, 1254² sRGB 7, plus smaller buckets. These are the loose JPEG/PNG maps from `public/assets/`; `player-viewmodel.glb` alone carries sixteen 512² PNGs. |
| Shadow maps | **64** | `2048x2048 rgba8unorm` n=2 32 plus `2048x2048 depth24plus` n=2 32. |
| Frame render targets (1066x475 effective, 0.44 scale) | **26** | `1056x475 rgba16float msaa4` 15 + `1056x475 depth24plus msaa4` 7 + resolve 3 + depth 1 (last two below the top-12 print). |
| Other textures | **about 15 to 25** | Enemy WebP maps, small helper maps and remaining buckets. |
| Buffers | **31** | 292 vertex buffers 29 MiB, 79 index buffers 1 MiB, plus ~1,800 small uniform buffers. |

The four largest named rows (AK47, sky/IBL, shadows, frame targets) plus buffers account for
550 MiB of the 696 MiB request.

### Cold launches: driver-held totals next to the request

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
attributed to this process, not to a reporting artefact. `GL excess` is `GL mtrack - requested`;
`Graphics excess` is `Graphics - requested` and includes the EGL swapchain.

### Cold-launch progression and the old ~480 MiB observation

The old 2026-08-23 record took its first `GL mtrack` sample at 1 to 2 s and called the 480.1 MiB
value a floor. On the current 0.3.3 build, the same process state is lower at 2 s and the 480
MiB level is crossed during the asset-upload staircase:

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
| 21.5 | 1,222 | 1,224 | 1,084 | 259 to 601 MiB | 1,160 to 1,299 |
| 43.0 | 1,371 | 1,367 | 1,225 | 665 MiB final | 1,301 to 1,447 |

- `GL mtrack` first reaches 480,000 kB at 4.80 s (L1), 5.23 s (L2) and 4.92 s (L3); `baseline60`
  crossed at 6.36 s in the slower high-temperature window. At the L1 to L3 crossings the last
  texture marker was 115 MiB (4.5 s) and `Graphics` was about 554 MiB.
- The 2 to 4 s plateau is flat at 248 to 251 MiB `GL mtrack` and 70.5 MiB `EGL mtrack`, with
  only the four frame render targets (28 MiB) requested. That is the current-build base:
  **319 MiB Graphics before any game asset**.
- The old sample's 480.1 MiB at 1 to 2 s was taken on a different (2026-08-23) build with
  different resolution scale and shadow settings; it is not a steady floor on this build. On
  this build the 480 MiB level is the base (319 MiB Graphics including 70.5 MiB EGL) plus the
  first shadow/PMREM/static textures (about 115 MiB requested) plus about 120 MiB of driver
  allocation above the request at that instant. It is a point on the loading curve, not a fixed
  arena.
- At the L1 to L3 crossings, the 233.5 MiB GL base plus about 87 MiB of newly requested early
  textures/buffers (the 115 MiB marker minus the 28 MiB already in the base) plus about 160 MiB
  of driver overhead in flight explains the 480 MiB reading.
- The 45 s cold launches do not prove a long-run flat plateau: the last 10 s rose by 82 MiB
  (L1), 38 MiB (L2) and 52 MiB (L3) as the final textures and first presented frames completed.
  The three primary runs hit the full 665 MiB texture total at 36 to 45 s (baseline60 at about
  63 s), so the steady row is the state at that end point, not a soak-tested plateau. A longer
  soak was not run.

### Components from ablation arms and native UI

| Arm | Requested MiB | GL MiB | EGL MiB | Graphics MiB | GL excess | Graphics delta vs baseline range |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Loading probe (no game content, WebView present) | 28 | 233.5 | 70.5 | 304.1 | 205.5 | base reference |
| Soldiers hidden | 324 | 784.2 | 90.2 | 874.4 | 460.2 | -427 to -593 |
| Town hidden | 632 | 1,170.6 | 76.0 | 1,246.6 | 538.6 | -55 to -220 |
| Sky + IBL hidden | 609 | 1,245.2 | 76.0 | 1,321.2 | 636.2 | no drop beyond spread |
| All hidden (`min`) | 173 | 580.3 | 76.0 | 656.3 | 407.3 | -645 to -810 |
| Native UI (45 s, WebView removed) | 696 | 1,152.7 | 32.0 | 1,184.8 | 456.7 | -115 to -282 (-275 paired) |
| Native UI (30 s runs, two) | 663 | 1,153 to 1,155 | 32.0 | 1,185 to 1,187 | 492 | same |
| Baseline range (L1 to L3 plus baseline60) | 696 | 1,225 to 1,377 | 76 to 90 | 1,301 to 1,467 | 529 to 681 | reference |

- **AK47 4K block.** Hiding soldiers drops requested bytes by 372 MiB (the 340 MiB 4K maps,
  17 MiB other textures and 15 MiB buffers) and drops `Graphics` by 427 to 593 MiB. The
  incremental driver cost on this block is about 1.2 to 1.6 times its requested bytes; it is
  asset-dependent overhead, not a fixed multiplier across the game.
- **Town.** Hiding the town group saves 64 MiB requested and 55 to 220 MiB Graphics. Shared
  target and plate materials stay alive, so this understates the whole town texture cost; the
  requested marker still holds 612 MiB textures when the town group is hidden.
- **Sky and IBL.** Hiding them saves 87 MiB requested but shows no resolvable GL drop against
  the 1,225 to 1,377 MiB baseline spread (1,245 MiB observed). Inconclusive.
- **All hidden.** Even with everything hidden, 173 MiB is still requested and 656 MiB Graphics
  is held. Shadows (64 MiB), PMREM (12 MiB), shared target materials and frame targets survive
  the visibility switches; the loading probe is the only zero-game-content base.
- **WebView overlay.** Flipping the game's UI renderer from `web` to `native` removes the
  WebView (`WebViews: 0`, threads 85 to 45) with the game source otherwise unchanged. Three
  native-UI runs hold GL at 1,153 to 1,155 MiB and EGL at 32.0 MiB (Graphics 1,185 to 1,187
  MiB), against 1,225 to 1,377 MiB GL and 76 to 90 MiB EGL for the WebView baseline. Against all
  loaded baseline runs that is +44 to +58 MiB EGL and +71 to +224 MiB GL for WebView, or +115 to
  +282 MiB Graphics; the paired `nativeui45` against `baseline60` gives +58 EGL and +217 GL, or
  +275 MiB Graphics. Native UI reports 45 threads and 0 WebViews against 84 to 85 threads and 1
  WebView; its steady Total PSS is 2,074 to 2,153 MiB against 2,602 to 2,711 MiB, and process
  RSS is 2,179 to 2,228 MiB against 2,381 to 2,843 MiB. Native UI also reaches Present more often
  (600 presents in 45 s against 193 to 442 in the WebView baseline runs), so the GL difference is
  not explained by fewer frames.
- **Residual over base plus request.** Loading probe 304.1 MiB Graphics (which already includes
  28 MiB of frame targets) plus the game's extra request (668 MiB) is 972.1 MiB. Steady
  `Graphics` is 1,301 to 1,467 MiB, leaving **329 to 495 MiB** of driver-held bytes beyond the
  base and the requested resources. This residual is the per-resource driver overhead measured
  by the ablations (upload staging, alignment, mip storage, pipeline and bind-group allocations,
  the uncounted canvas-2D texture and similar). It is not visible to `TN_GPU_*` because those
  markers count only JS-created resources. Splitting it inside wgpu/Mali needs an allocator
  trace or an instrumented runtime build; that was not attempted and is closed under
  `## Decisions`.

### What the instruments do not split

`dumpsys meminfo` attributes the residual to this process and `dumpsys gpu` confirms the same
process total, but neither exposes staging versus suballocation versus pipeline cache inside
GL. The 45 s cold launches also do not establish long-run boundedness beyond the end point; no
soak was run. These limits are recorded and closed by the owner decision below.

### wgpu v24.0.3.1 differential rung: not run

The regression list contains `v24.0.3.1` and the default `v25.0.2.2`
(`packages/runtime-native/scripts/download-deps.mjs:65`). Two attempts were made to build the
Android differential artifact:

1. **Locked download refused the Android v24 payload.**
   `node packages/runtime-native/scripts/download-deps.mjs --android --only wgpu-android
   --wgpu-version v24.0.3.1` exited with `TN_NATIVE_DEP_LOCK_MISSING: no lock payload covers
   .../v24.0.3.1/wgpu-android-aarch64-release.zip`. `native-deps.lock.json` carries
   `wgpu-regression` v24.0.3.1 payloads only for Linux x86_64, macOS aarch64 and Windows x86_64
   MSVC. No Android payload is under the lock, so the downloader refuses the unreviewed release
   zip.
2. **Source runtime packaging stopped at the V8 receipt gate.** `package-android.mjs
   --allow-source-build` (using a copy of the checkout's `third_party`) packaged the JS and
   physics but Gradle failed at `:app:verifyV8Dependency` with `Android V8 build receipt is
   missing: .../third_party/v8-android/build-receipt.json`. Provisioning Android V8 from source
   (recipe 6, V8 11.0.226.16, depot_tools and both NDK ABIs) has no cache in this checkout and
   is a separate dependency rebuild well beyond the one-hour scope; it was not started.

No wgpu v24 number is claimed. The differential rung is left unmeasured and closed as not
pursued under the owner's 2026-12-20 decision.

## Decisions

- owner 2026-12-20: closed, not pursued. `public/` loose-texture compression route: the
  attribution refuted the amplification premise and the loose textures cost about their own
  requested size; no build-staging change is made.
- owner 2026-12-20: closed, not pursued. wgpu v24.0.3.1 differential rung: the lock has no
  Android v24 payload (`TN_NATIVE_DEP_LOCK_MISSING`) and the source build stops at the missing
  Android V8 build receipt, which needs a separate V8 dependency rebuild beyond the one-hour
  scope.
- owner 2026-12-20: closed, not pursued. Splitting the residual 329 to 495 MiB of driver-held
  bytes inside the wgpu/Mali allocator (staging, suballocation, pipeline cache): it needs a new
  allocator instrument; the measured components are recorded in `## Attribution evidence` above.
- owner 2026-12-20: closed, not pursued. The PRD closes with the physical Pixel 8 attribution
  recorded; no further driver-memory work is queued here.
- The Pixel 8 attribution stays in this PRD rather than a new `docs/verification/` file because
  `docs/verification` sits 2.9 KiB under the hard 72 MiB evidence budget; no old evidence was
  deleted.

## Out of scope

- Owner 2026-12-20: the `public/` loose-texture compression route, the wgpu v24.0.3.1
  differential rung and the allocator-level split of the residual driver-held bytes are closed,
  not pursued (see `## Decisions`).
- Texture-format migration of models already flowing through the asset pipeline (working).
- Any speculative wgpu fork/patch; the regression lane is used as measurement only.
- Bug 4's crash reproduction beyond noting that reduced memory pressure shrinks its trigger set.
