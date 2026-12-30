import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export type AssetPipeline = Pick<
  typeof import("@threenative/assets"),
  "PIPELINE_VERSION" | "compileAssets" | "resolveBasisTranscoder"
>;

export interface ICookOptions {
  /** Studio's own installed `@threenative/assets`, when it lags this checkout. */
  readonly pipeline?: AssetPipeline;
  /**
   * `"both"` (the default) stores the cook a project with no Basis textures of its own reads and the one
   * a project that already pays for the transcoder reads. `"first"` stores only the first, so a project
   * with its own Basis textures cooks the model once on first use (PRD-1055).
   */
  readonly keys?: "both" | "first";
}

export const OPS_COOK_PATH = "/ops/asset-cache/cooked";

export interface ICookedBundle {
  readonly files: Readonly<Record<string, string>>;
  readonly metadata: { readonly files: Readonly<Record<string, string>>; readonly rawHash: string };
}

/**
 * Cooks one GLB as a game's web build cooks it and returns the cook cache's entries. The operator
 * route refuses a model whose raw bytes have none (`TN_ASSET_COOK_REQUIRED`, Studio PRD-155).
 *
 * Studio accepts only entries of the pipeline version its image installs. When that lags this checkout,
 * pass Studio's own installed `@threenative/assets` as `pipeline`.
 */
export async function cookModel(
  slug: string,
  bytes: Uint8Array,
  { pipeline, keys: transcoderKeys = "both" }: ICookOptions = {},
): Promise<ICookedBundle[]> {
  const { PIPELINE_VERSION, compileAssets, resolveBasisTranscoder } =
    pipeline ?? (await import("@threenative/assets"));
  const work = await mkdtemp(path.join(tmpdir(), "tn-seed-cook-"));
  const held = [process.env.THREENATIVE_COOK_CACHE_DIR, process.env.THREENATIVE_COOK_CACHE_URL];
  process.env.THREENATIVE_COOK_CACHE_DIR = path.join(work, "cache");
  process.env.THREENATIVE_COOK_CACHE_URL = "";
  try {
    const source = path.join(work, "assets/models", `${slug}.glb`);
    await mkdir(path.dirname(source), { recursive: true });
    await writeFile(source, bytes);
    const options = {
      cwd: work,
      runtimeDecoders: { acl: true, ktx2: true, meshopt: true },
      transcoder: resolveBasisTranscoder(path.resolve("packages/core")),
    };
    await compileAssets(options);
    // A game whose own textures already pay for the Basis decoder cooks under a second key.
    if (transcoderKeys === "both") await compileAssets({ ...options, modelTranscoderBytes: 0 });
    const root = path.join(work, "cache", String(PIPELINE_VERSION));
    const keys = (await readdir(root)).filter((key) => /^[a-f0-9]{64}$/u.test(key));
    return await Promise.all(
      keys.map(async (key) => {
        const metadata = JSON.parse(
          await readFile(path.join(root, key, "entry.json"), "utf8"),
        ) as ICookedBundle["metadata"];
        const files = await Promise.all(
          Object.keys(metadata.files).map(async (file) => {
            const data = await readFile(path.join(root, key, "files", file));
            return [file, data.toString("base64")] as const;
          }),
        );
        return { files: Object.fromEntries(files), metadata };
      }),
    );
  } finally {
    const names = ["THREENATIVE_COOK_CACHE_DIR", "THREENATIVE_COOK_CACHE_URL"] as const;
    names.forEach((name, at) => {
      const value = held[at];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
    await rm(work, { force: true, recursive: true });
  }
}

/** Stores a model's cooked entries, which must exist before the model itself uploads. */
export async function uploadCooked(
  slug: string,
  bundles: readonly ICookedBundle[],
  target: string,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<number> {
  if (bundles.length === 0) throw new Error(`${slug}: the asset pipeline cooked no entry`);
  for (const bundle of bundles) {
    const reply = await fetcher(new URL(OPS_COOK_PATH, target), {
      body: JSON.stringify(bundle),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      method: "POST",
    });
    if (!reply.ok) throw new Error(`${slug} cook: ${reply.status} ${await reply.text()}`);
  }
  return bundles.length;
}

/** Cooks a model and stores its entries at once. */
export async function uploadCooks(
  slug: string,
  bytes: Uint8Array,
  target: string,
  token: string,
  fetcher: typeof fetch = fetch,
  options: ICookOptions = {},
): Promise<number> {
  return uploadCooked(slug, await cookModel(slug, bytes, options), target, token, fetcher);
}
