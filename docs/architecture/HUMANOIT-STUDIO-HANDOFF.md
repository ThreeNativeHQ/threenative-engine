# Humanoit Studio Handoff Contract

This file is the typed contract between `@threenative/metahuman` and an external character editor. The private `live-studio` repository is one such editor. The engine keeps no editor code, no editor types and no editor knowledge. It ships headless functions, recipe codecs, MCP tools and a read-only calibrator view. An editor builds its interactive shell on top of them and duplicates no character math.

Source: [PRD-1020](../PRDs/metahuman-humanoit/PRD-1020-character-mcp-headless-recipes-calibrator-and-studio-handoff.md). Rule: [the charter](CHARTER.md) keeps a general editor out of this repository. Upstream: Humanoit `577032eaa` (MIT, see `THIRD_PARTY_NOTICES.md`).

## 1. Boundary

```mermaid
flowchart LR
  subgraph Editor["External editor (live-studio, private)"]
    Shell["3-pane shell and document tabs"]
    Nixie["NixieFX controls"]
    Draft["2D SVG pattern canvas"]
    Brush["3D brushes, gizmos, pins"]
    SW["Service Worker pack mediation"]
    SaaS["Hosting, billing, telemetry"]
  end
  subgraph Engine["threenative-engine (MIT)"]
    MH["@threenative/metahuman/* headless functions"]
    MCP["threenative-character-mcp (stdio tools)"]
    View["--view calibrator (read-only, loopback)"]
  end
  Shell --> MH
  Nixie --> MCP
  Draft --> MH
  Brush --> MH
  SW -- "Uint8Array only" --> MH
  Shell -. "read-only attach" .-> View
  SaaS -. "no dependency" .- Engine
```

Rules that hold on both sides:

1. Data crosses the boundary as plain values: numbers in metres, `#rrggbb` colors, typed arrays and JSON recipes. No editor object enters an engine call.
2. The engine makes no network request of its own. It reads only bytes or URLs that the caller passes.
3. Every engine call validates its input and throws on bad input. The editor shows the message. It does not retry with a guess.
4. Units, axes and byte order follow the epic invariants in [the epic README, section 7](../PRDs/metahuman-humanoit/README.md). Runtime space is right-handed, `+Y` up and in metres.

## 2. Engine surface by pane

| Editor pane | Engine entry (shipped) | Notes |
| --- | --- | --- |
| Body | `loadMomentumBody`, `IMomentumBody.evaluate`, `IBodySculptControls`, `createBodyMeasurements`, `bodyTapePoints` from `@threenative/metahuman/body` | Sliders map to named controls. Tapes return metres. |
| Head and face | `@threenative/metahuman/head`, `@threenative/metahuman/head/portrait`, `@threenative/metahuman/head/lips` | Precision points are millimetre charts (epic invariant 1). |
| Hair | `brushEdit`, `applyBrushEdit`, `sculptStroke`, `cutLine`, `pickLocks`, `paintRoots` from `@threenative/metahuman/hair` | Each gesture returns one `IHairEdit`. The recipe keeps undo order. |
| Clothing | `createPattern`, `validatePattern`, `meshPattern`, `createSkirt` and the tailored and couture exports from `@threenative/metahuman/clothing` | The 2D canvas edits an `IPattern`. |
| Conform | `conformScan`, `conformLinearScan`, `autoAlignPhotos`, `projectPhoto` from `@threenative/metahuman/conform` | Photos and scans stay local bytes. |
| Studio and export | `frameStudioCrop`, `studioCrops`, `studioGlb`, `studioObj`, `studioUdimZip`, `readHumanoitProject`, `writeHumanoitProject` from `@threenative/metahuman/studio` | `.humanoit` ZIP import caps the archive at 256 MB. |
| Agent tools | `threenative-character-mcp` (`character_*` tools) and `runCharacterServer` from `@threenative/metahuman/mcp` | Same control catalog as the NixieFX controls. |
| Calibration | `threenative-character-mcp --view calibrator`, `character_open_view` | Read-only. See section 8. |

## 3. Three-pane shell

