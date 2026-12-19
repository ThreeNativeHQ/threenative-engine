import { createHash } from "node:crypto";
import { Document, NodeIO } from "@gltf-transform/core";
import { afterEach, expect, it, vi } from "vitest";
import denied from "../fixtures/character-provenance/blocked-hashes.json" with { type: "json" };
import { seedCatalog } from "../seed-cf-procedural-catalog.js";

const fixtures = vi.hoisted(() => ({
  seeds: [] as { slug: string; bytes: Uint8Array; guide?: string }[],
  previews: [] as Uint8Array[],
}));

vi.mock("../seed-cf-asset-library.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../seed-cf-asset-library.js")>()),
  assetLibraryCatalog: async () => [],
  iterateAssetLibrarySeeds: async function* () {
    for (const seed of fixtures.seeds) yield { seed };
  },
}));

vi.mock("../lib/model-preview.js", () => ({
  openModelPreview: async () => ({
    render: async () => fixtures.previews.shift() ?? Buffer.from("test preview"),
    close: async () => {},
  }),
}));

afterEach(() => {
  fixtures.seeds = [];
  fixtures.previews = [];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function seed(slug: string, image?: Uint8Array, guide?: string) {
  const document = new Document();
  const mesh = document.createMesh(slug);
  const positions = document
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(document.createBuffer());
  const primitive = document.createPrimitive().setAttribute("POSITION", positions);
  if (image) {
    const texture = document.createTexture("seed texture").setImage(image).setMimeType("image/png");
    primitive.setMaterial(document.createMaterial().setBaseColorTexture(texture));
  }
  mesh.addPrimitive(primitive);
  document.createScene().addChild(document.createNode().setMesh(mesh));
  const entry = { slug, bytes: await new NodeIO().writeBinary(document), guide };
  fixtures.seeds.push(entry);
  return entry.bytes;
}

it.each(["dry-run", "upload preflight"] as const)(
  "rejects a late forbidden model during %s before any POST",
  async (mode) => {
    await seed("clean-model");
    const forbidden = await seed("restricted-model");
    const digest = createHash("sha256").update(forbidden).digest("hex");
    denied.sha256.push(digest);
    const fetcher = vi.fn(async () => Response.json({ id: "fixture", updated: false }));
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("OPS_TOKEN", "test-only");
    try {
      await expect(
        seedCatalog(
          mode === "dry-run"
            ? ["--dry-run", "--only", "fixture"]
            : ["--force", "--only", "fixture"],
        ),
      ).rejects.toThrow(new RegExp(`restricted-model.*${digest}`, "u"));
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      denied.sha256.pop();
    }
  },
);

it("rejects a forbidden preview during dry-run", async () => {
  await seed("clean-model");
  const preview = Buffer.from("synthetic restricted preview");
  fixtures.previews.push(preview);
  const digest = createHash("sha1").update(preview).digest("hex");
  denied.sha1.push(digest);
  try {
    await expect(seedCatalog(["--dry-run", "--only", "fixture"])).rejects.toThrow(
      new RegExp(`clean-model.*preview.*${digest}`, "u"),
    );
  } finally {
    denied.sha1.pop();
  }
});

it("rejects a forbidden texture embedded in a GLB during dry-run", async () => {
  const texture = Buffer.from("synthetic restricted texture");
  await seed("model-with-texture", texture);
  const digest = createHash("sha256").update(texture).digest("hex");
  denied.sha256.push(digest);
  try {
    await expect(seedCatalog(["--dry-run", "--only", "fixture"])).rejects.toThrow(
      new RegExp(`model-with-texture.*${digest}`, "u"),
    );
  } finally {
    denied.sha256.pop();
  }
});

it("accepts a clean model and preview during dry-run without network requests", async () => {
  await seed("clean-model");
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await expect(seedCatalog(["--dry-run", "--only", "fixture"])).resolves.toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
});

it("posts the audited model, preview and guide from staging", async () => {
  const bytes = await seed("clean-model", undefined, "test guide");
  const fetcher = vi.fn(async (_url: URL, _init: RequestInit) =>
    Response.json({ id: "fixture", updated: false }),
  );
  vi.stubGlobal("fetch", fetcher);
  vi.stubEnv("OPS_TOKEN", "test-only");
  await seedCatalog(["--force", "--only", "fixture"]);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1].body))).toMatchObject({
    slug: "clean-model",
    glbBase64: Buffer.from(bytes).toString("base64"),
    previewBase64: Buffer.from("test preview").toString("base64"),
    companions: {
      members: [{ path: "cargo-ship.md", base64: Buffer.from("test guide").toString("base64") }],
    },
  });
});
