# Narva City Kit

Narva bake recipes fetch their new source textures and donor geometry from the Cloudflare shared library on demand. Baking modules that use those inputs requires network access.

Build a city with editable Baltic riverside modules. The references set the architecture, materials and seasonal treatments. The riverside district uses a fictional layout and defaults to spring thaw. Its editable child groups include the customs plaza, commercial lots, residential courtyards, rail yard and raised fortress precinct. The assembled scene reuses Outcrop mesa terrain and Arbor/forest-kit vegetation. These remain scene instances with source metadata; existing shared assets are not resubmitted to Cloudflare.

Open the Asset Library and search **Narva**. The **Narva City Kit** section shows recipe controls and the exact TypeScript call in **Docs**. The Cloudflare catalog provides downloadable GLBs under **Shared Assets**. The Narva collection groups the same modules by category.

## Snap a city together

1. Place a terrain tile every 40 m. Modules use metres, +Y up and +Z front. Named glTF nodes mark the connections. The GLB root also lists the socket positions, local yaw, and active dimensions in its extras.
2. Snap road centres 40 m apart and match opposite `road-*` sockets. Keep the same carriageway width for straights, bends, junctions, the approach ramp and bridge pieces. The stock width is 7.2 m and the stock bridge clearance setting is 5 m. Join the ramp's low end to grade and its high end to the deck. The bridge is 2.2 m wider than its carriageway to fit pedestrian margins.
3. Match `water-*` sockets for the river. Put the embankment's `water-edge` against a water tile edge, with its ground side facing the city. The standard river tile is 40 m wide. Match `track-*` sockets at rail height and use the matching outside track centre when joining single and double rails.
4. Match `wall-left` and `wall-right` for a facade run or curtain wall. For apartment bays, use the same width, depth, floor height and floor count across the run. Place the rear facade at the same depth. Residential yards, market lots and the customs canopy are separate modules. Move the named child groups in the riverside district or place the exported pieces individually.
5. Set the state or season in **Controls**, then rebake. `materials` overrides individual named slots and accepts color, PBR factors and PNG, JPEG or WebP map bytes. Geometry and connectors stay fixed when finishes change.

```ts
import { bakeNarva } from "@threenative/procedural-environment";

const out = "assets/narva";
await bakeNarva({ module: "narva-apartment-damaged", floors: 7, out });
await bakeNarva({ module: "narva-road-ramp", width: 8.6, height: 6, out });
await bakeNarva({ module: "narva-bridge-pier", width: 8.6, height: 6, season: "winter", out });
await bakeNarva({
  module: "narva-balcony",
  materials: { paint: { color: "#617b78", roughness: 0.59 } },
  out,
});
```

## Reference coverage

| Reference area | Choose these modules |
| --- | --- |
| Limestone fortress | Keep, roofed turret, crenellated or collapsed curtain wall, open passage gatehouse, embankment stairs |
| River corridor | Rippling and winter river tiles, bank and stair bank, bridge deck spans, abutments, piers, approach ramp, handrails and lights |
| Housing and public areas | Intact, damaged and collapsed apartment blocks, two window bays, end wall, corner, stairwell and balcony, gabled houses and sheds, courtyard and playground, civic hall |
| Customs, rail and shops | Customs canopy, office and booth, customs plaza, warehouse, single and double railway, box and tank wagons, tanks, chimney, gantry, supermarket, fuel canopy, pylon and parking |
| Roads and dressing | Straight, bend, T-junction, crossroad, crossing and winter tiles, fence, signal, crossing sign, manhole, storm grate, guardrail, streetlight, culvert, barriers, sandbags, rubble rim, drums, crates, pallet, container and derelict vehicle shells |

The summer, autumn, winter and thaw courtyard bakes pair with the road and river seasonal controls. For planted streets and hill slopes, use the kit’s **Bare silver birch** or reuse **Silver birch**, **Scots pine**, and the existing shrub and grass recipes in the Asset Library. For animated fire or smoke, use the engine's `createFire` or `createAshPlume` with a world-space emitter. The static GLBs carry the scenery and its mounting nodes.

The seasonal surface slots are `ground`, `snow`, `ice`, `ice-edge` and `water`. Snow uses a granular Poly Haven scan; ice remains a separate, smoother material so a finish override can change frozen surfaces without changing their geometry. Sandbag fabric uses the `canvas` slot. Crossing and fuel signs expose `sign-blue`; traffic lenses expose `signal-red`, `signal-amber` and `signal-green`. These slots accept the same finish overrides without altering geometry.

The car and utility van (`narva-car-wreck`, `narva-truck-wreck`) use donor meshes with their original UV color atlases and one `paint` material slot. Their independent width, height and depth controls preserve the grounded origin. Scanned, solid and custom paint finishes preserve geometry. These replace the draft procedural vehicles and their former `rust`, `rubber`, `steel`, `glass`, `void` and truck `wood` slots; unsupported slots are rejected. The import retains scalar roughness but contains no donor normal or roughness maps.

The donor vehicles are by Oleg Verenko / CG Vision under CC-BY-4.0; retain the [donor attribution and license](../LICENSES/narva-vehicles.md) when distributing them or the riverside district that contains them. The shared catalog marks these three assets CC-BY-4.0; the district's original procedural parts remain MIT. Other Narva models retain their existing license.

Surface scans are attributed in [credits.json](../scans/credits.json).
