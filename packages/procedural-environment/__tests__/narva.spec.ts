import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { proceduralEnvironmentSource } from "../src/asset-library.js";
import { bakeNarva, environmentElements } from "../src/index.js";
import { landmark } from "../src/narva-buildings.js";
import { NarvaMesh, narvaNetworkTimeout } from "../src/narva-kit.js";
import { resolveNarva } from "../src/narva.js";

interface IGlb {
  nodes: {
    name?: string;
    translation?: number[];
    matrix?: number[];
    extras?: Record<string, unknown>;
  }[];
  accessors: unknown[];
  images?: { mimeType: string; uri?: string }[];
  materials: { name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
}

async function glb(path: string): Promise<IGlb> {
  const bytes = await readFile(path);
  expect(bytes.toString("utf8", 0, 4)).toBe("glTF");
  return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12))) as IGlb;
}

const socket = (model: IGlb, name: string) => model.nodes.find((entry) => entry.name === name);
const position = (model: IGlb, name: string) => {
  const node = socket(model, name);
  return node?.translation ?? node?.matrix?.slice(12, 15);
};

describe("Narva City Kit", () => {
  it("supports long gabled wards without changing the detached house default", () => {
    expect(resolveNarva({ module: "narva-house", out: "", depth: 40 }).dimensions.depth).toBe(40);
    expect(resolveNarva({ module: "narva-house", out: "" }).dimensions.depth).toBe(7.5);
    expect(() => resolveNarva({ module: "narva-house", out: "", depth: 46 })).toThrow("depth");
  });
  it("indexes each recipe with its category, controls, and search terms", async () => {
    const rows = environmentElements({ kind: "narva" });
    expect(rows.length).toBeGreaterThanOrEqual(70);
    expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
    for (const id of [
      "apartment",
      "gatehouse",
      "track-double",
      "road-ramp",
      "customs-plaza",
      "riverside-district",
    ]) {
      expect(rows.find((row) => row.id === `narva-${id}`)?.bake).toContain("bakeNarva");
    }
    const source = proceduralEnvironmentSource({
      root: process.cwd(),
      load: () => import("../src/index.js"),
    });
    expect(await source.catalog()).toMatchObject({
      elements: expect.arrayContaining([
        expect.objectContaining({
          id: "narva-keep",
          styleTags: ["realistic"],
          settingTags: ["medieval", "modern"],
          category: "Fortress",
        }),
      ]),
      controls: {
        narva: expect.arrayContaining([
          expect.objectContaining({
            key: "state",
            default: "damaged",
            only: ["narva-apartment-damaged"],
          }),
          expect.objectContaining({ key: "finish", group: "Materials" }),
        ]),
      },
    });
  });

  it("matches 40 m ramp, bridge, and road sockets after overrides", async () => {
    const out = await makeTempDir("tn-narva-seams");
    const [ramp] = await bakeNarva({
      module: "narva-road-ramp",
      width: 8.6,
      height: 6,
      finish: "solid",
      out,
    });
    const [bridge] = await bakeNarva({
      module: "narva-bridge-pier",
      width: 8.6,
      height: 6,
      finish: "solid",
      out,
    });
    const [street] = await bakeNarva({
      module: "narva-road-straight",
      width: 8.6,
      finish: "solid",
      out,
    });
    if (!ramp || !bridge || !street) throw new Error("Missing transport piece");
    const [rampGlb, bridgeGlb, streetGlb] = await Promise.all([
      glb(ramp.path),
      glb(bridge.path),
      glb(street.path),
    ]);
    expect(position(rampGlb, "road-north")).toEqual([0, 6, 20]);
    expect(position(rampGlb, "road-south")).toEqual([0, 0, -20]);
    expect(position(bridgeGlb, "road-south")).toEqual([0, 6, -20]);
    expect(position(bridgeGlb, "road-north")).toEqual([0, 6, 20]);
    expect(position(streetGlb, "road-south")).toEqual([0, 0, -20]);
    expect(socket(bridgeGlb, "narva-bridge-pier")?.extras?.dimensions).toEqual({
      width: 8.6,
      height: 6,
    });
  });

  it("keeps slots, anchors and geometry stable across a finish override", async () => {
    const out = await makeTempDir("tn-narva-finishes");
    const options = { module: "narva-balcony", width: 4, out } as const;
    const [stock] = await bakeNarva(options);
    const [retinted] = await bakeNarva({
      ...options,
      materials: { paint: { color: "#617b78", roughness: 0.59 } },
    });
    const [solid] = await bakeNarva({ ...options, finish: "solid" });
    if (!stock || !retinted || !solid) throw new Error("Missing material bake");
    expect(new Set([stock.path, retinted.path, solid.path]).size).toBe(3);
    expect(retinted.bounds).toEqual(stock.bounds);
    expect(retinted.materialSlots).toEqual(stock.materialSlots);
    const [a, b, c] = await Promise.all([glb(stock.path), glb(retinted.path), glb(solid.path)]);
    expect(position(a, "wall-right")).toEqual([2, 0, 0]);
    expect(b.nodes).toEqual(a.nodes);
    expect(b.accessors).toEqual(a.accessors);
    expect(b.materials.find(({ name }) => name === "paint")).not.toEqual(
      a.materials.find(({ name }) => name === "paint"),
    );
    expect(a.images?.length).toBeGreaterThan(0);
    expect(a.images?.every((image) => image.mimeType === "image/webp" && !image.uri)).toBe(true);
    expect(c.images ?? []).toHaveLength(0);
  });

  it("does not count a bake's own event-loop stall as gateway time", async () => {
    const timeout = narvaNetworkTimeout(200, 20);
    const blockedUntil = performance.now() + 400;
    while (performance.now() < blockedUntil) {
      // A synchronous bake step: the socket cannot be read, so this is not network time.
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(timeout.signal.aborted).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(timeout.signal.reason).toMatchObject({ name: "TimeoutError" });
  });

  it("assembles customs and commercial lots beside connected district roads", async () => {
    const out = await makeTempDir("tn-narva-assembly");
    const [district] = await bakeNarva({
      module: "narva-riverside-district",
      finish: "solid",
      out,
    });
    if (!district) throw new Error("Missing district assembly");
    const model = await glb(district.path);
    expect(position(model, "narva-customs-plaza")).toEqual([93, 5, 0]);
    expect(position(model, "fortress-hill")).toEqual([-112, 5, 70]);
    expect(
      model.nodes.filter((node) => node.name === "narva-apartment").length,
    ).toBeGreaterThanOrEqual(10);
    expect(position(model, "narva-fuel-canopy")).toEqual([-100, 5, -95]);
    expect(socket(model, "narva-riverside-district")?.extras?.tileMetres).toBe(40);
  }, 180_000);

  it("uses equal texture density on every slope of a rectangular tower roof", () => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    landmark(mesh, { width: 14, depth: 10, height: 26, floors: 1 }, "keep", "intact");
    const roof = add.mock.calls.find(([slot]) => slot === "tile");
    if (!roof) throw new Error("Missing tower roof");
    const [, geometry, metres = 1] = roof;
    const vertices = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    expect(vertices.count).toBe(18);
    for (let i = 0; i < vertices.count; i += 3) {
      for (const [from, to] of [
        [i, i + 1],
        [i + 1, i + 2],
        [i + 2, i],
      ] as const) {
        const length = Math.hypot(
          vertices.getX(to) - vertices.getX(from),
          vertices.getY(to) - vertices.getY(from),
          vertices.getZ(to) - vertices.getZ(from),
        );
        const uvLength = Math.hypot(uv.getX(to) - uv.getX(from), uv.getY(to) - uv.getY(from));
        expect(uvLength * metres).toBeCloseTo(length, 4);
      }
    }
  });

  it("rejects controls that cannot affect the model and invalid values", async () => {
    const out = await makeTempDir("tn-narva-validation");
    await expect(bakeNarva({ module: "narva-apartment", floors: 5.5, out })).rejects.toThrow(
      "floors",
    );
    await expect(bakeNarva({ module: "narva-river", floors: 5, out })).rejects.toThrow(
      "does not apply",
    );
    await expect(bakeNarva({ module: "narva-river", state: "ruined", out })).rejects.toThrow(
      "state",
    );
  });
});
