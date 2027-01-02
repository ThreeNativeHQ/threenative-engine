import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { gzipSync } from "node:zlib";
import validator from "gltf-validator";
import sharp from "sharp";
import { Box3, type BufferAttribute, type BufferGeometry, type Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { proceduralEnvironmentSource } from "../src/asset-library.js";
import {
  bakeSeedThree,
  environmentElements,
  seedThreeAssetsAvailable,
  seedThreeControls,
  seedThreeElements,
  seedThreeKind,
  seedThreeMaterialSlots,
  seedThreeSpecies,
} from "../src/index.js";
import {
  loadSeedThreeModel,
  openSeedThreeAssets,
  requireSeedThreeAssets,
  seedThreeAssetPlan,
  seedThreeSharedBundleUrl,
  seedThreeWithheldAssets,
} from "../src/seedthree-assets.js";
import { seedThreeCatalogControls } from "../src/seedthree.js";
import { SPECIES } from "../vendor/seedthree/bake-api.js";
import { makeSeedThreeFixture } from "./seedthree-fixture.js";

// Loose GLB JSON view for assertions; JSON.parse supplies the recursive shape.
type Json = ReturnType<typeof JSON.parse>;

function parseGlb(bytes: Uint8Array): { json: Json; bin: Buffer } {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB");
  const jsonLength = buffer.readUInt32LE(12);
  const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString("utf8")) as Json;
  const binLength = buffer.readUInt32LE(20 + jsonLength);
  const bin = buffer.subarray(28 + jsonLength, 28 + jsonLength + binLength);
  return { json, bin };
}

async function readGlb(file: string): Promise<{ bytes: Buffer; json: Json; bin: Buffer }> {
  const bytes = await readFile(file);
  return { bytes, ...parseGlb(bytes) };
}

function textureSource(json: Json, textureIndex: number): number {
  const texture = json.textures?.[textureIndex];
  if (!texture) throw new Error(`missing texture ${textureIndex}`);
  const source =
    texture.source ?? (texture.extensions as Json | undefined)?.EXT_texture_webp?.source;
  if (typeof source !== "number") throw new Error(`texture ${textureIndex} has no source`);
  return source;
}

/** The first mesh of a material slot, as GLTFLoader hands it to a game. */
async function meshOf(bytes: Buffer, slot: string): Promise<Mesh> {
  const scope = globalThis as { self?: unknown };
  scope.self ??= globalThis;
  const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const gltf = await new GLTFLoader().parseAsync(body as ArrayBuffer, "");
  warnings.mockRestore();
  let found: Mesh | undefined;
  gltf.scene.traverse((node) => {
    const mesh = node as Mesh;
    if (mesh.isMesh && (mesh.material as Json).userData?.materialSlot === slot) found ??= mesh;
  });
  if (!found) throw new Error(`no ${slot} mesh`);
  return found;
}

/** Triangles without a twin of the opposite winding over the same vertices. */
function oneSidedTriangles({ index }: BufferGeometry): number {
  if (!index?.count) throw new Error("no indexed triangles");
  const key = (i: number, j: number, k: number) =>
    i < j && i < k ? `${i},${j},${k}` : j < k ? `${j},${k},${i}` : `${k},${i},${j}`;
  const corners = (i: number) => [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
  const windings = new Set<string>();
  for (let i = 0; i < index.count; i += 3) windings.add(key(...corners(i)));
  let single = 0;
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = corners(i);
    if (!windings.has(key(a, c, b))) single++;
  }
  return single;
}

async function imagePixels(
  json: Json,
  bin: Buffer,
  textureIndex: number,
): Promise<{ data: Buffer; width: number; height: number }> {
  const source = textureSource(json, textureIndex);
  const image = json.images?.[source];
  const view = json.bufferViews?.[image?.bufferView];
  if (!view) throw new Error(`missing image ${source}`);
  const start = view.byteOffset ?? 0;
  const decoded = await sharp(bin.subarray(start, start + view.byteLength))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: decoded.data, width: decoded.info.width, height: decoded.info.height };
}

function at<T>(items: readonly T[] | undefined, index: number): T {
  const item = items?.[index];
  if (item === undefined) throw new Error(`missing test item ${index}`);
  return item;
}

function need<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) throw new Error(`missing test map key ${String(key)}`);
  return value;
}

function materialFor(json: Json, slot: string): Json {
  const material = (json.materials ?? []).find(
    (candidate: Json) => candidate.extras?.materialSlot === slot,
  );
  if (!material) throw new Error(`missing material slot ${slot}`);
  return material;
}

async function validate(bytes: Uint8Array): Promise<void> {
  const report = await validator.validateBytes(new Uint8Array(bytes));
  expect(report.issues.numErrors).toBe(0);
  const codes = report.issues.messages.map((message) => message.code);
  expect(codes).not.toContain("ACCESSOR_NON_CLAMPED");
  expect(codes).not.toContain("ACCESSOR_VECTOR3_NON_UNIT");
}

