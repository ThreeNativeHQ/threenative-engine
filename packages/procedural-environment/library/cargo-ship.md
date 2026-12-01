# Cargo Ship Kit

Use the assembled ship to stage a maritime environment. Use its catwalks, stairs, cargo, and interiors on a dock or in an industrial building. The ship faces +Z. Its root and hull origin sit on the design waterline at Y = 0. At stock scale, the ship is about 205 m long and 35 m across. The weather deck sits 7 m above the waterline, the raised forecastle sits at 8 m, and the lower cargo deck sits at 2.7 m.

| Module | Placement and controls |
| --- | --- |
| Hull and assembled ship | `waterline-origin` aligns the ship with sea level. The hull exposes `foredeck-mount`, `bridge-mount`, `crane-mount` and `deck-origin`. |
| Foredeck, bridge, crane | Seat at the corresponding hull mounts. The bridge exposes `conning-position` and `funnel-outlet`. The pedestal crane has a slewing house with a side cab, an A-frame and a plated box boom. It exposes `crane-slew`, `crane-boom-pivot`, `crane-hook` and `load-hook`. Use `boomAngle` to bake the rigging and hook for the new pose. |
| Bridge interiors | Bake `cargo-ship-bridge` for the connected structure. The wide `weather-deck-entry` leads to the service workshop. Three stairs connect it to the operations room, crew quarters and pilothouse. Bake each room on its own with `cargo-ship-bridge-service`, `cargo-ship-bridge-operations`, `cargo-ship-bridge-crew` or `cargo-ship-bridge-pilothouse`. |
| Catwalk, deck bay, stairs | Align `snap-front` and `snap-back`, facing opposite directions. Deck bays also snap port and starboard. Stairs climb 2.75 m towards −Z and use `lower-landing` and `upper-landing`. |
| Cargo hold and corridor | Connect the floor-level snap nodes. Open hold doors expose a 3.1 m passage. `hold-side-opening` faces starboard. |
| Cargo and paint | Containers have named door hinges and a `stack-top` contact. Crates also expose `stack-top`. Choose the A or B deck marking with `mark`. |

In the engine checkout, run `pnpm asset-library` and open **Cargo Ship Kit**. Select an element and open **Docs** for its material slots and exact bake call. Select **Walk on deck** on the assembled ship. Use WASD to move, click to look with the mouse, or turn with the arrow keys. Escape returns to the camera views. **Cargo layout** shows the working deck from the side.

Use **Hatch opening** to pose the bridge’s weather hatches. The default 112° keeps the passage clear, and 0° seats each leaf in its gasket. The exported `weather-hatch-hinge-*` nodes retain their pivots. The **Wet steel** finish adds a rain sheen to the deck and hull. It is off by default, so the painted steel stays matte.

The hull carries a bulbous bow below the waterline. Its painted name, port of registry and draft marks use the `stencil` slot. The funnel band uses `cream` and `safety`. Rust runs on the hull sides use the semi-transparent `grime` slot. Its texture alpha carries the streaks. Override its `color` to tint them, or its `map` to replace the streak pattern. A single working crane holds a container on a four-point sling. A mixed block of short and long containers sits to starboard. Transverse stacks, partly unloaded crates and drum consignments frame the A and B aprons. Paths turn around the loads and connect to the forecastle, bridge stairs and side catwalks.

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

For the optional ocean in a game, use the Three.js WebGPU renderer (`engine: "threejs"`). Place the ship at the origin and set the sea to world Y = 0.

Textures use [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02) by Rob Tuytel, [Rusty Painted Metal](https://polyhaven.com/a/rusty_painted_metal) by Amal Kumar, and [Rough Wood](https://polyhaven.com/a/rough_wood) by Rob Tuytel. Preview lighting uses [Kloofendal Overcast (Pure Sky)](https://polyhaven.com/a/kloofendal_overcast_puresky) by Greg Zaal. All four are CC0.

The exterior finishes use three CC0 scans by Rob Tuytel.

- Deck plates use [Metal Plate 02](https://polyhaven.com/a/metal_plate_02).
- Painted bulkheads and hatch leaves use [Blue Metal Plate](https://polyhaven.com/a/blue_metal_plate).
- Stair treads and hatch thresholds use [Metal Plate](https://polyhaven.com/a/metal_plate).

The hull rust runs come from the CC0 decal [Leaking 012 A](https://ambientcg.com/a/Leaking012A) on ambientCG.

The interior uses CC0 scans for its rubber deck, berth fabric and upholstered seating. [Rubber Tiles](https://polyhaven.com/a/rubber_tiles) · [Fabric Pattern 05](https://polyhaven.com/a/fabric_pattern_05) · [Fabric Leather 02](https://polyhaven.com/a/fabric_leather_02)