The editor owns the shell, the tabs and the undo stack. The engine owns the document format.

```ts
// Editor-owned shapes. The engine exports none of these.
interface IStudioWorkspace {
  readonly navigation: IStudioPanel[]; // left pane: Body, Head, Hair, Clothing, Conform, Studio
  readonly viewport: IStudioViewport; // centre pane: a ThreeNative scene
  readonly inspector: IStudioPanel; // right pane: controls of the active panel
}
interface IStudioDocument {
  readonly name: string; // ends in .tnchar or .humanoit
  readonly undo: readonly Uint8Array[]; // at most 90 snapshots, oldest first
  readonly redo: readonly Uint8Array[];
}
```

- A `.tnchar` or `.humanoit` version 1 JSON recipe is the snapshot unit. The MCP `character_project_save` writes the same JSON format, so an agent and the editor share one file.
- The legacy Humanoit ZIP goes through `readHumanoitProject(bytes)` and `writeHumanoitProject(project)`.
- An undo step stores the whole recipe. It stores no diff against engine internals.

## 4. NixieFX controls

The stepper, color picker, navigation, panels and project bar render the MCP control catalog. They hold no ranges of their own.

```ts
// The shape that character_list_controls returns, one entry per control.
interface ICharacterControl {
  readonly id: string; // [a-zA-Z0-9_.-]{1,80}
  readonly label?: string;
  readonly group?: string; // the navigation and panel grouping
  readonly unit: string; // "weight" unless the recipe says otherwise
  readonly min: number;
  readonly max: number;
  readonly value: number;
}
// One commit from a stepper drag or a color pick.
interface ICharacterControlBatch {
  readonly changes: readonly { id: string; value: number; expected?: number }[]; // 1..128
}
```

- `stepper`: clamp to `[min, max]` in the widget, then send one batch on release with `expected` set to the last value read. A stale `expected` fails the whole batch. Re-read with `character_list_controls` and show the new value. No partial batch is ever applied.
- `color` and `picker`: send `#rrggbb` through `character_set_hair_color` or `character_set_garment_color`.
- `navigation` and `panels`: group by `group`. `character_open_panel` records the focus for agents.
- `project-bar`: `character_project_list`, `character_project_open`, `character_project_save`. A save of a file that changed on disk fails. The editor offers "save as".

## 5. 2D SVG pattern canvas

The canvas draws and edits an `IPattern` from `@threenative/metahuman/clothing`. It keeps no second pattern model.

```ts
import type { IPattern } from "@threenative/metahuman/clothing";

// Editor-owned callbacks. Each one returns the next pattern, never a mutation in place.
interface IPatternCanvasHooks {
  movePoint(pattern: IPattern, panel: number, point: number, x: number, y: number): IPattern;
  addSeam(pattern: IPattern, a: [panel: number, edge: number], b: [panel: number, edge: number]): IPattern;
  pin(pattern: IPattern, panel: number, point: number): IPattern;
}
```

- Coordinates are metres in the panel plane. The SVG `viewBox` is a view transform only.
- After each committed edit, call `validatePattern(pattern)` and then `meshPattern(pattern)` for the 3D preview. Show the validation error on the canvas and keep the last valid pattern.
- Pleats go through `setPleats`, `applyKnifePleats` and `addPleats`. The canvas draws fold lines from the returned pattern.

## 6. Brush gestures

A pointer gesture becomes one engine edit. The editor owns hit testing, cursors and gizmos.

```ts
import type { IHairEdit } from "@threenative/metahuman/hair";

interface IBrushGesture {
  // brushEdit's op values, then the stroke tools that have their own entry.
  readonly tool:
    | "Comb" | "Grab" | "Puff" | "Smooth" | "Cut" | "Grow" | "Pin" | "Tint"
    | "sculpt" | "scissors" | "pickLocks" | "paintRoots";
  readonly points: readonly { x: number; y: number }[]; // canvas pixels, one stroke
}
type BrushCommit = (gesture: IBrushGesture) => IHairEdit | undefined; // undefined: no guide hit
```