describe("SeedThree metadata, controls and asset plan", () => {
  it("lists every pinned species with stable slots, idiomatic biomes and withheld fruit flags", () => {
    const species = seedThreeSpecies();
    expect(species).toHaveLength(40);
    expect(new Set(species.map((entry) => entry.id)).size).toBe(40);
    expect(new Set(species.map((entry) => entry.key)).size).toBe(40);
    for (const entry of species) {
      expect(entry.id).toBe(
        `seedthree-${entry.key.replace(/([a-z0-9])([A-Z])/gu, "$1-$2").toLowerCase()}`,
      );
      expect(entry.generator.length).toBeGreaterThan(0);
      expect(entry.biomes.length).toBeGreaterThan(0);
      expect(entry.bake).toContain("bakeSeedThree(");
      expect(entry.category).toMatch(/^SeedThree /u);
    }
    const byKey = new Map(species.map((entry) => [entry.key, entry]));
    expect(byKey.get("whiteOak")?.materialSlots).toEqual(["bark", "leaves"]);
    expect(byKey.get("englishOak")?.materialSlots).toEqual(["bark", "leaves", "fruit"]);
    expect(byKey.get("apple")?.fruitWithheld).toBe(true);
    expect(byKey.get("apple")?.materialSlots).toEqual(["bark", "leaves"]);
    expect(byKey.get("cherry")?.fruitWithheld).toBe(true);
    expect(byKey.get("pawpaw")?.materialSlots).toEqual(["bark", "leaves", "fruit"]);
    expect(byKey.get("datePalm")?.materialSlots).toEqual(["bark", "leaves", "fruit"]);
    expect(byKey.get("joshuaTree")?.materialSlots).toEqual(["bark", "leaves", "blooms"]);
    expect(byKey.get("saguaro")?.cactus).toBe(true);
    expect(byKey.get("saguaro")?.materialSlots).toEqual(
      expect.arrayContaining(["skin", "cork", "spines", "blooms"]),
    );
    expect(byKey.get("pomegranate")?.fruitInLeafAtlas).toBe(true);
    expect(byKey.get("saguaro")?.biomes).toEqual(["desert"]);
    expect(byKey.get("olive")?.biomes).toEqual(["desert", "mediterranean"]);
    expect(seedThreeMaterialSlots("seedthree-white-oak")).toEqual(["bark", "leaves"]);
    expect(seedThreeMaterialSlots("apple")).not.toContain("fruit");
    expect(Object.keys(seedThreeWithheldAssets).sort()).toEqual([
      "fruits/apple.glb",
      "fruits/cherry_pair.glb",
    ]);
    for (const reason of Object.values(seedThreeWithheldAssets))
      expect(reason).toContain("AI-generated");
  });

  it("exposes Asset Library elements without adding them to environmentElements", () => {
    const elements = seedThreeElements();
    expect(elements).toHaveLength(40);
    expect(elements.find((entry) => entry.id === "seedthree-apple")?.name).toBe(
      "Cultivated Apple (fruit withheld)",
    );
    expect(elements.find((entry) => entry.id === "seedthree-cherry")?.name).toBe(
      "Sweet Cherry (fruit withheld)",
    );
    expect(elements.every((entry) => entry.kind === seedThreeKind)).toBe(true);
    const environment = environmentElements();
    expect(environment.some((entry) => String(entry.kind) === seedThreeKind)).toBe(false);
    expect(environment.some((entry) => entry.id.startsWith("seedthree-"))).toBe(false);
  });

  it("exposes donor controls and flat Asset Library controls with material aliases", () => {
    const controls = seedThreeControls("seedthree-white-oak");
    expect(controls.species).toBe("whiteOak");
    expect(controls.shape.map((entry) => entry.key)).toContain("height");
    expect(controls.shape.map((entry) => entry.key)).toContain("crownShape");
    expect(controls.global.map((entry) => entry.key)).toContain("leafAlpha");
    expect(controls.global.map((entry) => entry.key)).toContain("showLeaves");
    expect(controls.lod.map((entry) => entry.key)).toContain("meshQuality");
    expect(controls.advanced.length).toBeGreaterThan(0);
    const catalog = seedThreeCatalogControls()[seedThreeKind];
    if (!catalog) throw new Error("missing SeedThree catalog controls");
    const whiteOak = catalog.filter((entry) => entry.only?.includes("seedthree-white-oak"));
    expect(whiteOak.map((entry) => entry.key)).toEqual(
      expect.arrayContaining([
        "height",
        "crownShape",
        "leafAlpha",
        "showLeaves",
        "barkColor",
        "barkRoughness",
        "leafColor",
        "leafRoughness",
        "meshQuality",
        "lod1Dist",
        "lod2Dist",
      ]),
    );
    expect(whiteOak.find((entry) => entry.key === "height")).toMatchObject({
      type: "range",
      group: "Shape",
    });
    expect(whiteOak.find((entry) => entry.key === "barkColor")).toMatchObject({
      type: "color",
      group: "Materials",
      default: "#ffffff",
    });
    expect(whiteOak.some((entry) => entry.key === "barkFlat")).toBe(false);
    const pawpaw = catalog.filter((entry) => entry.only?.includes("seedthree-pawpaw"));
    expect(pawpaw.find((entry) => entry.key === "fruit")).toMatchObject({
      type: "select",
      options: ["Off", "On"],
    });
    const apple = catalog.filter((entry) => entry.only?.includes("seedthree-apple"));
    expect(apple.some((entry) => entry.key === "fruitColor")).toBe(false);
    expect(() => seedThreeControls("not-a-plant")).toThrow(/unknown species/u);
  });

  it("plans required, optional and withheld donor assets per species", () => {
    const oak = SPECIES.whiteOak;
    if (!oak) throw new Error("whiteOak species missing");
    const plan = seedThreeAssetPlan(oak);
    const leafBase = oak.leaf.replace(/(_albedo)?\.png$/u, "");
    expect(plan.required).toEqual(
      expect.arrayContaining([
        `bark/${oak.bark}`,
        `bark/${oak.bark.replace(/(_albedo)?\.png$/u, "")}_normal.png`,
        `bark/${oak.bark.replace(/(_albedo)?\.png$/u, "")}_roughness.png`,
        `leaves/${oak.leaf}`,
        `leaves/${leafBase}_normal.png`,
        `leaves/${leafBase}_roughness.png`,
        `leaves/${leafBase}_translucency.png`,
      ]),
    );
    expect(plan.optional).toEqual(
      expect.arrayContaining([
        `leaves/${leafBase}_dry_albedo.png`,
        `leaves/${leafBase}_dryest_albedo.png`,
      ]),
    );
    expect(plan.withheld).toEqual([]);
    const english = SPECIES.englishOak;
    if (!english) throw new Error("englishOak species missing");
    const fruitMesh = english.fruit && "mesh" in english.fruit ? english.fruit.mesh : null;
    if (!fruitMesh) throw new Error("englishOak fruit mesh missing");
    expect(seedThreeAssetPlan(english).required).toContain(`fruits/${fruitMesh}`);
    const appleSpecies = SPECIES.apple;
    if (!appleSpecies) throw new Error("apple species missing");
    const apple = seedThreeAssetPlan(appleSpecies);
    expect(apple.withheld).toEqual([
      {
        rel: "fruits/apple.glb",
        reason: seedThreeWithheldAssets["fruits/apple.glb"],
      },
    ]);
    expect(apple.required.some((rel) => rel.startsWith("fruits/"))).toBe(false);
    expect(() => seedThreeAssetPlan(appleSpecies, { fruit: true })).toThrow(/withheld/u);
    const joshuaSpecies = SPECIES.joshuaTree;
    if (!joshuaSpecies) throw new Error("joshuaTree species missing");
    const joshua = seedThreeAssetPlan(joshuaSpecies);
    const thatch = joshuaSpecies.thatchBark;
    if (!thatch) throw new Error("joshuaTree thatch missing");
    expect(joshua.required).toContain(`bark/${thatch.replace(/(_albedo)?\.png$/u, "")}_normal.png`);
    expect(joshua.optional).toContain(
      `bark/${thatch.replace(/(_albedo)?\.png$/u, "")}_roughness.png`,
    );
    expect(joshua.required.some((rel) => rel.startsWith("fruits/") && rel.endsWith(".glb"))).toBe(
      true,
    );
  });

  it("reads directory and gzipped bundle sources and rejects missing or traversal paths", async () => {
    const root = await makeTempDir("tn-seedthree-reader-");
    const fixture = await makeSeedThreeFixture(root);
    const reader = await openSeedThreeAssets({ assetsDir: fixture });
    expect(reader.provider).toBe(fixture);
    const oakSpecies = SPECIES.whiteOak;
    const joshuaSpecies = SPECIES.joshuaTree;
    if (!oakSpecies || !joshuaSpecies) throw new Error("fixture species missing");
    const whiteOak = seedThreeAssetPlan(oakSpecies);
    expect(await reader.has(whiteOak.required[0] as string)).toBe(true);
    expect(await reader.has("bark/not_here.png")).toBe(false);
    expect(
      (await reader.bytes(whiteOak.required[0] as string)).subarray(0, 4).toString("hex"),
    ).toBe("89504e47");
    await expect(reader.bytes("fruits/apple.glb")).rejects.toThrow(/withheld/u);
    await expect(reader.bytes("../escape.png")).rejects.toThrow(/invalid/u);
    await requireSeedThreeAssets(reader, whiteOak.required);
    await expect(
      requireSeedThreeAssets(reader, seedThreeAssetPlan(joshuaSpecies).required),
    ).rejects.toThrow(/SeedThree assets missing/u);

    const original = await readFile(path.join(fixture, whiteOak.required[0] as string));
    const bundleBytes = gzipSync(
      Buffer.from(
        JSON.stringify({
          files: { "bark/white_oak_albedo.webp": original.toString("base64") },
        }),
      ),
    );
    const bundled = await openSeedThreeAssets({ bundleBytes });
    expect(await bundled.has("assets/bark/white_oak_albedo.png")).toBe(true);
    expect(await bundled.bytes("bark/white_oak_albedo.png")).toEqual(original);
    await expect(bundled.bytes("fruits/apple.glb")).rejects.toThrow(/withheld/u);
    await expect(bundled.bytes("bark/missing.png")).rejects.toThrow(/missing/u);
    await expect(openSeedThreeAssets({ bundleBytes: Buffer.from("not json") })).rejects.toThrow(
      /not valid JSON/u,
    );
    await expect(openSeedThreeAssets({ assetsDir: path.join(root, "nope") })).rejects.toThrow(
      /not found/u,
    );

    const bundleWith = (value: string) =>
      gzipSync(Buffer.from(JSON.stringify({ files: { "bark/white_oak_albedo.webp": value } })));
    const sharedPrefix = "A".repeat(80);
    const firstBundle = await openSeedThreeAssets({
      bundleBytes: bundleWith(`${sharedPrefix}AAAA`),
    });
    const secondBundle = await openSeedThreeAssets({
      bundleBytes: bundleWith(`${sharedPrefix}AAAB`),
    });
    expect(await secondBundle.bytes("bark/white_oak_albedo.png")).not.toEqual(
      await firstBundle.bytes("bark/white_oak_albedo.png"),
    );
  });

  it("reads tightly packed model accessors using element strides", async () => {
    const root = await makeTempDir("tn-seedthree-model-");
    const fixture = await makeSeedThreeFixture(root);
    const reader = await openSeedThreeAssets({ assetsDir: fixture });
    const englishOak = SPECIES.englishOak;
    if (!englishOak) throw new Error("englishOak fixture missing");
    const fruitGlb =
      seedThreeAssetPlan(englishOak).required.find((rel) => rel.endsWith(".glb")) ??
      "fruits/english_oak_acorns.glb";
    const model = await loadSeedThreeModel(reader, fruitGlb);
    let mesh: Mesh | undefined;
    model.scene.traverse((object) => {
      const candidate = object as Mesh;
      if (candidate.isMesh && !mesh) mesh = candidate;
    });
    if (!mesh) throw new Error("synthetic fruit mesh missing");
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox;
    if (!box) throw new Error("synthetic fruit bounds missing");
    expect(box.min.x).toBeCloseTo(-0.05, 5);
    expect(box.min.y).toBeCloseTo(0, 5);
    expect(box.min.z).toBeCloseTo(0, 5);
    expect(box.max.x).toBeCloseTo(0.05, 5);
    expect(box.max.y).toBeCloseTo(0.12, 5);
    expect(box.max.z).toBeCloseTo(0.05, 5);
    expect(mesh.geometry.getAttribute("position").count).toBe(12);
    expect(mesh.geometry.getAttribute("normal").count).toBe(12);
    expect(mesh.geometry.getAttribute("uv").count).toBe(12);
  });
});

