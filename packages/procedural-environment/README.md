# @threenative/procedural-environment

Optional bake-first procedural nature: trees, cover, the forest floor and rocks, found by
biome. An agent asks for `oak`, `reeds`, `log` or a coastal `cliff` and gets a GLB it owns. The
generators are [Arbor](LICENSES/Arbor-MIT.txt), [forest-kit](LICENSES/forest-kit-MIT.txt),
[Outcrop](LICENSES/Outcrop-MIT.txt) and the [Apex City Kit](LICENSES/Apex-MIT.txt), all written by João Paulo Furtado and vendored under the
MIT licence. The tree conditions and the fungi are adapted from
[ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree) under the
[MIT licence](LICENSES/ProcThreeTree-MIT.txt), Copyright (c) 2026 SamG-Coder and contributors. Each
of those GLBs carries the full licence text, the source address and the revision in `asset.extras`.
SeedThree plants are adapted from [SeedThree](https://github.com/SkyeShark/SeedThree) under its
[MIT licence](LICENSES/SeedThree-MIT.txt), Copyright (c) 2026 SkyeShark; SeedThree's textures and
fruit models are prepared outside the npm package. SeedThree GLBs carry a short `license` summary
in `asset.extras`; the full donor licence, pinned source address/revision, asset hashes, withheld
assets and pending shared-library publication are in
[LICENSES/seedthree.md](LICENSES/seedthree.md) and
[LICENSES/seedthree-assets.json](LICENSES/seedthree-assets.json). See
[SeedThree plants](#seedthree-plants) for package usage. Grounds
and floors run [GroundsJS](https://github.com/maxliebscher/GroundsJS) by Max Liebscher under the
[Apache License 2.0](LICENSES/GroundsJS-Apache-2.0.txt). See [the record](LICENSES/groundsjs.md). `Arbor.three`, forest-kit's `build()`,
its three shapes and the browser PNG encoder are cut: the game owns the look and the sway, so no
game ships the generator.

```sh
npm i -D @threenative/procedural-environment
```

## Find what to bake

The bake catalog lists each element (`tree`, `cover`, `debris`, `rock`, `ground`, `city`) with its biomes and the exact
bake call. A biome takes its id or a request word: `jungle` is `tropical`, `swamp` is `wetland`,
`canyon` is `desert`.

```ts
import { environmentBiomes, environmentElements } from "@threenative/procedural-environment";

environmentBiomes().map((biome) => biome.id);
// forest, hills, coastal, alpine, desert, tundra, volcanic, savanna, tropical, mediterranean, wetland, garden
environmentElements({ biome: "desert", kind: "rock" }).map((element) => element.bake);
// ['bakeRock({ form: "boulder", biome: "desert", seed: 1, out: "assets/environment" })', ...]
environmentElements({ search: "palm" }); // coconut, fanpalm, with their biomes
```

An unknown biome or kind throws and names the nearest ids. Biome ids match the Strata terrain
kits (forest, coastal, alpine, desert, tundra) where they overlap.

## Browse everything: `pnpm asset-library`

From the repository root, `pnpm asset-library` builds this package and opens a Storybook-style
viewer. Search the sidebar by name or filter by biome and style tags. Selecting several tags
shows assets with any of those tags. Nature and city modules are tagged Realistic, the Biome
Kit, the Dungeon kit, and the Village kit, one collection, are tagged Stylized. The Toybox kit is
tagged Stylized realism. Open a story to orbit the asset.
GLB stories run the package's bake with the selected controls. The Docs tab shows the exact
bake call and mesh attributes, and the Stats tab shows dimensions and triangle counts.
Story links retain the controls, such as `#/rock/cliff?biome=coastal&module=1`. Changes
under `src/`, `vendor/`, or `scans/` rebuild the package and reload the viewer.

The sidebar's **SeedThree Plants** kind lists 40 trees, shrubs, palms, cacti and desert plants once
the SeedThree asset bundle is installed locally (see [SeedThree plants](#seedthree-plants)); each
story exposes coded Shape/Plant/Materials/LOD controls, and its **Docs** tab shows the exact
`bakeSeedThree` call, material slots and mesh attributes. Apple and cherry are named
`(fruit withheld)` there because their donor fruit meshes have no recorded license.

### Desert Courtyard

Open **Desert Courtyard → Scenes → Sandstone Market** for the complete market map. The same
collection contains 31 standalone GLBs for architecture, ground, and market props. The fortified map has a blue-domed hall, two canals, an orchard, a fountain square, and two raised courts.
Open **Realistic → Desert Courtyard Editor** to size parts, dye canvas, stock baskets, choose a court marking, or change the finish. The **Docs** tab shows the bake call and material slots.
Stone, wood, and cloth use embedded, compressed [Poly Haven scans](scans/credits.json).

Default wall, arch, and window bays share a 4 m span and a 3.8 m top. Coordinates are in metres,
with +Y up and +Z facing forward. Match dimensions where pieces meet and use the same seed across
a wall run or floor.

| Pieces | Placement |
| --- | --- |
| Wall, arch, window, parapet | Seat adjacent modules at `snap-left` and `snap-right`. Each node's local +Z points out of its edge. Place the parapet's origin at a bay's `snap-top`. |
| Stairway, paving, packed ground | The stairs rise towards −Z from the lower `snap-front` to the upper `snap-back`. Ground tile edge nodes sit at the walkable surface, y = 0. |
| Timber eaves, awning, lantern | Align `mount-back` with the facade. Each piece projects along +Z. |
| Market stall, amphora, basket, sack | Place the origin on its support. Use `counter-top` for display placement, `mouth` for the vessel opening, and `rim` for both basket states. |
| Hoist well and handcart | Both stand on y = 0. The well marks `rim` and `waterline`. The cart exposes `cart-bed` and `handle`; `wheel-left` and `wheel-right` rotate around their local Z. |
| Dome, crate, fan palm | Place each origin on its support surface. Stack crates at `snap-top`. The palm uses the existing Arbor fan-palm preset. |
| Rampart, watchtower, gatehouse, glazed dome | Join walls and gates at `snap-left` and `snap-right`. Gates face +Z. Seat the glazed dome's `roof-mount` on a roof or platform. Watchtowers expose `roof-surface`. |
| Canal, bridge, fountain | Join channels at `snap-front` and `snap-back` with their banks at y = 0. Bridges cross along X between their `snap-left` and `snap-right` deck sockets. Use `waterline` to align water levels. |
| Sail, banner, planter, trellis, roundel | Place sails and trellises on the ground and hang banners from `mount`. Use `plant-center` for the planter. Place the A or B roundel on the walkable surface. |

```ts
import { bakeDesertCourtyard } from "@threenative/procedural-environment";

await bakeDesertCourtyard({
  module: "desert-courtyard-arch",
  width: 4.5,
  opening: 2.5,
  materials: { sandstone: { color: "#dfc5a2", roughness: 0.85 } },
  out: "assets/desert-courtyard",
});
```

### Furniture finishes

The Tavern and Workshop kits share **Cherry veneer**, **Rough wood**, and **Solid color**.
Pick a **Wood finish** under **Materials**, then adjust tint and roughness. The Tavern Kit also
exposes **Iron tint**. The Workshop Kit's **Accent color** controls its painted parts and fabrics
separately from its timber. A finish changes the surface while preserving dimensions, anchors,
pivots, and snap points.

```ts
import { readFile } from "node:fs/promises";
import { bakeTavern } from "@threenative/procedural-environment";

await bakeTavern({
  module: "tavern-table",
  width: 2.2,
  woodFinish: "solid",
  materials: {
    wood: {
      color: "#ffffff",
      map: await readFile("textures/oak-color.webp"),
      normalMap: await readFile("textures/oak-normal.webp"),
      roughness: 0.72,
    },
    iron: { color: "#33383d", metalness: 0.65 },
  },
  out: "assets/tavern",
});
```

The `materials` map accepts color, roughness, metalness, emissive color and intensity, normal
strength, and encoded color, OpenGL normal, roughness, or metalness maps. Pass `null` for a map
to clear it. Maps accept PNG, JPEG, or WebP up to 16 MiB and 4096² pixels. Bakes resize them to at
most 1024 px per side and embed compressed WebP. Roughness uses the green channel and metalness
uses the blue channel. The numeric factors multiply their respective maps.

Tavern slots are `wood` and `iron`. Workshop slots are `wood`, `accent`, `dark` (structural
steel), `linen`, `steel` (hardware), `insert`, `ceramic`, `screen`, `shade`, and `diffuser`.
The same options work on Station, Frontier, Pickup, Mechanism, Rail, Sports and Logistics models.
Check **Material slots** in the asset's **Docs** tab or `materialSlots` on the bake result for the
keys used by that model. An invalid slot lists the keys available on that model.

### Tavern Kit

Filter by **Realistic** and **Medieval** for the trestle table, plank bench, serving counter,
dining set, storage barrel, wooden bucket, and tankard. Furniture uses **Width** along local X.
Vessels use the same `width` option for **Body diameter** on the barrel and **Rim diameter** on
the bucket and tankard. These controls preserve body height. **Wood tint**, **Seed** and **Scale**
vary the finish and size using the shared compressed wood maps.

```ts
await bakeTavern({ module: "tavern-dining-set", width: 2.2, out: "assets/tavern" });
await bakeTavern({ module: "tavern-barrel", width: 0.78, open: true, out: "assets/tavern" });
```

Use `tavern-tabletop` for dishes or props. The standalone bench exposes `bench-seat-left`
and `bench-seat-right`, pointing along local +Z. The dining set prefixes these with `north-`
and `south-`, with the seats facing the table. The counter has `counter-surface` and
`counter-shelf` on the usable surfaces. Its customer side faces +Z. Join counters of the
same scale by aligning `counter-join-left` and `counter-join-right` with their local +Z axes
pointing toward each other.

The `barrel-mouth`, `bucket-mouth` and `tankard-mouth` nodes mark the rim center with +Y pointing
out of the vessel. **Remove lid** places the separate `barrel-lid` beside the barrel. Its grip
travels with the lid. The `bucket-handle` rotates around its local X axis, carrying
`bucket-grip` with it. The `tankard-grip` faces outward along +X in the tankard's frame.

### Meadow Kit

Five plants grown leaf by leaf: `meadow-broadleaf-shrub`, `meadow-round-thicket`,
`meadow-low-bramble`, `meadow-field-oak` and `meadow-tall-ash`. **Fullness** (0.2 to 1) keeps fewer,
larger leaves, **Bare** leaves only the stems, and **Leaf tint** and **Bark tint** set the colors. The
slots are `leaf` and `bark`. The pivot is the root collar.

```ts
import { bakeMeadowPlant } from "@threenative/procedural-environment";

await bakeMeadowPlant({ module: "meadow-field-oak", fullness: 0.6, seed: 4, out: "assets/meadow" });
```

A GLB works as an ordinary model. In a field of them, `LeafFoliage3D` reads the same file and draws
every plant with four indirect draws. `MeadowGrass3D` grows the grass round them with four more. The
nearest level of each is drawn twice, depth first, so hidden blades and leaves are not shaded.

```ts
import { LeafFoliage3D, MeadowGrass3D } from "@threenative/core";
import {
  FOLIAGE_STYLES, MEADOW_STYLES, MeadowSurroundings, meadowFoliage, meadowGrass,
} from "@threenative/procedural-environment/meadow";

const surroundings = new MeadowSurroundings({ sun });
const leaves = meadowFoliage({
  surroundings,
  plants: [shrub.scene, { model: oak.scene, style: FOLIAGE_STYLES.autumn }],
});
const plants = new LeafFoliage3D({ look: leaves, placements: [{ plant: 1, x: 4, y: 0, z: -9 }] });
const look = meadowGrass({
  surroundings,
  style: MEADOW_STYLES.savanna,
  shade: (xz) => plants.groundShade(xz, 1),
});
const grass = new MeadowGrass3D({ look, getHeight, bounds });
ctx.add(plants);
ctx.add(grass);

// Everything below is live: one small buffer write, no rebuild.
look.set({ height: 0.7, flowers: 3, blooms: { cup: { color: ["#ff5a3c", "#ffd23c"] } } });
leaves.set({ cover: 0.4, turned: 0.6 }, 1);
surroundings.wind.z = 0.8;
grass.pushers = [player, wolf];
grass.density = 200;
```

| To change | Use |
| --- | --- |
| The whole look | `MEADOW_STYLES`: `meadow`, `lawn`, `savanna`, `wheat`, `reeds`, `alpine`, `autumn`, `alien` |
| The season of the leaves | `FOLIAGE_STYLES`: `summer`, `spring`, `autumn`, `winter`, `blossom`, `olive`, `crimson`, `alien` |
| Size and posture | `height`, `width`, `lean`, `sway`, `tall`, for the meadow or for one of its eight `kinds` |
| Which plants grow | `kinds.<fine, broad, rush, straw, weed, oat, foxtail, flower>.amount`, `variety`, `flowers`, `blooms` |
| Color | `colors`, `kinds.*.tint`, `dryness`, `browning`; leaves: `leaves`, `turnedColor`, `turned`, `bark` |
| Leaf shape | `width`, `point`, `curl`, `size`, `cover`, `gloss` |
| One place in the world | `tint(xz)`, `tall(xz, noise)`, `dry(xz, noise)` on the look; `getDensity(x, z)` on the node |
| Cost | `density`, `drawDistance`, `detail`, `leafPixels` |

`look.groundColor(xz)` is the same color for the ground's own material, so the far field matches the
blades. `examples/meadow` is the whole scene.

### Workshop Kit

Open **Workshop Kit** for workshop, bedroom, lounge, dining, kitchen, bathroom and office furniture.
Use **Width** to resize work surfaces, the wall shelf, dining bench, vanity or bathtub. Pick two or three
**Seats** for the sofa or lounge, or four or six for the dining set. **Open** previews the top
drawer, cabinet and wardrobe doors, or the toilet and trunk lids. **Scale**, **Seed** and **Accent color** make size
and finish variants.

| Asset | Named nodes and placement |
| --- | --- |
| Workbench | `worktop`, `workbench-drawer-bay`, and `workbench-stool-bay` place props and matching furniture. |
| Stool and bed | `stool-seat` and `bed-sleep` sit on the usable surfaces. |
| Drawer cabinet | Translate `drawer-1` through `drawer-3` along local +Z. `drawer-content` follows the top drawer. |
| Wall shelf | Mount `shelf-wall` on a facing surface. Local +Z points away from the wall. Use `shelf-surface` for props. |
| Locker | Rotate `locker-door` around local Y. Place items on `locker-floor` or `locker-shelf`. |
| Sofa, armchair and lounge | Use `seat-1` through `seat-3` on the sofa and `armchair-seat` on the chair. The lounge includes both and the coffee table. |
| Coffee table | Place props at `coffee-surface` or `coffee-shelf`. |
| Media console | Rotate `console-door-left` and `console-door-right` around their local Y axes. Place props at `console-top` or `console-shelf`. |
| Dining table and set | Place dishes at `dining-top`. The set adds four or six separately movable chairs with `dining-seat-1` through `dining-seat-6`. Seat local +Z faces the table. |
| Dining chair and bench | Place characters at `dining-seat`, `bench-seat-left` or `bench-seat-right`. |
| Kitchen | Align each module's `{section}-join-right` with the next `{section}-join-left`, facing their local +Z axes toward each other. Counter height is 0.91 m before scale. `prep-surface`, `sink-basin`, `sink-faucet` and `cooktop-burner-1` through `cooktop-burner-4` mark work positions. Rotate `{section}-door-left` or `{section}-door-right` around local Y. |
| Vanity and tub | Place props at `vanity-shelf`, `vanity-basin` or `tub-bottom`. Water outlet nodes are `vanity-faucet` and `tub-spout`. Detach or reposition the `tub-faucet` group at its floor mount, `tub-filler`. The tub's long axis is local X. |
| Toilet | Rotate `toilet-seat` or `toilet-lid` upward around local −X. `toilet-sit` follows the seat and `toilet-flush` marks the button. |
| Office desk and workstation | Use `desk-monitor`, `desk-keyboard` and `desk-cable` to place equipment. The workstation includes the desk, swivel chair and monitor. **Width** changes the desk size and **Seat height** adjusts the chair independently. |
| Swivel chair and monitor | Turn `chair-swivel` around local Y. `chair-seat` follows its cushion. Rotate `monitor-panel` around local X to tilt it. Attach a 16:9 UI at `monitor-display`, facing local +Z. The screen corner nodes mark its 0.48 × 0.27 m area before scaling. |
| Bookcase | Set **Width** independently of **Shelf levels** (3–5). Use `bookcase-shelf-1` upward for item placement, starting at the bottom shelf. `bookcase-wall` faces the wall (local −Z of the bookcase). |
| Wardrobe and trunk | Set **Width** to fit the alcove or room. Rotate `wardrobe-door-left` around local −Y, `wardrobe-door-right` around +Y and `trunk-lid` around −X. Place props at `wardrobe-floor`, `wardrobe-shelf`, `wardrobe-hanger-rail` or `trunk-content`. `trunk-latch` marks the stationary front clasp. |
| Lamps | Set **Height** on the floor lamp (1.28–1.86 m) or **Tilt** on the desk lamp (−30° to 35°). Rotate `lamp-head` about local X to animate the desk lamp. Place the sconce's `lamp-wall` at the wall surface, pointing into the wall. |

**Lit** switches the lamp materials to emissive. To illuminate the scene, attach a game light at
`light-emitter` and aim its beam along the marker's local +Z. The desk lamp's emitter follows the
tilting head.

The assembled kitchen run includes prep, sink and cooktop cabinets. Changing **Width** resizes
the prep section while the sink and cooktop remain 0.6 m wide.

The furniture uses +Y up and faces +Z. The shared 512 px wood color and normal maps come from
[Poly Haven's CC0 Cherry Veneer](https://polyhaven.com/a/cherry_veneer) and ship embedded as WebP.

```ts
import { bakeWorkshop } from "@threenative/procedural-environment";

await bakeWorkshop({ module: "workshop-station", width: 2.4, out: "assets/furniture" });
```

### Logistics Kit

Open **Logistics Kit** for a timber pallet, stackable cargo tote, an assembled loaded pallet,
a pallet jack, an adjustable warehouse rack, and a walk-in shipping container. Change
**Shelf levels** to fit the rack to your space and **Doors open** to preview the container interior.
Use the same **Scale** across parts that interact. **Accent color** recolors painted surfaces
and **Seed** varies the timber and paint finish.

| Asset | Named nodes and placement |
| --- | --- |
| Pallet | `pallet-fork-rear` and `pallet-fork-front` face into the channels from opposite ends. `pallet-load-left` and `pallet-load-right` seat one tote each. |
| Cargo tote | Place the next tote at `tote-stack` for a vertical stack. |
| Pallet jack | Match `jack-fork-entry` to a pallet's fork socket. Raise the `jack-forks` group along +Y or tilt `jack-handle` around X relative to the jack. |
| Rack | `rack-shelf-1` through `rack-shelf-4` are the centers of available deck surfaces. Place an empty or loaded pallet at each. |
| Container | `container-deck` seats cargo on the interior floor. Door groups `container-door-left` and `container-door-right` pivot outward about local Y. |

The jack's forks and the container's entry face +Z. The models and their named nodes are
baked in metres. The game supplies the controls, collision, and cargo motion.

```ts
import { bakeLogistics } from "@threenative/procedural-environment";

await bakeLogistics({ module: "logistics-rack", shelves: 4, out: "assets/cargo" });
```

### Cargo Ship Kit

The Cargo Ship and Desert Courtyard bakes load their material scans on demand from the Cloudflare
shared library. A file under `scans/kits/` overrides the shared scan of the same name.
The assembled Cloudflare models already contain their textures.

The assembled freighter and its hull, foredeck, bridge, crane, access routes and cargo are
bakeable GLBs. Use `bakeCargoShip` to adjust lengths, crane pose, doors, markings and materials.
See the [Cargo Ship Kit guide](library/cargo-ship.md) for snap points and the WebGPU sea preview.

### Sports Kit

Open **Sports Kit** for a soccer goal, basketball hoop and backboard, a court net, and
three matching balls. Set the goal's clear opening width and height, the hoop's rim
height, or the court net's span and center height. The post and rim thickness stay
fixed when height changes. **Scale** resizes the whole piece. **Accent color** recolors
the visible paint or ball panels.

| Asset | Named nodes | Placement |
| --- | --- | --- |
| Soccer goal | `goal-center`, `goal-left-post`, `goal-right-post`, `goal-crossbar` | Opening faces +Z. Post and crossbar nodes mark the clear opening. |
| Basketball hoop | `rim-center`, `backboard-target` | Hoop faces +Z. Use the rim center to place a scoring test. |
| Court net | `net-left`, `net-center`, `net-right` | Net runs across X. Nodes mark the centerline of the top cord. |
| Soccer ball, basketball, tennis ball | `ball-center` | The model rests on y = 0. Use the center node for a rotation pivot. |

```ts
import { bakeSports } from "@threenative/procedural-environment";

await bakeSports({ module: "sports-net", span: 9.5, height: 2.24, out: "assets/sports" });
```

Dimensions are in metres before scale. The game owns collision, scoring and ball motion.

### Rail Kit

Open **Rail Kit** for straight and quarter-turn track, a raised approach, a trestle bridge,
a buffer stop and an open minecart. **Scale** applies to the whole piece, including its
attachment points. Keep the same scale across the route. **Accent color** recolors
the ramp, bridge, stop and cart. **Seed** varies the timber and iron finishes.

Snap `track-out` to the next piece's `track-in` by matching their world positions and rotations.
The sockets are at rail height and local +Z points along travel. The curve turns toward +X
with a 4 m centerline radius. Straight sections run 4 m. The ramp rises 1 m to the bridge's
rail height. The buffer stop has one track socket.

Place the cart origin at rail height and point its local +Z along the track. Rotate the
`cart-front-axle` and `cart-rear-axle` groups around their local X axes. The `cart-load` node is
at the center of the hopper floor. The game supplies the route, motion and collision.

```ts
import { bakeRail } from "@threenative/procedural-environment";

await bakeRail({ module: "rail-cart", accent: "#447c8a", out: "assets/rail" });
```

### Mechanism Kit

Open **Mechanism Kit** for a signal emitter, receiver and reflector, a modular conveyor,
a rotating deck and a power cell socket. All six bake as grounded PBR GLBs. Change **Accent color**
and **Scale** in the viewer. Toggle **Active** to bake lit indicators for the emitter, receiver or socket.

| Piece | Named node | Placement |
| --- | --- | --- |
| Emitter, receiver, reflector | `signal-output`, `signal-input`, `signal-reflector` | Face centre at y = 0.72 m. Local +Z points out. |
| Conveyor | `belt-start`, `belt-end` | 2 m sections run toward +Z with the belt at y = 0.34 m. |
| Rotating deck | `turntable-deck` | Rotate the child group around its Y axis. Its surface matches the conveyor. |
| Power cell socket | `cell-dock` | Seat the Station Kit power cell here at matching scale. |

These coordinates describe the default scale. Read the named world transforms in your game
to work with scaled or rotated pieces. The GLBs carry the visual parts and attachment points.
The game supplies movement, signals and collision.

```ts
import { bakeMechanism } from "@threenative/procedural-environment";

await bakeMechanism({ module: "mechanism-receiver", active: true, out: "assets/mechanisms" });
```

### Pickups

Open **Pickups** for seven stylized props for recovery, access and equipment: a medkit,
potion, access keycard, shield, vault key, parchment scroll and repair wrench. Use **Accent color**
for variants that need to read differently in play, **Scale** for size (0.5× to 2×), and **Seed** for
subtle changes in the finish. Set **Pose** to Flat on the access card, shield, vault key or wrench
for a face-up prop in an overhead game. GLBs use opaque PBR materials and sit at y = 0. Upright
props face +Z.

```ts
import { bakePickup, environmentElements } from "@threenative/procedural-environment";

environmentElements({ kind: "pickup" });
await bakePickup({
  module: "pickup-keycard",
  accent: "#ed5166",
  scale: 1.5,
  out: "assets/pickups",
});
```

### Frontier Kit

Open **Frontier Kit** for industrial buildings and props for strategy, colony and base-building
games. It includes command headquarters, a supply depot, an ore processor, a power generator,
a communications relay, a crystal ore deposit, a landing pad and an assembled outpost.

**Team color** sets the painted panels across the kit. **Scale** sets the uniform size from
0.5× to 2×. **Seed** varies the ore cluster and ceramic paint tones. The modules are centred at
ground level, use +Y up and are baked in metres as opaque PBR GLBs.

```ts
import { bakeFrontier, environmentElements } from "@threenative/procedural-environment";

environmentElements({ kind: "frontier" });
await bakeFrontier({
  module: "frontier-command",
  accent: "#628ac4",
  scale: 1.5,
  out: "assets/frontier",
});
```

### Station Kit

Open **Station Kit** for 12 stylized science-fiction interiors and props. The kit covers deck,
wall, bulkhead and ceiling pieces, straight, elbow, T and four-way corridors, a cargo case,
control terminal, power cell and an assembled maintenance junction. Use **Accent paint** to
recolor the kit and **Ceiling** to enclose a corridor or show its interior from above.

```ts
import { bakeStation, environmentElements } from "@threenative/procedural-environment";

environmentElements({ kind: "station" });
await bakeStation({
  module: "station-elbow",
  accent: "#ee9955",
  roof: true,
  out: "assets/station",
});
```

Corridors snap on a 4 m grid. North is −Z and the deck surface is 0.25 m above the origin.
Rotate in quarter turns to match the open sides. Corridor GLBs record their local openings
in `extras.sockets`. Place standalone props on the deck at y = 0.25 m, and place the separate
ceiling at y = 3.2 m. Paint and ceiling changes produce distinct filenames.

### Stylized Biome Kit

Open **Stylized Biome Kit** in the same sidebar for the alpine forest, snow peaks, and desert
canyon scenes, all original asset variants, and the three mountain ridges. These generators
return Three.js objects with their original WebGL shader materials. Advance
`stylizedUniforms.uTime.value` each frame to animate water, snow, and foliage.

```ts
import { createStylizedAsset, stylizedAssets } from "@threenative/procedural-environment/stylized";

const assets = stylizedAssets();
const { group } = createStylizedAsset("mountain-snow", { seed: 8, variant: 1 });
scene.add(group);
```

The subpath also exports the source kit's `terrain`, `sky`, and `scatter` helpers. The Docs tab
copies the call for the selected asset and controls. Variant indices in code start at zero.

### Dungeon kit

The **Dungeon** section includes 49 procedural pieces and two assembled previews. Each piece comes
in Ancient Ruins, Ice Dungeon, and Lava Depths. Walls run along X and pair with 4 m floor modules.
Rotate walls 90° around Y for the other axis. Straight stairs rise 2 m toward negative Z.

```ts
import { createStylizedAsset, stylizedUniforms } from "@threenative/procedural-environment/stylized";

const torch = createStylizedAsset("dungeon-wall-torch", { seed: 12, variant: 0 });
scene.add(torch.group);

function tick(elapsedSeconds: number) {
  stylizedUniforms.uTime.value = elapsedSeconds;
  torch.update?.(elapsedSeconds);
}
```

The wall torch, brazier, hanging lamp, candle cluster, and altar carry their own point light. The
shader moves the flame and embers, and `update` flickers the emitted light. The Theme control in the
viewer corresponds to variant indices 0, 1, and 2.

### Village kit

The **Village** section belongs to the same collection: it uses the Biome Kit's faceted painted
material and palettes. It has 43 pieces and two assembled scenes, Village green and Walled town.
Each piece comes in Meadow Village, Snowy Village, and Desert Village (variants 0, 1, and 2).
Snow, grass, or sand settles on roofs and stone tops for each theme.

- Buildings: cottage, two-storey house, tavern, barn, watchtower, windmill, forge, market stall, well.
- Enterable buildings: the house, the inn, and the shop have hollow walls, an open door, a plank
  floor, and furniture inside (bed, hearth, bar, shop counter). The `-cutaway` ids leave off the roof
  to show the room from above. Both scenes place walk-in houses, named `village-home`,
  `village-inn`, and `village-shop`.
- City walls: a 4 m wall segment along X with its outer face on +Z, a round wall tower, and a
  gatehouse with a half-raised portcullis.
- Walls, fences, paths, and props: timber-framed wall modules, fences, a gate, cobblestones, a cart,
  haystacks, a lamp post, a signpost, and the dungeon crate, barrel, sack, table, and bench.

```ts
import { createStylizedAsset } from "@threenative/procedural-environment/stylized";

const inn = createStylizedAsset("village-inn", { seed: 4, variant: 1 });
const town = createStylizedAsset("village-town", { variant: 2 }); // group, view, env
```

### Toybox kit

The **Toybox** kit (collection Stylized realism) has toy-like shapes with realistic surfaces:
clearcoat plastic, gold, riveted metal, layered rock, soil and planks (triplanar maps in `scans/toybox_*`),
dense grass blades and swaying trees. It has 56 modules and three scenes, Sky garden, Obstacle
course and Island cove, in Sky Garden, Frost Peak and Sand Ruins (variants 0, 1, and 2). Each scene
also returns a blurred sky panorama `backdrop` for that theme.

- Modules snap to a 2 m grid and stand on y = 0. Terrain blocks rise in whole metres (1 m and 2 m
  blocks, a collar edge, a rounded corner, a ramp, a cliff, a pond). Platforms are 0.5 m thick (slab,
  circuit deck panel, glass panel, launch pad, stairs, hover platform, 4 m bridge, rail, pipes). The
  pier deck is 1 m, level with a grass block. The deck panel traces meet at each edge, so a row of
  panels forms one circuit. The scenes are assembled only from these modules.
- Island cove stands its plateaus in an open sea that runs to the horizon. Shore foam edge and
  corner pieces follow a plateau's outline and lap at its walls. Vines hang over its straight edges.
- Temple ruins: cut-stone platforms, stepping pillars, floating and sliding stone rafts, carved ruin
  blocks with meander panels, and lattice glyph pillars, in sandstone and flagstone maps.
- Obstacles: a spinner bar, a spike trap, the sliding raft, and a goal gate. Obstacle course runs a
  full level through them, from a start garden to the gate.
- Props and plants: crate, barrel, stone gateway, palm, canopy tree, spiky rosette, broadleaf plant,
  tulips, fruit piles, round tree and bush, flowers, rocks, crystals.
- Gameplay pieces animate: coins spin and bob, the bounce pad squashes and launches, the cannon
  recoils, the spinner sweeps, the spikes shoot up, the stone rafts slide and bob, the hover platform bobs, glows pulse, the waterfall flows, the sea rolls and the
  shore foam laps.
- Grass, flowers and trees sway, and bend away from up to four pushers that you set with `toyboxPush`.

```ts
import { createStylizedAsset, stylizedUniforms, toyboxPush } from "@threenative/procedural-environment/stylized";

const { group, update, backdrop } = createStylizedAsset("toybox-garden", { variant: 0 });
// each frame:
stylizedUniforms.uTime.value = seconds;
update?.(seconds);
toyboxPush(0, player.x, player.y, player.z, 0.7);
```

## Grounds and floors

`bakeGround` writes a tile of ground as a standard glTF model. The kind `ground` lists 80 ids: 58
single surfaces, 14 finished grounds and 8 fields of stones set one by one. The surfaces include
gravel, sand, snow, mud, soil, forest floor, lawn, cobbles, asphalt, concrete, terrazzo, mosaic,
planks, parquet, tread plate, tram tracks, lava and ice.

```ts
import { bakeGround, environmentElements } from "@threenative/procedural-environment";

environmentElements({ kind: "ground", biome: "desert" }).map((element) => element.id);
const lods = await bakeGround({
  ground: "cobbles",
  size: [4, 4], // metres, 0.5 to 12
  offset: [4, 0], // the tile to the right of the one at [0, 0]
  resolution: 1024, // texels on the longer side at LOD 0
  wetness: 0.4,
  wear: 0.6,
  weather: { moss: 0.5, puddles: 0.3 },
  litter: "autumn",
  lods: [0, 1, 2],
  materials: { ground: { color: "#c8b8a0", roughness: 0.8 } },
  out: "assets/ground",
});
lods[0].materialSlots; // ["ground", "litter", ...]
```

- **Tile:** +Y is up and the origin is the middle of the tile. Tiles one `size` apart continue the
  pattern. Loose pieces and the growth beside an edge stay with their own tile. The `stones-*` fields
  are laid around their middle, so they take no `offset`.
- **Textures:** each tile holds a color map, a normal map and one occlusion, roughness and metalness
  map in WebP. The relief is geometry. The light direction is not baked in.
- **Loose pieces:** stones, clods, leaves, moss, blades and water are separate meshes, one per slot,
  with vertex colors. Pieces too large for that, such as slates, wear the ground texture. LOD 0 keeps
  about 60 000 of their triangles, largest pieces first. LOD 1 keeps 30 percent of that and LOD 2
  keeps only water. The ground texture shows every leaf and every large piece, so one without a mesh
  still lies there. A color override reaches the meshes of its slot, not these drawn copies. Set
  `dressing` to a lower share for wide areas.
- **Condition:** `wetness`, `wear`, 15 `weather` amounts, 10 `growth` kinds and 7 `litter` beds.
  A ground that cannot show `wear` or `wetness` rejects it. `seed` moves litter beds and
  what weather adds. Tracks, blades and `stones-*` fields are the same for every seed. `scale` and `angle` change a single surface.
- **Own weather:** `forest-floor`, `forest-track`, `volcanic`, `wild-cobbles`, `road-slabs` and most
  finished grounds have weather of their own. A `weather` option changes only the amounts it names.
- **Material slots:** `ground`, `stones`, `fragments`, `litter`, `grass`, `moss`, `metal` and `water`.
  A slot can be in LOD 0 only.
- **Whole fields:** `bakeGroundTexture` bakes the same grounds to a color, a normal and a surface map
  that repeat without a seam. Lay them over a plane, or give them to `loadTerrainSplat` as a layer.
  Use the `size` in the result, because the repeat snaps to the pattern. `even` fades wide patches
  that would mark the repeat. A ground with one strong feature still shows it in every repeat.
  For a moving meadow with a path, put `MeadowGrass3D` on top and return 0 on the path from its
  `getDensity`.
- **Baked, not live:** the result is a still model. Use `SnowField` for snow that takes footprints and
  `GrassField3D` or `MeadowGrass3D` for grass that moves. GroundsJS parallax, flowing water, reactive
  tracks and its road and path builders are not included.
- **Network:** `gravel`, `cart-track`, `lawn` and the finished grounds that use them fetch three pinned
  maps once per process. See [the record](LICENSES/groundsjs.md).

## SeedThree plants

SeedThree adds 40 editable, textured plants with three donor generator families (Weber–Penn trees
and conifers, dichotomous L-systems / rosettes / Joshua trees / palms, and the saguaro cactus with
cork, bloom and spine materials). It is a separate bake-first collection (`kind: "seedthree"`) and
does not change existing Arbor/forest-kit/Outcrop recipes.

```ts
import {
  bakeSeedThree,
  seedThreeControls,
  seedThreeMaterialSlots,
  seedThreeSpecies,
  seedThreeElements,
} from "@threenative/procedural-environment";

seedThreeSpecies(); // 40 entries: key, id, name, latin, biome, generator, category, biomes, materialSlots, fruitWithheld
seedThreeElements().filter((entry) => entry.biomes.includes("desert")); // Asset Library elements
seedThreeControls("whiteOak"); // shape, advanced, global and lod donor schema
seedThreeMaterialSlots("saguaro"); // ["skin", "spines", "cork", "blooms"]

const lods = await bakeSeedThree({
  species: "whiteOak",
  seed: 7,
  lods: [0, 1, 2],
  height: 18,
  leafAlpha: 0.45,
  materials: {
    bark: { color: "#d8c8b8", normalStrength: 0.6 },
    leaves: { roughness: 0.7 },
  },
  out: "assets/seedthree",
});
// assets/seedthree/seedthree-white-oak-7-c<8hex>-lod0.glb ... one entry per lod:
// { lod, lods, path, triangles, bounds, bytes, species, name, generator, materialSlots, warnings }
```

- **Assets are not tracked or shipped in npm.** Prepare the compressed local bundle from a pinned
  SeedThree checkout with `pnpm tsx scripts/prepare-seedthree-assets.ts --donor <checkout>`; it
  writes the git-ignored `.seedthree-assets/bundle.json.gz` and tracked
  `LICENSES/seedthree-assets.json` (donor 414.5 MB → 14.7 MB packed / 14.5 MB gzipped, 304 files;
  textures ≤512 px WebP, fruit/bloom images ≤1024 px WebP). Bakes also accept
  `assetsDir`, `bundle`, `bundleBytes`, or `TN_SEEDTHREE_ASSETS_DIR`,
  `TN_SEEDTHREE_ASSETS_BUNDLE`, `TN_SEEDTHREE_ASSETS_URL` or `TN_SEEDTHREE_ASSETS`. The donor
  repository and revision are pinned in [seedthree.md](LICENSES/seedthree.md); publication to the
  Cloudflare shared library is **pending approval** (`publication.status: "pending_approval"`,
  `seedThreeSharedBundleUrl: null`), so no shared URL ships yet.
- **Withheld fruit:** the donor's `fruits/apple.glb` and `fruits/cherry_pair.glb` are AI-generated
  with no recorded license in the pinned donor revision. They are omitted from the bundle and
  exports; apple and cherry still bake bark and foliage, list no `fruit` slot, return a
  `fruit skipped` warning, and appear as `(fruit withheld)` in the catalog.
- **Material slots:** `bark`, `leaves`, `fruit`, `blooms`, `skin`, `cork`, `spines` (the
  slots a species actually exports are in `seedThreeSpecies()`, `seedThreeMaterialSlots()`, the
  bake entry and the Asset Library Docs tab). Flat aliases `barkColor`, `barkRoughness`,
  `leafColor`, `leafRoughness`, `fruitColor`, `fruitRoughness`, `bloomColor`, `bloomRoughness`,
  `skinColor`, `skinRoughness`, `corkColor`, `corkRoughness`, `spineColor` and `spineRoughness`
  map to `materials.<slot>`. Overrides accept the same color, roughness, metalness, emissive,
  normalStrength and PNG/JPEG/WebP map fields as the kits above; `null` clears a map. Defaults
  preserve donor textures, alpha cutouts and fruit normal scales. The Joshua
  tree's donor bark/thatch/head shader layers become three distinct exported bark materials; the
  saguaro exports separate `skin`, `cork`, `spines` and `blooms` materials.
- **Controls:** shape and plant controls come from the donor schema. Donor shader-only knobs
  (`barkFlat`, `barkDamage`, frond tints and `frondDryness`) are not carried by the headless GLB
  bake: `bakeSeedThree` rejects them with an explicit error instead of silently ignoring them, and
  the Asset Library panel omits them. Species controls named `fruit` (`pawpaw`, `pomegranate`, `fig`) are donor dropdowns
  (`"Off"`/`"On"`), not the withheld-asset switch. LOD options are nested under `lod` or flat
  (`meshQuality`, `lod1Dist`, `lod2Dist`). `lods` are 0–2; by default each requested LOD writes
  its own GLB (`-lodN.glb`). `lodChain: true` writes one donor LOD-chain GLB with `_LODn` nodes
  and `MSFT_lod` (`-lod0-1-2.glb`). `crownShade` (0 to 1, default 0.7) sets how dark a crown's leaves
  make its inside; the Joshua tree and the saguaro have no leaf-card crown and reject it.
  Options other than seed add an 8-character hash.
- **GLB semantics:** plain glTF PBR materials with WebP images (`EXT_texture_webp`, required),
  leaf `alphaMode: "MASK"`, `KHR_materials_specular`, `KHR_materials_diffuse_transmission` and
  `extras.alphaCutoffs` on foliage, and `asset.extras.seedthree`/`scene.extras.seedthree`
  metadata (`species`, `seed`, `lod`, `lods`, `materialSlots`, generator, license and boundaries).
  Units are metres with +Y up; same seed and options write the same bytes. Leaf cards carry the
  crown's outward normals and both windings of each triangle on a single-sided material, so keep
  both: recomputed normals or `side: DoubleSide` light half of the leaves from inside the crown.
  Palm leaflets are flat blades on a double-sided material.
  `COLOR_0` on leaves, bark and fruit is the skylight that the crown's own leaves let through.
- **Honest boundaries:** donor TSL wind, the renderer-baked far impostor, forest/horizon scatter,
  the engine pack export and the donor audio beds are not exported by this headless bake (the GLB
  carries no `_wind` attribute and metadata says so). The Asset Library viewer renders the baked
  GLBs through the common GLTFLoader consumer without donor wind.
- **Validation:** `__tests__/seedthree.spec.ts` covers synthetic fixtures on every run and real
  donor assets when a prepared bundle/directory is available, including determinism, controls,
  material overrides in the exported GLB and reload, tightly packed fruit/bloom geometry bounds
  (synthetic and real date-palm bunch), withheld fruit, renderer-only control rejection, invalid
  options, Asset Library catalog/bake routing, and Khronos glTF Validator zero errors on
  representative species.
  Donor provenance, modifications and bundled file hashes are in
  [seedthree.md](LICENSES/seedthree.md) and [seedthree-assets.json](LICENSES/seedthree-assets.json).

## Trees, cover and the forest floor

```ts
import { bakeVegetation, vegetationPresets } from "@threenative/procedural-environment";

vegetationPresets(); // [{ id: "oak", name: "English oak", latin: "Quercus robur", kind: "tree" }, ...]
const lods = await bakeVegetation({ preset: "oak", seed: 7, lods: [0, 1, 2], out: "assets/trees" });
// assets/trees/oak-7-lod0.glb ... each entry: { lod, path, triangles, bounds: { min, max } }
await bakeVegetation({ preset: "log", seed: 3, out: "assets/debris" });
await bakeVegetation({ preset: "reeds", seed: 4, out: "assets/cover" });
await bakeVegetation({ preset: "oak", seed: 7, condition: "dead", out: "assets/trees" });
await bakeVegetation({ preset: "flyagaric", seed: 2, fungi: { count: 3 }, out: "assets/cover" });
```

- `condition` takes a tree out of leaf: `winter` is the bare crown, `dead` a grey snag with snapped
  limbs, `charred` a burnt, shortened one. The same seed keeps the living tree's trunk and limbs, so a
  game can swap one for the other. `breakage` (0 to 1) sets the share of snapped limbs. The GLB has the
  `bark` slot only, and a `barkImage` is worn as drawn. It fits the 22 trees with one trunk and a crown
  of limbs. A palm, cactus, Joshua tree, bamboo, cover or debris preset throws.
- Fungi are cover presets: `flyagaric`, `porcini`, `chanterelle`, `morel`, `inkcap` and `puffball`, about 8 to
  23 cm tall. They have one opaque material slot, `fungus`, coloured by `COLOR_0`. `fungi.count` (1 to
  12) sets the cluster and `fungi.capColor` (`#rrggbb`) the cap.

- The same preset, seed and lods write the same bytes. Files are written to a temporary name,
  then renamed.
- Fail closed: an unknown preset throws and names the nearest ids, the seed must be an
  integer, each lod is 0 (full) to 2 (far).
- A plant's GLB holds two primitives, `bark` and `foliage`, with `COLOR_0`, `TEXCOORD_0` and a
  `_WIND` vec4 per vertex: x trunk sway (m), y branch sway (m), z leaf flutter (m), w phase.
  Units are metres, +Y is up, the plant stands on the origin.
- Textures are CC0 scans by default (`scans/credits.json`). Bark: species bark from Poly Haven on
  the Arbor trees whose bark has a scan (oak, cedar, palm, sakura ...; the pines keep Arbor's drawn orange bark, because the scan read pale and smooth). Wood and stone: a grey
  detail scan on forest-kit `log`, `stump`, `branch`, `twig` and `rock`, whose `COLOR_0` takes twice
  Arbor's untextured colour factor, so the kit's palette stays. The bake's `scan` names the bark or detail scan.
- Foliage: real scanned leaves, cut from the alpha atlases of Poly Haven plant models, and from
  ambientCG leaf sets where Poly Haven has no such leaf. Arbor still lays out each leaf card (its
  twigs, fronds and blossoms), but each leaf, blade, frond or needle sprig is a scan, tinted to the
  species palette. The families: oak (ambientCG `LeafSet016`), maple (`LeafSet027`), ovate and birch
  leaves (`shrub_01`), elliptic (`island_tree_01`), lance (`shrub_02`), feathery acacia and jacaranda
  (`jacaranda_tree`), grass blades (`grass_medium_02`), fern fronds (`fern_02`), spruce
  sprigs (`pine_tree_01`). Foliage is matte (roughness 0.85) with a gentle leaf normal (scale 0.5), so
  it does not reflect the sky as grey-white patches. forest-kit cover and leaf litter
  wear a grey blade or leaf scan with the same `COLOR_0` rule. Leaf litter then rides the alpha-masked
  `foliage` primitive, so each leaf keeps its scanned outline. The bake's `leafScan` names the
  sprites. Ginkgo, palm fronds, yucca, flower heads, the elephant ear and the fine-scale cedar,
  cypress, araucaria and pine needle cards read better drawn than scanned and
  keep Arbor's drawing (`__tests__/texture-health.spec.ts` fails on any other foliage without a scan
  or a texture).
- `textures: "generated"` keeps the generators' own textures pixel for pixel. Every embedded image
  is WebP (`EXT_texture_webp`, required): bark scans 512 px at q75 (normals q80), leaf sprites q75
  and leaf atlases q80, both with lossless alpha, so a cutout edge stays exact. A leaf card also carries a
  normal map at half resolution, cooked from its own outline and veins.
- One scan serves every species that shares it (19 bark profiles, 11 scans). Each GLB embeds its
  copy, and the cook's shared-images pass (`@threenative/assets`, on by default) writes each
  distinct image once under `shared/images/`, so a game ships the bark once.
- The Arbor presets also carry their bark and leaf atlas and alpha-masked leaves. A forest-kit
  preset shades from `COLOR_0` and its grey scan: wood and stone ride `bark`, cover (a thin blade or
  frond) and leaf litter ride the double-sided, alpha-masked `foliage` primitive, and its float sway
  is `_WIND.z`, with debris writing all four zero.
- `form` and `leafImage` patch an Arbor preset's shape and leaf card. A forest-kit preset throws
  when given either, because it has no leaf card to patch.
- `leafSize` caps the drawn leaf card's longest side: Arbor draws 1024 px, and a far level or a
  shrub a metre tall shows a few hundred at most, so a game that cares about bytes bakes those
  smaller. A game's own `leafImage` is never resized; the two together throw.
- `barkImage` and `barkNormalImage` paint a photographed surface and its relief on the bark
  instead of Arbor's drawn one. A species whose trunk is the whole silhouette needs it: a
  `saguaro` is a column, and the drawn cactus bark is a flat pinstripe. The relief is a glTF
  tangent-space normal PNG, drawn against the albedo; without it the bark is left flat, because
  Arbor's own bark normal belongs to a bark that is no longer sampled. `barkNormalImage` without
  `barkImage` throws.
- `@napi-rs/canvas` paints the leaf atlas at bake time (Arbor needs a Canvas 2D), and `sharp`
  encodes the WebPs.

## Rocks, cliffs and mountains

```ts
import { bakeRock } from "@threenative/procedural-environment";

await bakeRock({ form: "cliff", biome: "coastal", seed: 7, lods: [0, 1], out: "assets/rocks" });
// assets/rocks/cliff-coastal-7-lod0.glb ... the same { lod, path, triangles, bounds } entries
await bakeRock({ form: "boulder", biome: "forest", traits: { weathering: 0.8 }, out: "assets/rocks" });
```

- Forms: `boulder`, `slab`, `spire`, `hoodoo`, `stack` (sea stack), `mesa`, `arch`, `cliff`
  (tiles along X) and `mountain`. A cliff is one module of a wall: bake module n with the same
  seed and `module: n` (or `offset: [n * width, 0, 0]`), stand the modules one width apart and they join with no
  seam. A module that stands alone shows a cut face at each end. The biome sets the strata, fracture and weathering, and the
  painted cover: moss in a forest, snow in the tundra, sand in the desert, algae under the tide.
- `traits` and `surface` override the biome's values key by key (`roughness`, `strata`,
  `columnar`; `rockA`, `moss`, `snow`, `tide`), `size` sets metres and `detail` (0 to 1, default
  0.3) the level-0 density. An unknown key throws. Any override puts a hash in the file name.
- Each GLB holds one primitive on a `rock` material: `POSITION`, `NORMAL` and `COLOR_0` (linear
  RGB, rock and cover already blended), plus `_ROCK`, `_COVER` and `_WET`, the inputs of Outcrop's
  triplanar `createRockMaterial`. Beside it the bake writes that material's two maps as lossless
  WebPs (`rock` in the result: detail rgb albedo and a roughness, normal rgb and a height). No UVs:
  the material projects them triplanar. Metres, +Y up, the rock rests on y = 0.
- The same options write the same bytes. `three` builds the geometry at bake time only.

## City modules: roads, buildings, props, vehicles

```ts
import { bakeCity, environmentElements } from "@threenative/procedural-environment";

environmentElements({ kind: "city" }).map((element) => `${element.category}: ${element.id}`);
// 75 modules: Roads: cross, ... Buildings: office, ... Vehicles: sedan, ... Decals & Works: road-grime
await bakeCity({ module: "cross", out: "assets/city" });
// assets/city/cross-31082.glb, one { lod: 0, path, triangles, bounds } entry
await bakeCity({ module: "apartments", seed: 7, floors: 8, out: "assets/city" });
await bakeCity({
  module: "curve",
  bendAngle: 55,
  bendRadius: 24,
  bendSide: "left",
  roadWidth: 12,
  sidewalk: false,
  curb: false,
  out: "assets/city",
});
```

- The generator is the vendored [Apex City Kit](LICENSES/Apex-MIT.txt) page with its
  own three.js r183 in `vendor/apex/`. The bake runs the page's generator and its GLTFExporter in a
  `node:vm` context, with `@napi-rs/canvas` for the canvas and image decode, and exports the way
  the page's GLB button does (binary, `trs`, textures capped at 1024 px).
- Options and limits are the page's: `seed` 0 to 4294967295 (default 31082), `detail` 0 to 2
  (default 2), `wet` 0 to 100 (default 30), `floors` 2 to 12 (default 4), `text` at most 24
  characters, `dressing` true or false. An unknown module names the nearest ids. Options other
  than the seed put a hash in the file name.
- Each GLB holds one merged mesh per material with the page's PBR materials and embedded
  textures: the CC0 Poly Haven maps (asphalt, concrete, brick, paving, metal, rubber, oak, roof
  tiles, shutter, formwork; JPEG colour, PNG normal and ARM) and the canvas-drawn signs, liveries
  and markings. The root node's extras hold `module`, `seed`, `parameters`, `units` and the road
  `sockets`. Units are metres with +Y up. Stock tiles use a 24 m grid.
- Set `roadWidth` (6–16 m) on straight and curve modules, and `roadLength` (8–200 m)
  on straights. Curves expose `bendAngle` (5–180°), `bendRadius` (12–120 m), and
  `bendSide` (`left` or `right` from the north inlet). These pieces still carry two lanes.
  To join them, align the socket positions and point their outward directions opposite each
  other. Match socket widths for a flush join. The outlet of a non-90° bend has side `end`.
- Use `roadSurface` (`asphalt`, `concrete`, or `paving`) on socketed roads. Toggle
  `sidewalk` and `curb` independently on straight, curve, cross, tee, alley, grid, pit,
  and cul-de-sac modules. On straight and curve modules, `markings: false` removes lane paint.
- The page's PNG and JPEG maps are re-encoded as WebP q80 at bake (`EXT_texture_webp`): the 95
  distinct city images drop from 5.6 MB to 1.2 MB.
- The same options write the same bytes on one machine and Node major: sign text draws with the
  machine's `sans-serif` and `monospace` fonts, and Node 20 and 22 round some colour factors one
  bit differently from Node 24 and the browser.

## In a game

Cook the GLBs with `assets.models.passes.prune: false` (prune strips the uv and
`_WIND` a material reads), load them with `ctx.assets.model` and write the sway as TSL in
`src/render/wind.ts` (`attribute("_wind", "vec4")`, a time uniform, `modelWorldMatrixInverse`).

A Strata terrain world takes the same trees with the species prefix `arbor:<preset>[@seed]`
(`terrain_generate`, `terrain_biome_new`); install this package next to `@threenative/terrain`.

## Nature map

One package, one table: what bakes here, what the engine streams, and where the rest lives. An
agent asked for "a realistic forest" should not have to find nine places by itself.

| Piece | Where it lives | Import path |
| --- | --- | --- |
| Trees (28 species; 22 also as `winter`, `dead` or `charred`) | `bakeVegetation`, Arbor presets, kind `tree` | `@threenative/procedural-environment` |
| SeedThree trees, shrubs, palms, cacti and desert plants (40 species, editable shape/material/LOD controls) | `bakeSeedThree`, `seedThreeSpecies()`, `seedThreeElements()`, kind `seedthree` | `@threenative/procedural-environment` |
| Grounds and floors (80: gravel, mud, snow, forest floor, cobbles, asphalt, planks, tiles, lava, ice) | `bakeGround`, kind `ground` | `@threenative/procedural-environment` |
| Cover (grasses, ferns, flowers, shrubs) | `bakeVegetation`, Arbor presets plus forest-kit `reeds`, `tussock`, `seedgrass`, `clover`, `dock`, `plume`, kind `cover` | `@threenative/procedural-environment` |
| Fungi (`flyagaric`, `porcini`, `chanterelle`, `morel`, `inkcap`, `puffball`) | `bakeVegetation`, kind `cover` | `@threenative/procedural-environment` |
| Debris (`log`, `stump`, `twig`, `branch`, `leaflitter`, `rock`) | `bakeVegetation`, forest-kit presets, kind `debris` | `@threenative/procedural-environment` |
| Rocks, cliffs, arches, mesas, sea stacks, mountains | `bakeRock`, Outcrop forms, kind `rock` | `@threenative/procedural-environment` |
| Baltic city modules with damage and seasonal variants, road, bridge and rail sockets | [Narva City Kit guide](https://gateway.threenative.com/api/assets/public/42a71eb2-43c1-4abc-9bf5-0318b6b7a6f0/members/0), `bakeNarva`, kind `narva` | `@threenative/procedural-environment` |
| City roads, buildings, street props, vehicles, race kit (75 modules) | `bakeCity`, Apex City Kit modules, kind `city` | `@threenative/procedural-environment` |
| Which of these belong in a biome | `environmentElements({ biome, kind, search })`, `environmentBiomes()` | `@threenative/procedural-environment` |
| Grass that sways and parts around the player | `GrassField3D`, streamed in chunks under a frame budget | `@threenative/core` |
| Realistic dense meadow, lawn, wheat or reeds with wind, seed heads and flowers | `MeadowGrass3D` with `meadowGrass()`, grown on the GPU each frame, WebGPU only | `@threenative/core`, `@threenative/procedural-environment/meadow` |
| A field of bushes and trees with a real leaf each | `bakeMeadowPlant`, kind `meadow`, drawn by `LeafFoliage3D` with `meadowFoliage()` | `@threenative/procedural-environment`, `@threenative/core` |
| Any other baked mesh scattered round the player | `ScatterField3D`, the same tile ring as grass, one `InstancedMesh` per level per part | `@threenative/core` |
| The look: materials, wind TSL, distance fade | the game's own `src/render/`, reading `_WIND` and `GRASS_FIELD_ATTRIBUTES` | game source |
| Sky and sun | `Daylight` | `@threenative/core` |
| Water | `WaterSurface3D`, `WaterBodies` | `@threenative/core` |
| Terrain, biomes and a cooked world | `@threenative/terrain` (`terrain_generate`, `arbor:<preset>[@seed]` species) | `@threenative/terrain` |
| Textures | Poly Haven CC0 bark and detail scans and CC0 leaf, blade and frond sprites (Poly Haven, ambientCG) vendored in `scans/` (WebP); other scanned CC0 maps through the asset MCP | `@threenative/procedural-environment` |

## Community

Ask questions and share feedback on [Discord](https://discord.gg/mWxTQByxFR).
