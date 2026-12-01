import { readFile } from "node:fs/promises";
import { Box3, type Mesh, type MeshStandardMaterial, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { buildCargoShip } from "../src/cargo-ship.js";
import { bakeCargoShip, environmentElements } from "../src/index.js";

async function glb(file: string) {
  const bytes = await readFile(file);
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()) as {
    nodes: { name: string; matrix?: number[] }[];
    meshes: unknown[];
    images: { mimeType: string }[];
    materials: { name: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  };
}

describe("Cargo Ship Kit", () => {
  it("exports independently adjustable catwalks at a shared seam and preserves geometry under a finish override", async () => {
    const out = await makeTempDir("tn-cargo-catwalk-");
    const module = "cargo-ship-catwalk";
    const [stock] = await bakeCargoShip({ module, out });
    const [long] = await bakeCargoShip({ module, out, length: 14 });
    const [painted] = await bakeCargoShip({
      module,
      out,
      length: 14,
      materials: { safety: { color: "#ff0000", metalness: 0.6 } },
    });
    if (!stock || !long || !painted) throw new Error("Missing catwalk bake");
    const [standard, extended, variant] = await Promise.all([
      glb(stock.path),
      glb(long.path),
      glb(painted.path),
    ]);
    const snap = (doc: typeof standard, end: string) =>
      doc.nodes.find(({ name }) => name === `snap-${end}`);
    expect(snap(standard, "front")?.matrix?.slice(12, 15)).toEqual([0, 0, 5]);
    expect(snap(extended, "back")?.matrix?.slice(12, 15)).toEqual([0, 0, -7]);
    expect(snap(extended, "back")?.matrix?.[10]).toBeCloseTo(-1);
    expect(snap(extended, "front")?.matrix?.slice(12, 15)).toEqual([0, 0, 7]);
    expect(variant.nodes).toEqual(extended.nodes);
    expect(variant.meshes).toEqual(extended.meshes);
    expect(painted.bounds).toEqual(long.bounds);
    expect(painted.triangles).toBe(long.triangles);
    expect(long.path).not.toBe(stock.path);
    expect(painted.path).not.toBe(long.path);
    expect(
      variant.materials.find(({ name }) => name === "safety")?.pbrMetallicRoughness
        ?.baseColorFactor,
    ).toEqual([1, 0, 0, 1]);
    expect(variant.images.every(({ mimeType }) => mimeType === "image/webp")).toBe(true);
    // Bare steel uses the rust scan and painted safety rails the paint scan: colour and normal each.
    expect(variant.images).toHaveLength(4);
    await expect(bakeCargoShip({ module, out, length: 1 })).rejects.toThrow("between 4 and 16");
  });

  it("exports the assembled ship and its key standalone modules with named anchors", async () => {
    const names = environmentElements({ kind: "cargo-ship" }).map(({ id }) => id);
    for (const id of [
      "scene",
      "hull",
      "foredeck",
      "crane",
      "bridge",
      "bridge-service",
      "bridge-operations",
      "bridge-crew",
      "bridge-pilothouse",
      "hold",
      "corridor",
      "catwalk",
      "container",
    ])
      expect(names).toContain(`cargo-ship-${id}`);
    const out = await makeTempDir("tn-cargo-scene-");
    const [scene] = await bakeCargoShip({ module: "cargo-ship-scene", out });
    if (!scene) throw new Error("Missing assembled cargo ship");
    const doc = await glb(scene.path);
    const nodes = new Set(doc.nodes.map(({ name }) => name.replace(/_\d+$/u, "")));
    for (const node of [
      "waterline-origin",
      "conning-position",
      "foredeck-mount",
      "crane-boom-pivot",
      "load-hook",
      "upper-landing",
      "hold-side-opening",
      "engine-room-corridor",
      "weather-deck-entry",
      "bridge-service-deck",
      "bridge-operations-deck",
      "bridge-crew-deck",
      "bridge-wheelhouse",
    ])
      expect(nodes.has(node)).toBe(true);
    expect(scene.bounds.min[1]).toBeLessThan(0);
    expect(scene.bounds.max[1]).toBeGreaterThan(25);
  });

  it("groups cargo across the deck with transverse stowage and open working passages", async () => {
    const ship = await buildCargoShip("scene", { seed: 1, scale: 1, accent: "#ba843f" });
    ship.updateMatrixWorld(true);
    const shell = ship.getObjectByName("hull");
    if (!shell) throw new Error("Missing hull");
    const size = new Box3().setFromObject(shell).getSize(new Vector3());
    expect(size.z / size.x).toBeGreaterThanOrEqual(5.5);
    expect(size.z / size.x).toBeLessThanOrEqual(6.5);
    const cargo = ship.children.filter((child) => child.name === "logistics-container");
    const transverse = cargo.filter((child) => Math.abs(Math.sin(child.rotation.y)) > 0.9);
    expect(transverse.length).toBeGreaterThanOrEqual(3);
    expect(cargo.filter((child) => Math.abs(child.position.x) < 4).length).toBeGreaterThanOrEqual(
      4,
    );
    expect(cargo.length).toBeLessThanOrEqual(52);
    const footprints = ship.children
      .filter(
        (part) =>
          ["logistics-container", "braced-crate", "steel-drums"].includes(part.name) &&
          part.position.y < 7.3,
      )
      .map((part) => ({ part, bounds: new Box3().setFromObject(part, true) }));
    const overlaps: string[] = [];
    for (const [i, { part, bounds }] of footprints.entries()) {
      for (const other of footprints.slice(i + 1)) {
        const overlap = bounds.clone().intersect(other.bounds).getSize(new Vector3());
        if (Math.min(overlap.x, overlap.z) >= 0.06)
          overlaps.push(
            `${part.name} at ${part.position.toArray()} and ${other.part.name} at ${other.part.position.toArray()}`,
          );
      }
    }
    expect(overlaps).toEqual([]);
    const upper = cargo.find((child) => child.position.y > 9);
    const lower = cargo.find(
      (child) =>
        child.position.x === upper?.position.x &&
        child.position.z === upper?.position.z &&
        child.position.y < 9,
    );
    expect(upper?.position.y).toBeCloseTo(
      lower?.getObjectByName("stack-top")?.getWorldPosition(new Vector3()).y ?? 0,
      5,
    );
    expect(cargo.some((child) => child.position.z > 79)).toBe(true);
    expect(
      ship.children.filter((child) => child.name === "lashing-bridge").length,
    ).toBeGreaterThanOrEqual(3);
    for (const y of [7.35, 8.15, 8.75]) {
      for (const z of [-18, 55.6]) {
        for (const dz of [-1.0, 0, 1.0]) {
          expect(
            new Raycaster(new Vector3(-8.5, y, z + dz), new Vector3(1, 0, 0), 0, 21)
              .intersectObject(ship)
              .map((hit) => [hit.object.name, hit.point.toArray()]),
          ).toHaveLength(0);
        }
      }
    }
  });

  it("connects the weather-deck entry and stair flights through real openings", async () => {
    const bridge = await buildCargoShip("bridge", { seed: 1, scale: 1, accent: "#ba843f" });
    bridge.updateMatrixWorld(true);
    const hits = (origin: Vector3, direction: Vector3, distance: number) =>
      new Raycaster(origin, direction, 0, distance).intersectObject(bridge).length;
    const inside = new Vector3(0, 0, -1);
    const down = new Vector3(0, -1, 0);
    expect(hits(new Vector3(0, 1.65, 13.1), inside, 3)).toBe(0);
    expect(hits(new Vector3(0, 0.21, 13.1), inside, 3)).toBe(0);
    expect(hits(new Vector3(4, 1.65, 13.1), inside, 3)).toBeGreaterThan(0);
    for (const x of [-11.2, 11.2]) expect(hits(new Vector3(x, 4.82, 13.6), inside, 1)).toBe(0);
    expect(hits(new Vector3(0, 4.65, 13.6), inside, 1)).toBeGreaterThan(0);

    for (const [startY, endY, x, z] of [
      [0, 4.1, -1.13, -3.2],
      [4.1, 7.1, 1.13, 3.2],
      [7.1, 10.1, -1.13, -3.2],
    ] as const) {
      const flight = bridge.getObjectByName(`bridge-stair-flight-${startY}`);
      const landing = flight?.getObjectByName("upper-landing")?.getWorldPosition(new Vector3());
      expect(landing?.distanceTo(new Vector3(x, endY, z))).toBeCloseTo(0);
      const well = new Vector3(x, endY + 0.05, z * 0.2);
      expect(hits(well, down, 0.26)).toBe(0);
      expect(hits(well.clone().setX(3), down, 0.26)).toBeGreaterThan(0);
    }
  });

  it("keeps the glass material slot editable on the standalone wheelhouse", async () => {
    const out = await makeTempDir("tn-cargo-wheelhouse-");
    const [wheelhouse] = await bakeCargoShip({
      module: "cargo-ship-bridge-pilothouse",
      materials: { glass: { color: "#00ff00" } },
      out,
    });
    if (!wheelhouse) throw new Error("Missing wheelhouse bake");
    const doc = await glb(wheelhouse.path);
    const glass = doc.materials.find(({ name }) => name === "glass");
    expect(glass?.pbrMetallicRoughness?.baseColorFactor).toEqual([0, 1, 0, 0.23]);
  });

  it("poses bridge hatches without moving their pivots or blocking the default entrance", async () => {
    const options = { seed: 1, scale: 1, accent: "#ba843f" };
    const [open, closed] = await Promise.all([
      buildCargoShip("bridge-operations", options),
      buildCargoShip("bridge-operations", { ...options, hatchAngle: 0 }),
    ]);
    const ray = new Raycaster(new Vector3(13, 1.15, -5.3), new Vector3(-1, 0, 0), 0, 3.5);
    open.updateMatrixWorld(true);
    closed.updateMatrixWorld(true);
    expect(ray.intersectObject(open)).toHaveLength(0);
    expect(ray.intersectObject(closed).length).toBeGreaterThan(0);
    const pivot = (object: typeof open) =>
      object.getObjectByName("weather-hatch-hinge-1")?.getWorldPosition(new Vector3());
    expect(pivot(open)).toBeDefined();
    expect(pivot(closed)).toEqual(pivot(open));
    const out = await makeTempDir("tn-cargo-hatch-");
    const module = "cargo-ship-bridge-operations";
    const [normal] = await bakeCargoShip({ module, out });
    const [shut] = await bakeCargoShip({ module, out, hatchAngle: 0 });
    if (!normal || !shut) throw new Error("Missing hatch bake");
    expect(normal.path).not.toBe(shut.path);
    await expect(bakeCargoShip({ module, out, hatchAngle: -1 })).rejects.toThrow(
      "between 0 and 145",
    );
  });

  it("uses one continuous deck surface across the aft walkways", async () => {
    const ship = await buildCargoShip("scene", { seed: 1, scale: 1, accent: "#ba843f" });
    ship.updateMatrixWorld(true);
    const deck = (x: number, y: number, z: number) =>
      new Raycaster(new Vector3(x, y, z), new Vector3(0, -1, 0), 0, 0.2).intersectObject(ship);
    expect(deck(10.15, 7.12, -61.94)).toHaveLength(1);
    expect(deck(3.17, 11.24, -36.3)).toHaveLength(1);
    expect(deck(4.28, 14.24, -38.56)).toHaveLength(1);
    expect(deck(4.32, 17.24, -40.92)).toHaveLength(1);
    const [left] = deck(-0.19, 11.24, -35.73);
    const [right] = deck(-0.15, 11.24, -35.73);
    expect(left?.uv).toBeDefined();
    expect(right?.uv).toBeDefined();
    expect((right?.uv?.x ?? 0) - (left?.uv?.x ?? 0)).toBeCloseTo(0.04 / 3.3, 5);
  });

  it("keeps the fire cabinet accessible above the deck and seated to the bulkhead", async () => {
    const bridge = await buildCargoShip("bridge-operations", {
      seed: 1,
      scale: 1,
      accent: "#ba843f",
    });
    bridge.updateMatrixWorld(true);
    const front = (x: number, y: number) =>
      new Raycaster(new Vector3(x, y, 10.6), new Vector3(0, 0, -1), 0, 1.5).intersectObject(
        bridge,
      )[0]?.point.z ?? 0;
    expect(front(3.15, 0.94)).toBeCloseTo(9.8, 2);
    expect(front(3.15, 0.36)).toBeCloseTo(9.53, 2);
    expect(front(3.465, 0.69)).toBeGreaterThan(9.57);
  });

  it("paints the hull name, draft marks and port of registry and carries a bulbous bow", async () => {
    const hull = await buildCargoShip("hull", { seed: 1, scale: 1, accent: "#ba843f" });
    hull.updateMatrixWorld(true);
    for (const side of ["port", "starboard"]) {
      const bower = hull.getObjectByName(`${side}-bower-anchor`);
      if (!bower) throw new Error(`Missing stowed ${side} anchor`);
      const bounds = new Box3().setFromObject(bower);
      expect(bounds.min.y).toBeGreaterThan(2.7);
      expect(bounds.max.y).toBeGreaterThan(6);
    }
    const paint = hull.getObjectByName("stencil");
    if (!paint) throw new Error("Missing hull lettering");
    const bounds = new Box3().setFromObject(paint);
    // Bow names on both sides, the transom name, and draft marks from 7.4 m to 11.2 m.
    expect(bounds.min.x).toBeLessThan(-17);
    expect(bounds.max.x).toBeGreaterThan(17);
    expect(bounds.min.z).toBeCloseTo(-97.02, 1);
    expect(bounds.max.z).toBeGreaterThan(87);
    expect(bounds.min.y).toBeLessThan(2.85);
    const [stem] = new Raycaster(
      new Vector3(0, -2.95, 115),
      new Vector3(0, 0, -1),
      0,
      30,
    ).intersectObject(hull);
    expect(stem?.point.z).toBeGreaterThan(101);
    // Rust streaks ride just proud of the side and blend through their texture alpha.
    const grime = hull.getObjectByName("grime") as Mesh | undefined;
    const streaks = grime?.material as MeshStandardMaterial | undefined;
    expect(streaks?.transparent).toBe(true);
    expect(streaks?.map?.name).toBe("ambientCG Leaking012A color");
  });
});

describe("Cargo ship steelwork", () => {
  it("uses the alpha-masked rust scan at both pedestal welds", async () => {
    const crane = await buildCargoShip("crane", { seed: 1, scale: 1, accent: "#ba843f" });
    const rust = crane.children.find((child) => child.name === "grime") as Mesh | undefined;
    expect(rust).toBeDefined();
    if (!rust) throw new Error("Missing pedestal weathering");
    expect((rust.material as MeshStandardMaterial).map?.name).toBe("ambientCG Leaking012A color");
    const bounds = new Box3().setFromObject(rust);
    expect(bounds.min.y).toBeLessThan(2);
    expect(bounds.max.y).toBeCloseTo(4);
  });

  it("keeps the exposed windlass shaft round at foredeck inspection distance", async () => {
    const deck = await buildCargoShip("foredeck", { seed: 1, scale: 1, accent: "#ba843f" });
    deck.updateMatrixWorld(true);
    const [shaft] = new Raycaster(
      new Vector3(2.93, 3, 0),
      new Vector3(0, -1, 0),
      0,
      2,
    ).intersectObject(deck);
    expect(shaft?.point.y).toBeCloseTo(1.31 + 0.23, 3);
  });

  it("welds the sloped handrail to its landing and supports its posts from the stringer", async () => {
    const flight = await buildCargoShip("stairs", { seed: 1, scale: 1, accent: "#ba843f" });
    flight.updateMatrixWorld(true);
    const hitsRail = (y: number, z: number) =>
      new Raycaster(new Vector3(0, y, z), new Vector3(1, 0, 0), 0, 1)
        .intersectObject(flight)
        .some(({ object }) => object.name === "safety");
    expect(hitsRail(1.375 - 0.09, 0)).toBe(true);
    expect(hitsRail(2.75 + 1.05, -2.59)).toBe(true);
  });
});

it("keeps the full lower-deck hold doorway clear through the cargo and the corridor clear through its fittings", async () => {
  const options = { seed: 1, scale: 1, accent: "#ba843f" };
  for (const [module, lanes, length] of [
    ["hold", [1.92, 3.23, 4.54], 7.98],
    ["corridor", [-0.75, 0, 0.75], 11.98],
  ] as const) {
    const room = await buildCargoShip(module, options);
    room.updateMatrixWorld(true);
    for (const x of lanes)
      for (const y of [0.15, 1.0, 1.85]) {
        const path = new Raycaster(new Vector3(x, y, -length / 2), new Vector3(0, 0, 1), 0, length);
        expect(path.intersectObject(room)).toHaveLength(0);
      }
  }
});

it("exports separate radar and chart surfaces in the wheelhouse while leaving the stair arrival clear", async () => {
  const cabin = await buildCargoShip("bridge-pilothouse", { seed: 1, scale: 1, accent: "#ba843f" });
  cabin.updateMatrixWorld(true);
  for (const slot of ["paper-map", "radar-screen", "chart-screen"]) {
    const face = cabin.getObjectByName(slot) as Mesh;
    const panel = face.material as MeshStandardMaterial;
    expect(panel.map?.name).toBe(slot);
    expect(panel.map?.image).toMatchObject({ width: 960, height: 600 });
  }
  for (const x of [0.025, 0.72, 3.58, 4.28])
    for (const y of [0.15, 0.92, 1.64]) {
      const aisle = new Raycaster(new Vector3(x, y, -2), new Vector3(0, 0, 1), 0, 5.25);
      expect(aisle.intersectObject(cabin)).toHaveLength(0);
    }
  expect(
    new Raycaster(new Vector3(-1.13, 1.6, 3.22), new Vector3(0, 0, 1), 0, 0.85).intersectObject(
      cabin,
    ),
  ).toHaveLength(0);
});