describe("SeedThree baking with synthetic donor assets", () => {
  // Three full bakes (two identical, one seeded differently): 14 s on an idle box, past the 60 s
  // hang detector on a loaded runner, so it carries its own budget like the other heavy bakes.
  it(
    "bakes deterministic, seedable, per-LOD GLBs with valid glTF and stable metadata",
    { timeout: 300_000 },
    async () => {
      const root = await makeTempDir("tn-seedthree-synth-");
      const fixture = await makeSeedThreeFixture(root);
      const outA = path.join(root, "a");
      const outB = path.join(root, "b");
      const outC = path.join(root, "c");
      const first = await bakeSeedThree({
        species: "whiteOak",
        seed: 7,
        lods: [0, 1, 2],
        out: outA,
        assetsDir: fixture,
      });
      expect(first.map((entry) => entry.lod)).toEqual([0, 1, 2]);
      expect(first.map((entry) => path.basename(entry.path))).toEqual([
        "seedthree-white-oak-7-lod0.glb",
        "seedthree-white-oak-7-lod1.glb",
        "seedthree-white-oak-7-lod2.glb",
      ]);
      for (const entry of first) {
        expect(entry.species).toBe("whiteOak");
        expect(entry.name).toBe("White Oak");
        expect(entry.generator).toBe("weber-penn");
        expect(entry.materialSlots).toEqual(["bark", "leaves"]);
        expect(entry.triangles).toBeGreaterThan(0);
        expect(entry.bytes).toBeGreaterThan(500);
        expect(entry.warnings).toEqual([]);
        expect(entry.lods).toEqual([entry.lod]);
        expect(entry.bounds.max[1]).toBeGreaterThan(0);
        expect(Math.abs(entry.bounds.min[1])).toBeLessThan(1);
        expect((await readFile(entry.path)).readUInt32LE(0)).toBe(0x46546c67);
      }
      expect(first[0]?.triangles ?? 0).toBeGreaterThan(first[1]?.triangles ?? 0);
      expect(first[1]?.triangles ?? 0).toBeGreaterThan(first[2]?.triangles ?? 0);

      const again = await bakeSeedThree({
        species: "seedthree-white-oak",
        seed: 7,
        lods: [0, 1, 2],
        out: outB,
        assetsDir: fixture,
      });
      for (const [index, entry] of first.entries()) {
        expect(await readFile(at(again, index).path)).toEqual(await readFile(entry.path));
      }

      const differentSeed = await bakeSeedThree({
        species: "whiteOak",
        seed: 8,
        lods: [0],
        out: outC,
        assetsDir: fixture,
      });
      expect(at(differentSeed, 0).path).toMatch(/seedthree-white-oak-8-lod0\.glb$/u);
      expect(at(differentSeed, 0).bytes).not.toBe(at(first, 0).bytes);
      expect(await readFile(at(differentSeed, 0).path)).not.toEqual(
        await readFile(at(first, 0).path),
      );

      const lodZero = await readGlb(at(first, 0).path);
      const json = lodZero.json;
      expect(json.asset.version).toBe("2.0");
      expect(json.extensionsUsed).toEqual(
        expect.arrayContaining(["KHR_materials_diffuse_transmission", "EXT_texture_webp"]),
      );
      expect(json.extensionsRequired).toContain("EXT_texture_webp");
      expect(json.images?.every((image: Json) => image.mimeType === "image/webp")).toBe(true);
      expect(json.asset.extras?.seedthree).toMatchObject({
        species: "whiteOak",
        name: "White Oak",
        generator: "weber-penn",
        seed: 7,
        lod: 0,
        lods: [0],
        materialSlots: ["bark", "leaves"],
        license: expect.stringContaining("MIT"),
        wind: expect.stringContaining("not exported"),
      });
      expect(json.scenes?.[json.scene ?? 0]?.extras?.seedthree).toEqual(
        json.asset.extras.seedthree,
      );
      const bark = materialFor(json, "bark");
      const leaves = materialFor(json, "leaves");
      expect(bark.name).toBe("White_Oak_bark");
      expect(bark.pbrMetallicRoughness).toMatchObject({
        baseColorTexture: { index: expect.any(Number) },
        metallicRoughnessTexture: { index: expect.any(Number) },
      });
      expect(bark.normalTexture).toMatchObject({ index: expect.any(Number) });
      expect(leaves.name).toBe("White_Oak_leaves");
      expect(leaves.alphaMode).toBe("MASK");
      expect(leaves.alphaCutoff).toBe(0.4);
      expect(leaves.doubleSided).toBeUndefined();
      expect(leaves.extensions?.KHR_materials_diffuse_transmission).toBeDefined();
      expect(leaves.extras?.alphaCutoffs?.[0]).toBeCloseTo(0.4, 4);
      const nodeNames = (json.nodes ?? []).map((node: Json) => node.name);
      expect(nodeNames).toContain("White_Oak_LOD0");
      expect(nodeNames).toEqual(expect.arrayContaining([expect.stringContaining("_leaves")]));
      const primitives = (json.meshes ?? []).flatMap((mesh: Json) => mesh.primitives);
      for (const primitive of primitives) {
        expect(primitive.attributes.POSITION).toEqual(expect.any(Number));
        expect(primitive.attributes.NORMAL).toEqual(expect.any(Number));
        expect(primitive.attributes.TEXCOORD_0).toEqual(expect.any(Number));
        expect(Object.keys(primitive.attributes).some((name) => /wind/iu.test(name))).toBe(false);
      }
      await validate(lodZero.bytes);

      const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
      const scope = globalThis as { self?: unknown };
      const previousSelf = scope.self;
      scope.self ??= globalThis;
      try {
        const loader = new GLTFLoader();
        const gltf = await loader.parseAsync(
          lodZero.bytes.buffer.slice(
            lodZero.bytes.byteOffset,
            lodZero.bytes.byteOffset + lodZero.bytes.byteLength,
          ) as ArrayBuffer,
          "",
        );
        expect(gltf.scene.userData.seedthree).toMatchObject({
          species: "whiteOak",
          seed: 7,
        });
        const loadedMaterials: Json[] = [];
        gltf.scene.traverse((object) => {
          const mesh = object as Mesh;
          if (!mesh.isMesh) return;
          loadedMaterials.push(mesh.material);
          expect(mesh.geometry.getAttribute("position").count).toBeGreaterThan(0);
          expect(mesh.geometry.getAttribute("normal").count).toBeGreaterThan(0);
          expect(mesh.geometry.getAttribute("uv").count).toBeGreaterThan(0);
        });
        expect(loadedMaterials.some((material) => material.userData?.materialSlot === "bark")).toBe(
          true,
        );
        const reloadedLeaf = loadedMaterials.find(
          (material) => material.userData?.materialSlot === "leaves",
        );
        expect(reloadedLeaf?.alphaTest).toBeCloseTo(0.4, 4);
        expect(reloadedLeaf?.side).toBe(0);
        expect(reloadedLeaf?.vertexColors).toBe(true);
      } finally {
        warnings.mockRestore();
        if (previousSelf === undefined) Reflect.deleteProperty(scope, "self");
        else scope.self = previousSelf;
      }
    },
  );

  it("lights both faces of a leaf from outside the crown and shades the crown's inside", async () => {
    const root = await makeTempDir("tn-seedthree-crown-");
    const fixture = await makeSeedThreeFixture(root);
    const bakeCrown = async (species: string, options: Record<string, unknown> = {}) => {
      const [entry] = await bakeSeedThree({
        species,
        seed: 7,
        out: path.join(root, "out"),
        assetsDir: fixture,
        ...options,
      });
      if (!entry) throw new Error("missing crown bake");
      return { entry, ...(await readGlb(entry.path)) };
    };
    const oak = await bakeCrown("whiteOak");
    await validate(oak.bytes);
    expect(materialFor(oak.json, "leaves").doubleSided).toBeUndefined();
    // A crown normal can face away from the eye; full edge reflection there turned leaves white.
    expect(
      materialFor(oak.json, "leaves").extensions.KHR_materials_specular.specularFactor,
    ).toBeLessThan(0.5);
    expect(materialFor(oak.json, "bark").extensions?.KHR_materials_specular).toBeUndefined();
    const { geometry } = await meshOf(oak.bytes, "leaves");
    expect(oneSidedTriangles(geometry)).toBe(0);
    const position = geometry.getAttribute("position");
    const shade = geometry.getAttribute("color");
    const centre = new Box3()
      .setFromBufferAttribute(position as BufferAttribute)
      .getCenter(new Vector3());
    const rows = Array.from({ length: position.count }, (_, v) => ({
      away: new Vector3().fromBufferAttribute(position, v).distanceTo(centre),
      shade: shade.getX(v),
    })).sort((a, b) => a.away - b.away);
    const mean = (part: typeof rows) => part.reduce((sum, row) => sum + row.shade, 0) / part.length;
    const tenth = Math.ceil(rows.length / 10);
    expect(mean(rows.slice(0, tenth))).toBeLessThan(mean(rows.slice(-tenth)) - 0.1);
    expect((await meshOf(oak.bytes, "bark")).geometry.getAttribute("color")).toBeDefined();

    const half = await bakeCrown("whiteOak", { crownShade: 0.35 });
    const halfShade = (await meshOf(half.bytes, "leaves")).geometry.getAttribute("color");
    for (const v of [0, position.count >> 1, position.count - 1])
      expect(1 - halfShade.getX(v)).toBeCloseTo((1 - shade.getX(v)) / 2, 1);
    const flat = await bakeCrown("whiteOak", { crownShade: 0 });
    expect(flat.entry.path).not.toBe(oak.entry.path);
    expect((await meshOf(flat.bytes, "leaves")).geometry.getAttribute("color")).toBeUndefined();
    await expect(bakeCrown("whiteOak", { crownShade: 2 })).rejects.toThrow(/crownShade must be/u);
    await expect(bakeCrown("saguaro", { crownShade: 1 })).rejects.toThrow(/no leaf-card crown/u);
  });

  it("exports a donor MSFT_lod chain when lodChain is requested", async () => {
    const root = await makeTempDir("tn-seedthree-chain-");
    const fixture = await makeSeedThreeFixture(root);
    const [entry] = await bakeSeedThree({
      species: "whiteOak",
      seed: 3,
      lods: [0, 2],
      lodChain: true,
      out: root,
      assetsDir: fixture,
    });
    if (!entry) throw new Error("missing chain bake");
    expect(path.basename(entry.path)).toBe("seedthree-white-oak-3-lod0-2.glb");
    expect(entry.lod).toBe(0);
    expect(entry.lods).toEqual([0, 2]);
    const chain = await readGlb(entry.path);
    expect(chain.json.extensionsUsed).toContain("MSFT_lod");
    expect(chain.json.extensionsUsed).toContain("KHR_materials_diffuse_transmission");
    const names = (chain.json.nodes ?? []).map((node: Json) => node.name);
    expect(names).toEqual(expect.arrayContaining(["White_Oak_LOD0", "White_Oak_LOD2"]));
    expect(JSON.stringify(chain.json)).toContain("MSFT_lod");
    await validate(chain.bytes);
  });

  it("applies donor controls, LOD options and material overrides to the exported GLB", async () => {
    const root = await makeTempDir("tn-seedthree-controls-");
    const fixture = await makeSeedThreeFixture(root);
    const base = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "base"),
      assetsDir: fixture,
    });
    const tall = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "tall"),
      assetsDir: fixture,
      controls: { height: 18, crownShape: "Spherical" },
    });
    expect(at(tall, 0).bounds.max[1]).toBeGreaterThan(at(base, 0).bounds.max[1] * 1.3);
    expect(path.basename(at(tall, 0).path)).toMatch(/-c[0-9a-f]{8}-lod0\.glb$/u);
    expect(path.basename(at(tall, 0).path)).not.toBe(path.basename(at(base, 0).path));

    const alpha = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "alpha"),
      assetsDir: fixture,
      leafAlpha: 0.55,
    });
    const alphaDoc = await readGlb(at(alpha, 0).path);
    expect(materialFor(alphaDoc.json, "leaves").alphaCutoff).toBeCloseTo(0.55, 4);
    expect(materialFor(alphaDoc.json, "leaves").extras?.alphaCutoffs?.[0]).toBeCloseTo(0.55, 4);

    const show = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "show"),
      assetsDir: fixture,
      showLeaves: false,
    });
    expect(at(show, 0).materialSlots).toEqual(["bark"]);
    const showDoc = await readGlb(at(show, 0).path);
    expect((showDoc.json.nodes ?? []).some((node: Json) => /_leaves/u.test(node.name))).toBe(false);
    expect(
      (showDoc.json.materials ?? []).some(
        (material: Json) => material.extras?.materialSlot === "leaves",
      ),
    ).toBe(false);

    const lodChanged = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "lod"),
      assetsDir: fixture,
      lod: { lod1Dist: 25 },
    });
    expect(path.basename(at(lodChanged, 0).path)).toMatch(/-c[0-9a-f]{8}-lod0\.glb$/u);
    expect(path.basename(at(lodChanged, 0).path)).not.toBe(path.basename(at(base, 0).path));

    const [overrideMap, normalMap, roughnessMap, metalnessMap] = await Promise.all([
      sharp({ create: { width: 4, height: 4, channels: 4, background: "#1233cc" } })
        .png()
        .toBuffer(),
      sharp({ create: { width: 4, height: 4, channels: 4, background: "#4060c0" } })
        .png()
        .toBuffer(),
      sharp({ create: { width: 4, height: 4, channels: 4, background: "#00cc00" } })
        .png()
        .toBuffer(),
      sharp({ create: { width: 4, height: 4, channels: 4, background: "#0000cc" } })
        .png()
        .toBuffer(),
    ]);
    const overridden = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "override"),
      assetsDir: fixture,
      materials: {
        bark: {
          color: "#ff0000",
          roughness: 0.35,
          metalness: 0.2,
          normalStrength: 0.5,
          map: overrideMap,
          normalMap,
          roughnessMap,
          metalnessMap,
        },
      },
    });
    const overrideDoc = await readGlb(at(overridden, 0).path);
    const overriddenBark = materialFor(overrideDoc.json, "bark");
    expect(overriddenBark.pbrMetallicRoughness.baseColorFactor).toEqual([1, 0, 0, 1]);
    expect(overriddenBark.pbrMetallicRoughness.roughnessFactor).toBeCloseTo(0.35, 4);
    expect(overriddenBark.pbrMetallicRoughness.metallicFactor).toBeCloseTo(0.2, 4);
    expect(overriddenBark.normalTexture.scale).toBeCloseTo(0.5, 4);
    const basePixels = await imagePixels(
      overrideDoc.json,
      overrideDoc.bin,
      overriddenBark.pbrMetallicRoughness.baseColorTexture.index,
    );
    expect(basePixels.data[0]).toBeGreaterThan(5);
    expect(basePixels.data[0]).toBeLessThan(35);
    expect(basePixels.data[1]).toBeGreaterThan(35);
    expect(basePixels.data[1]).toBeLessThan(65);
    expect(basePixels.data[2]).toBeGreaterThan(185);
    const normalPixels = await imagePixels(
      overrideDoc.json,
      overrideDoc.bin,
      overriddenBark.normalTexture.index,
    );
    expect(normalPixels.data[0]).toBeGreaterThan(30);
    expect(normalPixels.data[0]).toBeLessThan(55);
    expect(normalPixels.data[1]).toBeGreaterThan(158);
    expect(normalPixels.data[1]).toBeLessThan(180);
    expect(normalPixels.data[2]).toBeGreaterThan(200);
    const roughPixels = await imagePixels(
      overrideDoc.json,
      overrideDoc.bin,
      overriddenBark.pbrMetallicRoughness.metallicRoughnessTexture.index,
    );
    expect(roughPixels.data[1]).toBeGreaterThan(190);
    expect(roughPixels.data[1]).toBeLessThan(220);
    expect(roughPixels.data[2]).toBeGreaterThan(190);
    expect(roughPixels.data[2]).toBeLessThan(220);

    const cleared = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "clear"),
      assetsDir: fixture,
      materials: {
        bark: { map: null, normalMap: null, roughnessMap: null, metalnessMap: null },
      },
    });
    const clearedDoc = await readGlb(at(cleared, 0).path);
    const clearedBark = materialFor(clearedDoc.json, "bark");
    expect(clearedBark.pbrMetallicRoughness.baseColorTexture).toBeUndefined();
    expect(clearedBark.pbrMetallicRoughness.metallicRoughnessTexture).toBeUndefined();
    expect(clearedBark.normalTexture).toBeUndefined();
    expect(clearedDoc.json.images?.length ?? 0).toBeLessThan(overrideDoc.json.images?.length ?? 0);

    const flat = await bakeSeedThree({
      species: "whiteOak",
      seed: 5,
      lods: [0],
      out: path.join(root, "flat"),
      assetsDir: fixture,
      barkColor: "#00ff00",
      leafRoughness: 0.66,
    });
    const flatDoc = await readGlb(at(flat, 0).path);
    expect(materialFor(flatDoc.json, "bark").pbrMetallicRoughness.baseColorFactor).toEqual([
      0, 1, 0, 1,
    ]);
    expect(materialFor(flatDoc.json, "leaves").pbrMetallicRoughness.roughnessFactor).toBeCloseTo(
      0.66,
      4,
    );
    await expect(
      bakeSeedThree({
        species: "whiteOak",
        seed: 5,
        lods: [0],
        out: path.join(root, "conflict"),
        assetsDir: fixture,
        barkColor: "#00ff00",
        materials: {
          bark: {
            color: "#ff0000",
          },
        },
      }),
    ).rejects.toThrow(/same property/u);
  });

  it("exports raw fruit materials and overrides while preserving their textures", async () => {
    const root = await makeTempDir("tn-seedthree-fruit-");
    const fixture = await makeSeedThreeFixture(root);
    const [base] = await bakeSeedThree({
      species: "englishOak",
      seed: 2,
      lods: [0],
      out: path.join(root, "base"),
      assetsDir: fixture,
    });
    if (!base) throw new Error("missing fruit bake");
    expect(base.materialSlots).toEqual(["bark", "fruit", "leaves"]);
    const baseDoc = await readGlb(base.path);
    const fruit = materialFor(baseDoc.json, "fruit");
    expect(fruit.name).toBe("English_Oak_fruit");
    expect(fruit.doubleSided).toBe(true);
    expect(fruit.pbrMetallicRoughness.baseColorFactor).toEqual([0.9, 0.5, 0.2, 1]);
    expect(fruit.pbrMetallicRoughness.baseColorTexture).toBeDefined();
    expect(fruit.pbrMetallicRoughness.metallicRoughnessTexture).toBeDefined();
    expect(fruit.normalTexture).toMatchObject({ scale: 0.75 });
    await validate(baseDoc.bytes);

    const [entry] = await bakeSeedThree({
      species: "englishOak",
      seed: 2,
      lods: [0],
      out: path.join(root, "override"),
      assetsDir: fixture,
      materials: { fruit: { color: "#0000ff", roughness: 0.25 } },
    });
    if (!entry) throw new Error("missing fruit override bake");
    const doc = await readGlb(entry.path);
    const overridden = materialFor(doc.json, "fruit");
    expect(overridden.pbrMetallicRoughness.baseColorFactor).toEqual([0, 0, 1, 1]);
    expect(overridden.pbrMetallicRoughness.roughnessFactor).toBeCloseTo(0.25, 4);
    expect(overridden.pbrMetallicRoughness.baseColorTexture).toBeDefined();
    expect(overridden.pbrMetallicRoughness.metallicRoughnessTexture).toBeDefined();
    expect(overridden.normalTexture).toBeDefined();
    await validate(doc.bytes);
  });

  it("skips withheld fruit with a visible warning and rejects invalid inputs", async () => {
    const root = await makeTempDir("tn-seedthree-invalid-");
    const fixture = await makeSeedThreeFixture(root);
    const [apple] = await bakeSeedThree({
      species: "apple",
      seed: 1,
      lods: [0],
      out: root,
      assetsDir: fixture,
    });
    if (!apple) throw new Error("missing apple bake");
    expect(apple.materialSlots).toEqual(["bark", "leaves"]);
    expect(apple.warnings).toHaveLength(1);
    expect(apple.warnings[0]).toMatch(/fruit skipped: the AI-generated apple fruit/u);
    const appleDoc = await readGlb(apple.path);
    expect(appleDoc.json.asset.version).toBe("2.0");
    expect(
      (appleDoc.json.materials ?? []).some(
        (material: Json) => material.extras?.materialSlot === "fruit",
      ),
    ).toBe(false);

    const bake = (extra: Record<string, unknown>) =>
      bakeSeedThree({
        species: "whiteOak",
        seed: 1,
        lods: [0],
        out: root,
        assetsDir: fixture,
        ...extra,
      });
    await expect(bake({ species: "nope" })).rejects.toThrow(/unknown species/u);
    await expect(bake({ seed: 1.5 })).rejects.toThrow(/seed must be an integer/u);
    await expect(bake({ seed: "7" })).rejects.toThrow(/seed must be an integer/u);
    await expect(bake({ lods: [] })).rejects.toThrow(/non-empty list/u);
    await expect(bake({ lods: [3] })).rejects.toThrow(/integers 0 to 2/u);
    await expect(bake({ lods: [0, 0] })).rejects.toThrow(/lods repeat/u);
    await expect(bake({ lodChain: "yes" })).rejects.toThrow(/lodChain/u);
    await expect(bake({ out: "" })).rejects.toThrow(/out must be/u);
    await expect(bake({ assetsDir: 7 })).rejects.toThrow(/assetsDir/u);
    await expect(bake({ controls: "bad" })).rejects.toThrow(/controls must be an object/u);
    await expect(bake({ controls: { seed: 2 } })).rejects.toThrow(/pass the seed/u);
    await expect(bake({ barkFlat: true })).rejects.toThrow(/shader-only/u);
    await expect(bake({ species: "joshuaTree", frondDryness: 0.5 })).rejects.toThrow(
      /shader-only/u,
    );
    await expect(bake({ nonexistent: 1 })).rejects.toThrow(/unknown option/u);
    await expect(bake({ bogusControl: 1 })).rejects.toThrow(/unknown option/u);
    await expect(bake({ height: -1 })).rejects.toThrow(/height must be between/u);
    await expect(bake({ leafAlpha: 2 })).rejects.toThrow(/leafAlpha must be between/u);
    await expect(bake({ crownShape: "Nope" })).rejects.toThrow(/crownShape must be one of/u);
    await expect(bake({ showLeaves: "yes" })).rejects.toThrow(/showLeaves must be true or false/u);
    await expect(bake({ barkColor: "red" })).rejects.toThrow(/six-digit hex/u);
    await expect(bake({ materials: "bad" })).rejects.toThrow(/materials must be/u);
    await expect(bake({ materials: { bark: null } })).rejects.toThrow(
      /materials\.bark must be an object/u,
    );
    await expect(bake({ materials: { fruit: { color: "#ffffff" } } })).rejects.toThrow(
      /has no material slot "fruit"/u,
    );
    await expect(bake({ materials: { notASlot: { color: "#ffffff" } } })).rejects.toThrow(
      /unknown material slot/u,
    );
    await expect(bake({ materials: { bark: { map: "not bytes" } } })).rejects.toThrow(
      /material map|uint8array|encoded/u,
    );
    await expect(bake({ materials: { bark: { roughness: 0.4 } }, materials2: 1 })).rejects.toThrow(
      /unknown option/u,
    );
    await expect(bake({ controls: { paramOverrides: { bogus: { 0: 1 } } } })).rejects.toThrow(
      /unknown paramOverrides key/u,
    );
    await expect(bake({ lod: { bogus: 1 } })).rejects.toThrow(/unknown lod option/u);
    await expect(bake({ assetsDir: path.join(root, "nope") })).rejects.toThrow(/not found/u);
    await expect(
      bakeSeedThree({
        species: "joshuaTree",
        seed: 1,
        lods: [0],
        out: root,
        assetsDir: fixture,
      }),
    ).rejects.toThrow(/SeedThree assets missing/u);
  });
});

