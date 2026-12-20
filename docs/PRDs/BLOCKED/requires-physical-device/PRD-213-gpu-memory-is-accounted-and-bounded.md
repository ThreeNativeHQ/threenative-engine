---
prd_contract: v1
---

# PRD-213 — GPU memory is bounded at the source and the driver gap is measured, not guessed

**Status:** BLOCKED ON PHYSICAL DEVICE (2026-12-20). The sky-split requested GPU total is proved
on the Android emulator: 699 MB before and 665 MB after, a -34 MB delta. Driver-held memory,
the wgpu v24.0.3.1 differential rung and the `public/` texture compression route remain open
under `## Blocked on`. Evidence: `docs/verification/prd-213-2026-08-23.md`.

**Priority:** P1 — Pixel 8 measures 849 MB driver-held against 393 MB requested, RSS to 2.3 GB; the driver floor is unnamed and the public/ texture route is open.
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
| 1 | Attribution record + decision | `docs/verification/prd-213-attribution.md` feeding whichever Phase-2 site applies | guessing | n/a | re-run attribution on regression wgpu version → numbers must move or match, recorded either way |
| 2 | public/-texture compression route (if attribution warrants) | build staging step beside `assertAndroidAssetsDecodable` (`package-android.mjs:513`) | uncompressed pass-through | pass-through removed for compressible formats | plant an oversized PNG → packaged size drops / gate fires |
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
- [x] Deliverable is a named holder, or a demonstrated categorisation artefact with arithmetic.
      Delivered as: the artefact hypothesis is **refuted** (`RssFile` minus `smaps` file `Rss`
      agrees with `GL mtrack` to 0.7 %, record §2), and the excess is proved to be a **~480 MiB
      floor rather than a 2.11x multiplier** — the driver grew by 0.885x of what the game
      requested across the whole asset load (record §3). 70.9 MiB of it is named exactly as the
      surface BufferQueue (record §4). The floor's own component is still unnamed and is the one
      open thread, queued as a `GL mtrack` reading at each rung of PRD-214's resolution sweep.

#### Phase 2: act on what attribution named

**Files (max 5):** determined by Phase 1 — runtime release policy OR docs-only honesty record,
plus the two certain items regardless:

- [x] Game-side sky split executed in the sandbox tree. `bayview-sky-ibl.jpg` (1024x512) now
      feeds `scene.environment` while `scene.background` keeps the full 3072x1536 equirect.
      **Before** table is measured on the physical Pixel 8; the clean before/after on the
      Android emulator measured 699 MB before and 665 MB after (-34 MB), with the PMREM bucket
      moving from `1536x2048 rgba16float` x2 = 48 MiB to `768x1024 rgba16float` x2 = 12 MiB.
      The mechanism is measured in the desktop-Chrome lane as well, and the browser reproduces
      the device's `1536x2048 rgba16float` x2 = 48 MiB bucket exactly.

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

- [~] The extra memory has a named owner, or a proven measurement-artefact explanation with the
      same rigour. **Partly**: the artefact explanation is refuted with arithmetic, the shape is
      proved (floor, not multiplier), 70.9 MiB is named exactly; the floor's component is not.
      Note the figure is **435 MiB**, not 456: the bug doc's table mixed `kB/1000` with MiB.
      The floor component is under `## Blocked on`.
- [x] Bayview's requested GPU total drops by the sky-split amount, shown in TN_GPU_ markers. proof: Android emulator run on `threenative_api35` (x86_64, API 35, 4096-byte pages, `-gpu swiftshader_indirect`, headless) installing `bayview-after.apk` and `bayview-before.apk` and reading steady `TN_GPU_TEXTURES` and `TN_GPU_BUFFERS` logcat markers on 2026-12-20.
      2026-12-20: after (split) requested 665 MB textures + 18 MB buffers = 683 MB; before
      (split toggled back) 699 MB + 18 MB = 717 MB; delta -34 MB. The `1536x2048 rgba16float`
      n=2 48 MB PMREM pair becomes `768x1024 rgba16float` n=2 12 MB (-36 MB); the new 1024x512
      source (~2.7 MB, below the top-12 bucket cut) gives the expected net -33 MiB, within
      marker flooring. The two APKs differ only by the sky split (`bayview-sky-ibl.jpg` added
      and `skyIbl` passed to `setupSky` and `createTownMaterials`); SHA-256 before
      `9f1d47bde367559ece389caf019eaf6ec6bb0786a0bed5bb8bbe05ccadff86f5`, after
      `b1a59072fdf41d1014dae57163cdd448907f3f08fae16a21892ffe057bdfbebf`. Requested bytes
      only; driver-held memory needs a physical device and stays under `## Blocked on`.
- [x] The realistic per-target memory guidance exists where a cold agent reads it.
- [x] Nothing here claims FPS credit — no frame-rate claim appears in the record.

## Blocked on

- Driver-held memory attribution: the ~480 MiB floor's component and the `GL mtrack` accounting
  need a physical Android device with `dumpsys meminfo` and `GL mtrack` sampling over cold
  launches. The Android emulator reports engine-requested `TN_GPU_` bytes only, not driver-held
  memory. Owner: João.
- wgpu v24.0.3.1 differential rung: needs an Android dependency rebuild and a physical device
  install (`WGPU_REGRESSION_VERSIONS`). The device was leased to PRD-214. Owner: João.
- `public/` loose-texture compression route: owner decision on routing loose `public/` textures
  through `packages/create-threenative` build staging, with the oversized-PNG negative control
  (Integration Ledger row 2). The attribution refuted the amplification premise; ~146 MiB of
  uncompressed `public/` textures cost ~146 MiB. Owner: João.

## Out of scope

- Texture-format migration of models already flowing through the asset pipeline (working).
- Any speculative wgpu fork/patch; the regression lane is used as measurement only.
- Bug 4's crash reproduction beyond noting that reduced memory pressure shrinks its trigger set.
