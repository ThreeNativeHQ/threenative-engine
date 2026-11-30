# Cargo Ship Kit

Use the assembled ship to stage a maritime environment. Use its catwalks, stairs, cargo, and interiors on a dock or in an industrial building. The ship faces +Z. Its root and hull origin sit on the design waterline at Y = 0. The weather deck is 7 m above that line, and the lower cargo deck is 2.7 m above it.

| Module | Placement and controls |
| --- | --- |
| Hull and assembled ship | `waterline-origin` aligns the ship with sea level. The hull exposes `foredeck-mount`, `bridge-mount`, `crane-mount` and `deck-origin`. |
| Foredeck, bridge, crane | Seat at the corresponding hull mounts. The bridge exposes `conning-position` and `funnel-outlet`. The crane exposes `crane-slew`, `crane-boom-pivot`, `crane-hook` and `load-hook`. Use `boomAngle` to bake the rigging and hook for the new pose. |
| Bridge interiors | Bake `cargo-ship-bridge` for the connected structure. The wide `weather-deck-entry` leads to the service workshop. Three stairs connect it to the operations room, crew quarters and pilothouse. Bake each room on its own with `cargo-ship-bridge-service`, `cargo-ship-bridge-operations`, `cargo-ship-bridge-crew` or `cargo-ship-bridge-pilothouse`. |
| Catwalk, deck bay, stairs | Align `snap-front` and `snap-back`, facing opposite directions. Deck bays also snap port and starboard. Stairs climb 2.75 m towards −Z and use `lower-landing` and `upper-landing`. |
| Cargo hold and corridor | Connect the floor-level snap nodes. Open hold doors expose a 3.1 m passage. `hold-side-opening` faces starboard. |
| Cargo and paint | Containers have named door hinges and a `stack-top` contact. Crates also expose `stack-top`. Choose the A or B deck marking with `mark`. |

In the engine checkout, run `pnpm asset-library` and open **Cargo Ship Kit**. Select an element and open **Docs** for its material slots and exact bake call. Open the assembled ship’s ocean preview for exterior views, the deck entry and each furnished bridge interior.

```ts
import { bakeCargoShip } from "@threenative/procedural-environment";

await bakeCargoShip({
  module: "cargo-ship-catwalk",
  length: 14,
  materials: { safety: { color: "#b48337", roughness: 0.44 } },
  out: "assets/cargo-ship",
});
```

GLB carries the geometry, PBR materials, and anchors. To add the animated sea to a ThreeNative scene, install the editable realistic ocean source from the game root.

```sh
node node_modules/create-threenative/template-assets/realistic-ocean/install.mjs
```

Use the Three.js WebGPU renderer (`engine: "threejs"`). The preview uses ThreeNative's `SpectralOcean` for waves, `WaterSurface3D` for the ship reflection, and the installed realistic ocean source for crest foam and hull wash. Add the ship at the origin and leave the sea at world Y = 0. The repository preview shows the wave state, crew-height cameras, and hull wash settings in `packages/procedural-environment/library/cargo-ship-preview.ts`.

Textures use [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02) by Rob Tuytel, [Rusty Painted Metal](https://polyhaven.com/a/rusty_painted_metal) by Amal Kumar, and [Rough Wood](https://polyhaven.com/a/rough_wood) by Rob Tuytel. Preview lighting uses [Kloofendal Overcast (Pure Sky)](https://polyhaven.com/a/kloofendal_overcast_puresky) by Greg Zaal. All four are CC0.