describe("SeedThree Asset Library integration", () => {
  it("lists SeedThree in the catalog and bakes through the source handler", async () => {
    const root = await makeTempDir("tn-seedthree-library-");
    const fixture = await makeSeedThreeFixture(path.join(root, "assets"));
    const outRoot = path.join(root, "out");
    const source = proceduralEnvironmentSource({
      root: outRoot,
      cache: path.join(outRoot, "bakes"),
    });
    const catalog = (await source.catalog()) as {
      kinds: Record<string, { name: string; lod?: boolean }>;
      elements: { id: string; kind: string; name: string; settingTags: string[] }[];
      controls: Record<string, { key: string; only?: string[] }[]>;
    };
    expect(catalog.kinds.seedthree).toEqual({ name: "SeedThree Plants", lod: true });
    const elements = catalog.elements.filter((entry) => entry.kind === "seedthree");
    expect(elements).toHaveLength(40);
    expect(elements.find((entry) => entry.id === "seedthree-white-oak")).toMatchObject({
      name: "White Oak",
      settingTags: ["natural"],
    });
    const controls = catalog.controls.seedthree ?? [];
    expect(
      controls
        .filter((entry) => entry.only?.includes("seedthree-white-oak"))
        .map((entry) => entry.key),
    ).toEqual(
      expect.arrayContaining(["height", "barkColor", "leafRoughness", "crownShade", "meshQuality"]),
    );

    const previous = process.env.TN_SEEDTHREE_ASSETS_DIR;
    process.env.TN_SEEDTHREE_ASSETS_DIR = fixture;
    let response = "";
    const res = {
      setHeader() {},
      end(data: string) {
        response = data;
      },
    } as unknown as ServerResponse;
    try {
      const url = new URL(
        "http://localhost/api/procedural/bake?kind=seedthree&id=seedthree-white-oak" +
          "&seed=3&lod=1&height=14&barkColor=%23ff0000&leafRoughness=0.4",
      );
      await source.handle("bake", url, {} as IncomingMessage, res);
      const entry = JSON.parse(response) as Json;
      expect(entry.error).toBeUndefined();
      expect(entry.call).toContain('await bakeSeedThree({"species":"seedthree-white-oak"');
      expect(entry.call).toContain('"seed":3');
      expect(entry.call).toContain('"lods":[1]');
      expect(entry.call).toContain('"height":14');
      expect(entry.call).toContain('"barkColor":"#ff0000"');
      expect(entry.call).toContain('"leafRoughness":0.4');
      expect(entry.materialSlots).toEqual(["bark", "leaves"]);
      expect(entry.path).toMatch(/seedthree-white-oak-3-c[0-9a-f]{8}-lod1\.glb$/u);
      const doc = await readGlb(entry.path);
      expect(materialFor(doc.json, "bark").pbrMetallicRoughness.baseColorFactor).toEqual([
        1, 0, 0, 1,
      ]);
      expect(materialFor(doc.json, "leaves").pbrMetallicRoughness.roughnessFactor).toBeCloseTo(
        0.4,
        4,
      );

      const pawpawResponse = {
        end(data: string) {
          response = data;
        },
        setHeader() {},
      } as unknown as ServerResponse;
      const pawpawUrl = new URL(
        "http://localhost/api/procedural/bake?kind=seedthree&id=seedthree-pawpaw&seed=1&fruit=On",
      );
      await source.handle("bake", pawpawUrl, {} as IncomingMessage, pawpawResponse);
      const pawpaw = JSON.parse(response) as Json;
      expect(pawpaw.error).toBeUndefined();
      expect(pawpaw.call).toContain('"fruit":"On"');
      expect(pawpaw.materialSlots).toEqual(expect.arrayContaining(["bark", "fruit", "leaves"]));
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, "TN_SEEDTHREE_ASSETS_DIR");
      else process.env.TN_SEEDTHREE_ASSETS_DIR = previous;
    }
  });
});

