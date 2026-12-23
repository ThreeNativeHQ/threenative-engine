import { createAssetLoader } from "@threenative/core";
import { WorldCells } from "@threenative/core/world";
import { BoxGeometry, type Material, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { expect, it, vi } from "vitest";
import type { IPlacement } from "../src/core/types.js";
import {
  type IPropBucketEntry,
  compilePropBuckets,
  deferFarProps,
  propPackageFiles,
} from "../src/package/prop-package.js";
import { loadPropPackage, propCounts, streamProps } from "../src/runtime/prop-world.js";

const SPAWN: [number, number] = [-200, 0];

/** `count` grass records on a line from x = -200 to x = 200, all with a 40 m reach. */
function meadow(count: number): IPropBucketEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    bucket: "local:false",
    key: "grass:0",
    placement: {
      alignToNormal: false,
      asset: "grass",
      id: `grass:${index}`,
      layer: "grass",
      normal: [0, 1, 0],
      position: [-200 + (400 * index) / count, 0, 0],
      rotation: 0,
      scale: 1,
    } as IPlacement,
    reach: 40,
  }));
}

it("defers only records beyond their reach and the walking margin, and only in bulk", () => {
  const split = deferFarProps(meadow(50_000), SPAWN);
  for (const entry of split)
    expect(entry.later === true).toBe(entry.placement.position[0] - SPAWN[0] > 40 + 64);
  expect(new Set(split.map((entry) => entry.bucket))).toEqual(
    new Set(["local:false", "later:local:false"]),
  );
  // 7,400 far records are 0.2 MB: the bucket stays whole.
  expect(deferFarProps(meadow(10_000), SPAWN).some((entry) => entry.later)).toBe(false);
  // A record with no draw limit is visible from everywhere.
  const endless = meadow(50_000).map((entry) => ({ ...entry, reach: Number.POSITIVE_INFINITY }));
  expect(deferFarProps(endless, SPAWN).some((entry) => entry.later)).toBe(false);
});

async function meadowWorld(
  run: (
    streamed: NonNullable<Awaited<ReturnType<typeof streamProps>>>,
    fetched: readonly string[],
  ) => Promise<void>,
): Promise<void> {
  const entries = meadow(400).map((entry, index) =>
    index < 100 ? entry : { ...entry, bucket: "later:local:false", later: true },
  );
  const { files, manifest } = propPackageFiles(compilePropBuckets(entries), "test");
  const fetched: string[] = [];
  const assets = createAssetLoader();
  vi.spyOn(assets, "resolve").mockImplementation(async (path) => [`http://kit/${path}`]);
  vi.stubGlobal("fetch", async (url: string) => {
    const name = String(url).split("/").at(-1) as string;
    fetched.push(name);
    return new Response((name === "test.props.json" ? manifest : files[name]) as BodyInit);
  });
  const material = new MeshBasicMaterial({ alphaTest: 0.5 });
  try {
    const pkg = await loadPropPackage(assets, "test");
    expect(fetched.filter((name) => name.includes("later"))).toEqual([]);
    expect(propCounts(pkg, ["grass"])).toEqual({ grass: 400 });
    const streamed = await streamProps({
      assetNames: ["grass"],
      bucketOf: () => ({ kind: "local", name: "local:false", shadows: false }),
      follow: { position: new Vector3(...[SPAWN[0], 0, 0]) },
      gateAsset: "spruce",
      gateFarDistance: 100,
      groundAt: () => ({ height: 3, offset: 0 }),
      groundRules: {} as never,
      lodFar: 100,
      lodHysteresis: 0,
      lodOf: () => [10, 20],
      materials: { grass: material },
      package: pkg,
      parts: new Map([
        ["grass:0", [{ geometry: new BoxGeometry(), material, role: "grass", variant: 0 }]],
      ]),
      reachOf: () => 40,
      shadowsOf: () => false,
      size: 512,
      surface: material,
      variantOf: () => 0,
      whileCurrent: () => true,
    });
    if (!streamed) throw new Error("cancelled");
    await run(streamed, fetched);
    streamed.dispose();
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
}

it("fetches a later bucket only when asked, then streams it into the same report", async () => {
  let added: readonly { readonly released: boolean }[] = [];
  await meadowWorld(async (streamed, fetched) => {
    expect(streamed.byId.size).toBe(100);
    const later = await streamed.streamLater();
    expect(fetched.filter((name) => name.includes("later"))).toHaveLength(3);
    expect(later.worlds).toHaveLength(1);
    expect(later.instances).toHaveLength(300);
    expect(streamed.worlds).toHaveLength(2);
    expect(streamed.byId.size).toBe(400);
    expect(streamed.worlds.every((world) => !world.released)).toBe(true);
    // Once: a second call adds nothing.
    expect((await streamed.streamLater()).worlds).toHaveLength(0);
    added = later.worlds;
  });
  expect(added.map((world) => world.released)).toEqual([true]);
});

it("keeps the world the player stands in when a later bucket fails", async () => {
  await meadowWorld(async (streamed) => {
    vi.spyOn(WorldCells, "load").mockRejectedValue(new Error("lost"));
    await expect(streamed.streamLater()).rejects.toThrow("lost");
    expect(streamed.worlds).toHaveLength(1);
    expect(streamed.worlds[0]?.released).toBe(false);
  });
});

// Late grass that shared the spawn half's surface drew hard-edged and brighter: the renderer had
// already converted the spawn half's copies at warm-up (PRD-1027).
it("gives the late half its own cutout surfaces, so a game can match the warmed-up half", async () => {
  const load = vi.spyOn(WorldCells, "load");
  await meadowWorld(async (streamed) => {
    const { cutouts } = await streamed.streamLater();
    const drawn = await Promise.all(
      load.mock.calls.map(async ([init]) => {
        let found: unknown;
        (await init.loadModel?.("grass:0/0.glb"))?.traverse((node) => {
          if (node instanceof Mesh) found = node.material;
        });
        return found as Material;
      }),
    );
    expect(cutouts).toHaveLength(1);
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toBe(cutouts[0]);
    expect(drawn[0]).not.toBe(cutouts[0]);
    expect(cutouts[0]?.alphaTest).toBe(0.5);
    if (cutouts[0]) cutouts[0].alphaToCoverage = true;
    expect(drawn[0]?.alphaToCoverage).toBe(false);
  });
});
