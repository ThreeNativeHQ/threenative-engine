import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import { describe, expect, it } from "vitest";
import { OPS_COOK_PATH, uploadCooks } from "../lib/cook-model.js";
import {
  assertValidSelfContainedGlb,
  assetLibraryCatalog,
  bakeDescriptorBytes,
} from "../seed-cf-asset-library.js";

import {
  OPS_PATH,
  bakeWolfData,
  seeds,
  upload,
  validGlb,
  wolfGlb,
} from "../seed-cf-procedural-catalog.js";

function terraceCornerFaces(document: Document) {
  const require = createRequire(
    new URL("../../packages/procedural-environment/package.json", import.meta.url),
  );
  const { Matrix4, Ray, Vector3 } = require("three");
  const ray = new Ray(new Vector3(12.2, 2.2, 11.45), new Vector3(0, 0, -1));
  const hit = new Vector3();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const element: number[] = [];
  let faces = 0;
  for (const node of document.getRoot().listNodes()) {
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      if (primitive.getMaterial()?.getName() !== "plaster") continue;
      const positions = primitive.getAttribute("POSITION");
      const indices = primitive.getIndices();
      if (!positions) throw new Error("Missing plaster geometry");
      const vertex = (i: number) => positions.getElement(indices?.getScalar(i) ?? i, element);
      for (let i = 0; i < (indices ?? positions).getCount(); i += 3) {
        a.fromArray(vertex(i)).applyMatrix4(matrix);
        b.fromArray(vertex(i + 1)).applyMatrix4(matrix);
        c.fromArray(vertex(i + 2)).applyMatrix4(matrix);
        if (ray.intersectTriangle(a, b, c, true, hit) && Math.abs(hit.z - 11) < 0.01) faces++;
      }
    }
  }
  return faces;
}

/** PRD-120 (Studio) AC-4 & Asset Library extension. Bakes the wolf, keeps the floor props, validates
 * every Asset Library descriptor, and proves representative GLBs
 * export self-contained under 25 MB. */