- Brush ops (`Comb` to `Tint`): `brushEdit(op, hits, t, delta)` with weights in `[0, 1]` and `|delta| <= 0.19 m`, then `applyBrushEdit(groom, edit)`.
- Sculpt: `sculptStroke(...)` returns the stroke function. Call it once per finished stroke.
- Scissors: `cutLine(...)`. Lock selection: `pickLocks(...)`. Root paint: `paintRoots(...)`.
- Body pose gizmos and garment pins send control batches (section 4) or pattern pins (section 5). They send no raw vertex edits.

## 7. Settings scopes

| Scope | Owner | Engine input |
| --- | --- | --- |
| Editor, Overlays, Camera, Playback | Editor | None. View state only. |
| Body ranges | Editor | Clamps inside the recipe's own `min` and `max`. It never widens them. |
| Studio one-piece | Editor | Chooses which `studioGlb` input to build. |
| Asset use, Packages | Editor | Decides which local packs the Service Worker serves (section 9). |
| Companion, MCP | Editor | Starts `threenative-character-mcp` over stdio. The engine needs no companion daemon. |
| API keys | Editor, local storage only | The engine never reads or sends keys. |

## 8. Calibrator attach

`threenative-character-mcp --view calibrator [root] [project]` prints one loopback URL. The MCP tool `character_open_view` returns the same URL for a live agent session. The page is read-only. It shows the height ruler, chest, waist and hip tapes, front and side outlines, outline gaps and conform landmarks.

Pairing is a mutual HMAC-SHA256 handshake. The pairing code rides only in the URL fragment, so it never crosses the wire.

```ts
// Labels are exact strings. Each HMAC key is the UTF-8 pairing code or session key.
// Each digest is base64url.
// POST /pair  { clientNonce }                 -> { pairId, serverNonce }
// POST /prove { pairId, proof }               -> { proof }   (401 burns the pairing)
// GET  /events?pair=<pairId>&ticket=<ticket>  -> text/event-stream of `frame` and `close`
type CalibratorLabels = {
  client: "threenative-calibrator/v1 client <pairId> <serverNonce> <clientNonce>";
  server: "threenative-calibrator/v1 server <pairId> <serverNonce> <clientNonce>";
  session: "threenative-calibrator/v1 session <pairId> <serverNonce> <clientNonce>";
  ticket: "threenative-calibrator/v1 events <pairId>"; // keyed by the session key
  frame: "threenative-calibrator/v1 frame <seq> <frame JSON>"; // keyed by the session key
};
```

An editor tab that attaches must:

1. Prove the code first. Verify the server proof before it trusts any frame.
2. Reject a frame whose `seq` does not increase or whose HMAC does not match.
3. Send its own `Origin`. The view refuses a foreign `Host` or `Origin`, refuses a second stream per pairing and locks pairing after 8 failed proofs.

## 9. Service Worker private pack mediation

Private packs, for example a user's own Epic MetaHuman DNA, stay on the user's machine.

```ts
// Editor-owned. The page asks; the Service Worker answers over a MessageChannel port.
interface IPackRequest {
  readonly pack: string; // a locally installed pack ID
  readonly file: string; // a path inside the pack
}
type PackResponse = { readonly ok: true; readonly bytes: ArrayBuffer } | { readonly ok: false; readonly error: string };
```

- The Service Worker reads the pack from local storage and posts the bytes back. No pack URL is public, and no pack file goes to Cloudflare R2 or npm.
- The page passes the bytes to the engine as a `Uint8Array`, for example to `readHumanoitProject`. The engine fetches no private pack itself.
- `pnpm budgets` runs `scripts/check-character-provenance.ts`. It blocks Epic hashes, unflagged research hair, Sakura Rabbit files and unreviewed binaries in git and in packed npm tarballs.

## 10. SaaS boundaries

- Hosting, accounts, billing, donations and usage telemetry live only in the editor's deployment. No engine package depends on them or calls them.
- The editor ships the MIT notices of `@threenative/metahuman` and of Humanoit with its bundle.
- The editor adds no engine fork. A missing headless function is a request for a new engine export with tests, not editor-side math.
