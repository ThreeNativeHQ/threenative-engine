import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ICatalogItem, backfill, missingPreviews } from "../backfill-cf-previews.js";
import type { IModelPreview } from "../lib/model-preview.js";

/** PRD-150 (Studio). A row with no picture gets one drawn from the bytes the public tier already serves,
 * and is re-seeded by slug; a row with a picture, or a sound, is left alone. */

const item = (over: Partial<ICatalogItem> = {}): ICatalogItem => ({
  author: "ThreeNative",
  hasPreview: false,
  id: crypto.randomUUID(),
  license: "CC0-1.0",
  origin: "procedural",
  prompt: "a low poly pine",
  slug: "pine",
  tags: "tree",
  type: "model",
  ...over,
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2]);

interface ISent {
  readonly body: Record<string, unknown>;
  readonly url: string;
}

let out = "";

beforeEach(async () => {
  out = await mkdtemp(path.join(tmpdir(), "tn-previews-"));
});
afterEach(async () => {
  await rm(out, { force: true, recursive: true });
});

const options = (over: Record<string, unknown> = {}) => ({
  dryRun: false,
  limit: undefined,
  out,
  publicOrigin: "https://gw.test",
  target: "https://studio.test",
  token: "ops",
  ...over,
});

/** A public tier answering the catalog and each model, and an operator route that records what it is sent.
 * `missing` names one model the public tier no longer serves. */
function tier(
  items: readonly ICatalogItem[],
  options: { readonly missing?: string; readonly model?: Uint8Array } = {},
) {
  const sent: ISent[] = [];
  const fetcher = (async (input: URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/catalog.json")) return Response.json({ items });
    if (url.includes("/api/assets/public/"))
      return url.endsWith(`/api/assets/public/${options.missing ?? ""}`)
        ? new Response("gone", { status: 404 })
        : new Response(Buffer.from(options.model ?? GLB));
    sent.push({ body: JSON.parse(String(init?.body)) as Record<string, unknown>, url });
    return Response.json({ id: "id-1", stored: true, updated: false });
  }) as unknown as typeof fetch;
  return { fetcher, sent };
}

/** A renderer that hands back `png`, or nothing when it is `null` (a model that cannot be drawn). */
const renderer = (png: Uint8Array | null = PNG) => {
  const render = vi.fn(async () => png ?? undefined);
  return { close: vi.fn(async () => undefined), render } satisfies IModelPreview;
};

describe("missingPreviews", () => {
  it("names every model without a picture, and no texture, sound or pictured model", () => {
    const bare = item({ slug: "bare" });
    const pictured = item({ hasPreview: true, slug: "pictured" });
    const sound = item({ slug: "sound", type: "audio" });
    expect(missingPreviews([bare, pictured, sound]).map((row) => row.slug)).toEqual(["bare"]);
  });
});

describe("backfill", () => {
  it("draws the model and re-seeds the row by slug with its picture and its own facts", async () => {
    const row = item({ slug: "cargo-drum" });
    const { fetcher, sent } = tier([row]);
    const preview = renderer();
    const counts = await backfill(options(), fetcher, preview);
    expect(preview.render).toHaveBeenCalledWith(GLB);
    expect(counts).toEqual({ failed: 0, missing: 1, rendered: 1, uploaded: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("https://studio.test/ops/asset-cache/public");
    expect(sent[0]?.body).toMatchObject({
      author: "ThreeNative",
      glbBase64: Buffer.from(GLB).toString("base64"),
      license: "CC0-1.0",
      origin: "procedural",
      previewBase64: Buffer.from(PNG).toString("base64"),
      prompt: "a low poly pine",
      slug: "cargo-drum",
      tags: "tree",
      type: "model",
    });
    expect(new Uint8Array(await readFile(path.join(out, "cargo-drum.png")))).toEqual(PNG);
  });

  it("uploads nothing in a dry run, and writes the picture it drew", async () => {
    const { fetcher, sent } = tier([item({ slug: "mesa" })]);
    const preview = renderer();
    const counts = await backfill(options({ dryRun: true }), fetcher, preview);
    expect(sent).toEqual([]);
    expect(counts.rendered).toBe(1);
    expect(existsSync(path.join(out, "mesa.png"))).toBe(true);
  });

  it("reuses a picture already in the output folder instead of drawing it again", async () => {
    await writeFile(path.join(out, "arch.png"), PNG);
    const { fetcher, sent } = tier([item({ slug: "arch" })]);
    const preview = renderer();
    await backfill(options(), fetcher, preview);
    expect(preview.render).not.toHaveBeenCalled();
    expect(sent[0]?.body.previewBase64).toBe(Buffer.from(PNG).toString("base64"));
  });

  it("counts a model that cannot be drawn or fetched as failed, and draws the rest", async () => {
    const rows = [item({ id: "a", slug: "arch" }), item({ id: "b", slug: "mesa" })];
    const { fetcher, sent } = tier(rows, { missing: "a" });
    const counts = await backfill(options(), fetcher, renderer());
    expect(counts).toMatchObject({ failed: 1, rendered: 1, uploaded: 1 });
    expect(sent.map((entry) => entry.body.slug)).toEqual(["mesa"]);
    // A fresh output folder, so the picture drawn above does not stand in for a render that failed.
    out = await mkdtemp(path.join(tmpdir(), "tn-previews-"));
    const undrawable = await backfill(options(), fetcher, renderer(null));
    expect(undrawable).toMatchObject({ failed: 2, uploaded: 0 });
  });

  it("waits out the public tier's rate limit instead of losing the row", async () => {
    const rows = [item({ id: "a", slug: "arch" })];
    const { fetcher, sent } = tier(rows);
    let throttle = 1;
    const limited = (async (input: URL, init?: RequestInit) => {
      if (throttle > 0 && String(input).includes("/api/assets/public/")) {
        throttle -= 1;
        return new Response("slow down", { headers: { "retry-after": "0" }, status: 429 });
      }
      return fetcher(input, init);
    }) as unknown as typeof fetch;
    const counts = await backfill(options(), limited, renderer());
    expect(counts).toMatchObject({ failed: 0, uploaded: 1 });
    expect(sent.map((entry) => entry.body.slug)).toEqual(["arch"]);
  });

  it("takes the first N rows when a limit is given", async () => {
    const rows = [item({ id: "a", slug: "one" }), item({ id: "b", slug: "two" })];
    const { fetcher, sent } = tier(rows);
    const counts = await backfill(options({ limit: 1 }), fetcher, renderer());
    expect(counts).toMatchObject({ missing: 2, uploaded: 1 });
    expect(sent.map((entry) => entry.body.slug)).toEqual(["one"]);
  });
});