describe("seed-cf-procedural-catalog", () => {
  it("retains CC-BY attribution licensing for Narva donors and their district", async () => {
    const catalog = await assetLibraryCatalog();
    for (const id of ["narva-car-wreck", "narva-truck-wreck", "narva-riverside-district"]) {
      expect(catalog.find((item) => item.id === id)?.license).toBe("CC-BY-4.0");
    }
    expect(catalog.find((item) => item.id === "narva-tracked-wreck")?.license).toBe("MIT");
    expect(catalog.find((item) => item.id === "narva-customs-plaza")?.license).toBe("MIT");
    expect(catalog.find((item) => item.id === "ground-cobbles")?.license).toBe("Apache-2.0");
  });

  it("bakes the wolf into a skinned GLB with one joint per bone", async () => {
    const data = await bakeWolfData("crowd");
    const bytes = wolfGlb(data);
    expect(validGlb(bytes)).toBe(true);
    const document = await new NodeIO().readBinary(bytes);
    const root = document.getRoot();
    const [skin] = root.listSkins();
    expect(skin?.listJoints().map((joint) => joint.getName())).toEqual(
      data.bones.map((bone) => bone.name),
    );
    const primitive = root.listMeshes()[0]?.listPrimitives()[0];
    expect(primitive?.getAttribute("POSITION")?.getCount()).toBe(data.nV);
    expect(primitive?.getAttribute("JOINTS_0")?.getCount()).toBe(data.nV);
    expect(primitive?.getAttribute("WEIGHTS_0")?.getCount()).toBe(data.nV);
    expect(primitive?.getIndices()?.getCount()).toBe(data.index.length);
    const colors = primitive?.getAttribute("COLOR_0")?.getArray() ?? [];
    expect(Math.max(...colors)).toBeLessThanOrEqual(1);
  });

  it("validates every seed and uploads one with the operator token and its picture", async () => {
    const all = await seeds();
    expect(all.map((seed) => seed.slug)).toEqual(
      expect.arrayContaining(["wolf-grey", "floor-fern-0", "floor-log-1"]),
    );
    expect(all.every((seed) => validGlb(seed.bytes))).toBe(true);
    const sent: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
    const fake = (async (url: URL, init: RequestInit) => {
      sent.push({
        auth: new Headers(init.headers).get("authorization"),
        body: JSON.parse(String(init.body)) as Record<string, unknown>,
        url: String(url),
      });
      return Response.json({ id: "id-1", updated: false });
    }) as unknown as typeof fetch;
    const fern = all.find((seed) => seed.slug === "floor-fern-0");
    if (fern === undefined) throw new Error("no fern seed");
    await upload(
      { ...fern, author: "maxliebscher", license: "MIT", previewBase64: "cG5n" },
      "http://127.0.0.1:8787",
      "ops",
      fake,
    );
    expect(sent.pop()?.body).toMatchObject({ author: "maxliebscher", license: "MIT" });
    // PRD-150: the row keeps the picture the seeder drew, base64, beside the model.
    expect(
      await upload({ ...fern, previewBase64: "cG5n" }, "http://127.0.0.1:8787", "ops", fake),
    ).toEqual({
      id: "id-1",
      updated: false,
    });
    expect(sent[0]).toMatchObject({
      auth: "Bearer ops",
      body: {
        license: "CC0-1.0",
        origin: "procedural",
        previewBase64: "cG5n",
        slug: "floor-fern-0",
        type: "model",
      },
      url: `http://127.0.0.1:8787${OPS_PATH}`,
    });
    expect(Buffer.from(String(sent[0]?.body.glbBase64), "base64")).toEqual(Buffer.from(fern.bytes));
  });

  it("stores a model's cooked entries first, because the route refuses a model without one", async () => {
    const document = new Document();
    const position = document
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(document.createBuffer());
    const mesh = document
      .createMesh("tri")
      .addPrimitive(document.createPrimitive().setAttribute("POSITION", position));
    document.createScene().addChild(document.createNode("tri").setMesh(mesh));
    const bytes = await new NodeIO().writeBinary(document);
    const sent: { url: string; body: { files: object; metadata: Record<string, unknown> } }[] = [];
    const fake = (async (url: URL, init: RequestInit) => {
      sent.push({ body: JSON.parse(String(init.body)), url: String(url) });
      return Response.json({ stored: true });
    }) as unknown as typeof fetch;
    const stored = await uploadCooks("tri", bytes, "http://127.0.0.1:8787", "ops", fake);
    expect(stored).toBeGreaterThan(0);
    expect(sent).toHaveLength(stored);
    for (const { body, url } of sent) {
      expect(url).toBe(`http://127.0.0.1:8787${OPS_COOK_PATH}`);
      expect(body.metadata).toMatchObject({
        logical: "models/tri.glb",
        rawHash: createHash("sha256").update(bytes).digest("hex"),
      });
      expect(Object.keys(body.files)).toEqual(Object.keys(body.metadata.files as object));
    }
    const refuse = (async () => new Response("no", { status: 422 })) as unknown as typeof fetch;
    await expect(uploadCooks("tri", bytes, "http://127.0.0.1:8787", "ops", refuse)).rejects.toThrow(
      "tri cook: 422 no",
    );
  }, 60_000);

  it("produces unique valid slugs, prompts, and tags across wolf, floor, and every Asset Library item", async () => {
    const core = await seeds();
    const lib = await assetLibraryCatalog();
    expect(lib.filter(({ kind }) => kind === "narva")).toHaveLength(76);
    // 500 before PRD-1025 added 6 fungi and 14 trees out of leaf, 520 before the 5 meadow plants,
    // 525 before the 40 SeedThree plants, 565 before the 80 grounds.
    expect(lib.filter(({ kind }) => kind !== "narva")).toHaveLength(645);

    const combined = [
      ...core.map((s) => ({
        license: s.license ?? "CC0-1.0",
        prompt: s.prompt,
        slug: s.slug,
        tags: s.tags,
      })),
      ...lib.map((item) => ({
        license: item.license,
        prompt: item.prompt,
        slug: item.slug,
        tags: item.tags,
      })),
    ];
    const slugRe = /^[a-z0-9][a-z0-9-]{0,63}$/u;
    const seen = new Set<string>();
    for (const row of combined) {
      expect(row.slug).toMatch(slugRe);
      expect(seen.has(row.slug)).toBe(false);
      seen.add(row.slug);
      expect(row.prompt.length).toBeGreaterThanOrEqual(1);
      expect(row.prompt.length).toBeLessThanOrEqual(600);
      expect(row.tags.length).toBeLessThanOrEqual(200);
      expect(row.license.length).toBeGreaterThan(0);
    }
  });

  it("names the meadow plants with the words people search, and the node that draws many", async () => {
    const rows = (await assetLibraryCatalog()).filter(({ kind }) => kind === "meadow");
    expect(rows).toHaveLength(5);
    for (const { name, prompt, tags } of rows) {
      const word = /oak|ash/iu.test(name) ? "tree" : "bush";
      expect(name.toLowerCase()).toContain(word);
      expect(tags.split(" ")).toContain(word);
      expect(prompt).toContain("LeafFoliage3D");
    }
    const hedges = rows.filter(({ tags }) => tags.split(" ").includes("hedge"));
    expect(hedges).toHaveLength(3);
  });

  it("publishes dead, burnt and winter trees as rows of their own, with the donor's notice", async () => {
    const lib = await assetLibraryCatalog();
    const states = lib.filter(({ condition }) => condition !== undefined);
    expect(states.map(({ slug }) => slug)).toContain("tree-oak-dead");
    expect(states).toHaveLength(14);
    const [dead, living] = ["tree-oak-dead", "tree-oak"].map((slug) =>
      lib.find((item) => item.slug === slug),
    );
    if (!dead || !living) throw new Error("The oak rows are missing from the seeder");
    expect(dead.prompt).toContain("standing dead tree");
    expect(dead.tags).toContain("dead");
    const bytes = Buffer.from(await bakeDescriptorBytes(dead));
    expect(bytes.equals(Buffer.from(await bakeDescriptorBytes(living)))).toBe(false);
    const fungus = lib.find((item) => item.slug === "cover-flyagaric");
    if (!fungus) throw new Error("The fly agaric row is missing from the seeder");
    for (const glb of [bytes, Buffer.from(await bakeDescriptorBytes(fungus))]) {
      const { asset } = JSON.parse(
        glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"),
      ) as { asset: { copyright: string; extras?: Record<string, string> } };
      expect(asset.copyright).toContain("SamG-Coder and contributors");
      expect(asset.extras?.licenseText).toContain("Permission is hereby granted, free of charge");
      expect(asset.extras?.revision).toBe("2bb8c3a6348533b3d3d4b739ebeff6338530f264");
    }
  });

  it("cooks a Narva module even below the normal compression threshold", async () => {
    const item = (await assetLibraryCatalog()).find(({ slug }) => slug === "narva-road-bend");
    if (!item) throw new Error("Narva road bend is missing from the seeder");
    const bytes = await bakeDescriptorBytes(item);
    await MeshoptDecoder.ready;
    const document = await new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
      .readBinary(bytes);
    expect(
      document
        .getRoot()
        .listExtensionsUsed()
        .map(({ extensionName }) => extensionName),
    ).toContain("EXT_meshopt_compression");
  });

  it("ships compressed cargo modules with WebP scans and named anchors", async () => {
    const item = (await assetLibraryCatalog()).find(({ slug }) => slug === "cargo-ship-catwalk");
    if (!item) throw new Error("Cargo ship catwalk is missing from the seeder");
    const bytes = await bakeDescriptorBytes(item);
    await MeshoptDecoder.ready;
    const document = await new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
      .readBinary(bytes);
    const root = document.getRoot();
    expect(root.listExtensionsRequired().map((extension) => extension.extensionName)).toContain(
      "EXT_meshopt_compression",
    );
    const front = root.listNodes().find((node) => node.getName() === "snap-front");
    expect(front?.getTranslation()).toEqual([0, 0, 5]);
    expect(root.listTextures().map((texture) => texture.getMimeType())).toEqual(
      Array.from({ length: 4 }, () => "image/webp"),
    );
  });

  it("packages Sandstone Market as a single textured scene", { timeout: 60_000 }, async () => {
    const item = (await assetLibraryCatalog()).find(
      ({ slug }) => slug === "desert-courtyard-scene",
    );
    if (!item) throw new Error("Sandstone Market is missing from the seeder");
    expect(item.prompt).toMatch(/^Sandstone Market \(Scenes; desert-courtyard;/u);
    const bytes = await bakeDescriptorBytes(item);
    assertValidSelfContainedGlb(item.slug, bytes);
    await MeshoptDecoder.ready;
    const document = await new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
      .readBinary(bytes);
    const root = document.getRoot();
    expect(root.listScenes().map((scene) => scene.getName())).toEqual([item.slug]);
    const [scene] = root.listScenes();
    if (!scene) throw new Error("Missing Sandstone Market scene");
    const { min, max } = getBounds(scene);
    for (const axis of [0, 2] as const) {
      expect(min[axis]).toBeGreaterThan(-32.15);
      expect(max[axis]).toBeLessThan(32.15);
      expect(max[axis] - min[axis]).toBeGreaterThanOrEqual(63.9);
    }
    expect(terraceCornerFaces(document)).toBe(1);
    const meshes = root.listNodes().flatMap((node) => node.getMesh() ?? []);
    expect(meshes.length).toBeGreaterThan(new Set(meshes).size);
    const materials = new Set(root.listMaterials().map((material) => material.getName()));
    for (const slot of [
      "bark",
      "canvas",
      "clay",
      "dust",
      "foliage",
      "foam",
      "fruit",
      "glass",
      "grout",
      "iron",
      "masonry",
      "paint",
      "paving",
      "plaster",
      "rock",
      "sandstone",
      "tile",
      "tile-trim",
      "tread",
      "trim",
      "water",
      "wicker",
      "wood",
    ]) {
      expect(materials.has(slot), slot).toBe(true);
    }
    expect(root.listTextures().length).toBeGreaterThan(12);
  });

  it(
    "bakes representative Asset Library items across bakeable kits into self-contained GLBs",
    { timeout: 60_000 },
    async () => {
      const lib = await assetLibraryCatalog();
      const samples = [
        "tree-oak",
        "rock-boulder",
        "city-cross",
        "station-floor",
        "workshop-workbench",
        "tavern-table",
      ];
      for (const slug of samples) {
        const item = lib.find((entry) => entry.slug === slug);
        expect(item).toBeDefined();
        if (!item) continue;
        const bytes = await bakeDescriptorBytes(item);
        expect(validGlb(bytes)).toBe(true);
        expect(() => assertValidSelfContainedGlb(slug, bytes)).not.toThrow();
      }
    },
  );

  it(
    "exports and compresses representative runtime kits (stylized water/sky, dungeon, village, toybox) under 25 MB",
    { timeout: 60_000 },
    async () => {
      const lib = await assetLibraryCatalog();
      const sampleSlugs = [
        "stylized-water",
        "stylized-sky-dome",
        "dungeon-courtyard",
        lib.find((entry) => entry.kind === "village")?.slug ?? "",
        lib.find((entry) => entry.kind === "toybox")?.slug ?? "",
      ];
      for (const slug of sampleSlugs) {
        const item = lib.find((entry) => entry.slug === slug);
        expect(item).toBeDefined();
        if (!item) continue;
        const bytes = await bakeDescriptorBytes(item);
        expect(validGlb(bytes)).toBe(true);
        expect(() => assertValidSelfContainedGlb(slug, bytes)).not.toThrow();
      }
    },
  );
});