describe("SeedThree package provenance and documentation", () => {
  it("keeps the donor MIT license, asset manifest and unpublished bundle status", async () => {
    const license = await readFile(
      new URL("../LICENSES/SeedThree-MIT.txt", import.meta.url),
      "utf8",
    );
    expect(license).toContain("MIT License");
    expect(license).toContain("Copyright (c) 2026 SkyeShark");
    const docs = await readFile(new URL("../LICENSES/seedthree.md", import.meta.url), "utf8");
    expect(docs).toContain("da12dcc8432317151e00285afe4dbd94620bd271");
    expect(docs).toContain("withheld");
    expect(docs).toContain("pending");
    const manifest = JSON.parse(
      await readFile(new URL("../LICENSES/seedthree-assets.json", import.meta.url), "utf8"),
    ) as {
      version: number;
      donor: { repository: string; revision: string; codeLicense: string };
      publication: {
        status: string;
        sharedLibraryBundleUrl: string | null;
        bundleBytes: number;
        bundleSha256: string;
      };
      withheld: { rel: string; reason: string }[];
      species: { key: string }[];
      files: { rel: string; bytes: number; sha256: string; donorBytes: number }[];
    };
    expect(manifest.version).toBe(1);
    expect(manifest.donor.repository).toContain("SkyeShark/SeedThree");
    expect(manifest.donor.revision).toBe("da12dcc8432317151e00285afe4dbd94620bd271");
    expect(manifest.donor.codeLicense).toContain("MIT");
    expect(manifest.publication.status).toBe("pending_approval");
    expect(manifest.publication.sharedLibraryBundleUrl).toBeNull();
    expect(manifest.publication.bundleBytes).toBeGreaterThan(1_000_000);
    expect(manifest.publication.bundleBytes).toBeLessThan(30_000_000);
    expect(manifest.publication.bundleSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(manifest.withheld.map((entry) => entry.rel).sort()).toEqual([
      "fruits/apple.glb",
      "fruits/cherry_pair.glb",
    ]);
    expect(manifest.species).toHaveLength(40);
    expect(manifest.files).toHaveLength(304);
    expect(
      manifest.files.every(
        (file) => file.bytes > 0 && file.donorBytes > 0 && /^[0-9a-f]{64}$/u.test(file.sha256),
      ),
    ).toBe(true);
    expect(manifest.files.some((file) => file.rel === "bark/white_oak_albedo.webp")).toBe(true);
    expect(seedThreeSharedBundleUrl).toBeNull();
    const packageJson = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    ) as {
      files: string[];
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(packageJson.files).toContain("LICENSES");
    // `dist` bundles the donor generators, so their source would ship 1 MB twice.
    expect(packageJson.files).not.toContain("vendor/seedthree");
    expect(packageJson.files.some((entry) => entry.includes(".seedthree-assets"))).toBe(false);
    expect(packageJson.dependencies).toHaveProperty("three");
    expect(packageJson.dependencies).toHaveProperty("sharp");
    expect(packageJson.devDependencies).toHaveProperty("gltf-validator");
  });
});

describe("SeedThree real donor assets", () => {
  it(
    "bakes representative donor assets with layered materials and valid glTF",
    { timeout: 300_000 },
    async (ctx) => {
      const status = await seedThreeAssetsAvailable();
      if (!status.available) {
        ctx.skip();
        return;
      }
      const root = await makeTempDir("tn-seedthree-real-");
      const results = new Map<string, Json>();
      for (const [species, extra] of [
        ["whiteOak", {}],
        ["joshuaTree", {}],
        ["saguaro", {}],
        ["datePalm", {}],
        ["weepingWillow", {}],
        ["apple", {}],
        ["pomegranate", { fruit: "On" }],
      ] as const) {
        const [entry] = await bakeSeedThree({
          species,
          seed: 1,
          lods: [0],
          out: path.join(root, species),
          ...extra,
        });
        if (!entry) throw new Error(`missing real bake for ${species}`);
        results.set(species, entry);
        const doc = await readGlb(entry.path);
        await validate(doc.bytes);
      }
      const joshua = need(results, "joshuaTree");
      expect(joshua.materialSlots).toEqual(["bark", "blooms", "leaves"]);
      const joshuaDoc = await readGlb(joshua.path as string);
      expect(joshuaDoc.json.extensionsUsed).not.toContain("SEEDTHREE_snow");
      expect(
        (joshuaDoc.json.nodes ?? []).every((node: Json) => !node.extensions?.SEEDTHREE_snow),
      ).toBe(true);
      const barkMaterials = (joshuaDoc.json.materials ?? []).filter(
        (material: Json) => material.extras?.materialSlot === "bark",
      );
      expect(barkMaterials).toHaveLength(3);
      expect(barkMaterials.map((material: Json) => material.name)).toEqual([
        "Joshua_Tree_bark",
        "Joshua_Tree_bark_2",
        "Joshua_Tree_bark_3",
      ]);
      expect(
        new Set(
          barkMaterials.map((material: Json) =>
            textureSource(joshuaDoc.json, material.pbrMetallicRoughness.baseColorTexture.index),
          ),
        ).size,
      ).toBe(3);
      expect(
        new Set(
          barkMaterials.map((material: Json) =>
            textureSource(joshuaDoc.json, material.normalTexture.index),
          ),
        ).size,
      ).toBe(3);
      const joshuaNodes = (joshuaDoc.json.nodes ?? []).map((node: Json) => node.name);
      expect(joshuaNodes).toEqual(
        expect.arrayContaining([
          expect.stringContaining("_bark"),
          expect.stringContaining("_thatch"),
          expect.stringContaining("_head"),
        ]),
      );

      const saguaro = need(results, "saguaro");
      expect(saguaro.materialSlots).toEqual(["blooms", "cork", "skin", "spines"]);
      const saguaroDoc = await readGlb(saguaro.path as string);
      expect(saguaroDoc.json.extensionsUsed).not.toContain("SEEDTHREE_snow");
      expect(materialFor(saguaroDoc.json, "cork").alphaMode).toBe("MASK");
      expect(materialFor(saguaroDoc.json, "spines").alphaMode).toBe("MASK");

      const datePalm = need(results, "datePalm");
      expect(datePalm.materialSlots).toEqual(["bark", "fruit", "leaves"]);
      const palmDoc = await readGlb(datePalm.path as string);
      const palmFruit = materialFor(palmDoc.json, "fruit");
      expect(palmFruit.doubleSided).toBe(true);
      // A palm's leaflets are flat blades: their undersides face the ground, so only the crown's shade is added.
      expect(materialFor(palmDoc.json, "leaves").doubleSided).toBe(true);
      expect((await meshOf(palmDoc.bytes, "leaves")).geometry.getAttribute("color")).toBeDefined();
      // A willow's curtains are one merged mesh of cards, not instances.
      const willowDoc = await readGlb(need(results, "weepingWillow").path as string);
      expect(materialFor(willowDoc.json, "leaves").doubleSided).toBeUndefined();
      expect(oneSidedTriangles((await meshOf(willowDoc.bytes, "leaves")).geometry)).toBe(0);
      expect(palmFruit.pbrMetallicRoughness.baseColorTexture).toBeDefined();
      expect(palmFruit.normalTexture).toBeDefined();
      const palmModel = await loadSeedThreeModel(
        await openSeedThreeAssets(),
        "fruits/date_palm_bunch.glb",
      );
      let palmMesh: Mesh | undefined;
      palmModel.scene.traverse((object) => {
        const candidate = object as Mesh;
        if (candidate.isMesh && !palmMesh) palmMesh = candidate;
      });
      if (!palmMesh) throw new Error("real date palm bunch mesh missing");
      palmMesh.geometry.computeBoundingBox();
      const palmBox = palmMesh.geometry.boundingBox;
      if (!palmBox) throw new Error("real date palm bunch bounds missing");
      expect(palmBox.min.y).toBeCloseTo(-0.6262, 2);
      expect(palmBox.max.y).toBeCloseTo(0.000285, 2);
      expect(palmBox.max.y - palmBox.min.y).toBeGreaterThan(0.6);

      const apple = need(results, "apple");
      expect(apple.materialSlots).toEqual(["bark", "leaves"]);
      expect(apple.warnings).toHaveLength(1);
      expect(apple.warnings[0]).toMatch(/fruit skipped/u);

      const pomegranate = need(results, "pomegranate");
      expect(pomegranate.materialSlots).toEqual(["bark", "leaves"]);

      const [override] = await bakeSeedThree({
        species: "whiteOak",
        seed: 1,
        lods: [0],
        out: path.join(root, "override"),
        barkColor: "#ff0000",
        leafRoughness: 0.3,
        materials: { bark: { normalStrength: 0.5 }, leaves: { color: "#00ff00" } },
      });
      if (!override) throw new Error("missing real override bake");
      const overrideDoc = await readGlb(override.path);
      const overrideBark = materialFor(overrideDoc.json, "bark");
      expect(overrideBark.pbrMetallicRoughness.baseColorFactor).toEqual([1, 0, 0, 1]);
      expect(overrideBark.normalTexture.scale).toBeCloseTo(0.5, 4);
      const overrideLeaves = materialFor(overrideDoc.json, "leaves");
      expect(overrideLeaves.pbrMetallicRoughness.roughnessFactor).toBeCloseTo(0.3, 4);
      expect(overrideLeaves.pbrMetallicRoughness.baseColorFactor).toEqual([0, 1, 0, 1]);
      await validate(overrideDoc.bytes);
    },
  );
});
