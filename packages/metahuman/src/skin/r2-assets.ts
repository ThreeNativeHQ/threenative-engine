import { MetaHumanAssetError } from "../errors.js";
import { sha256Hex } from "../sha256.js";

/**
 * One distributable skin binary staged on the Cloudflare R2 public asset cache.
 *
 * The loader refuses anything whose bytes are not exactly these bytes: the digest is the
 * contract, so a re-published or truncated asset can never reach a texture upload.
 */
export interface ISkinAssetEntry {
  /** Public catalog slug the asset is stored under. */
  readonly slug: string;
  /** Lowercase hex SHA-256 of the exact payload. */
  readonly sha256: string;
  /** Exact payload length in bytes. */
  readonly bytes: number;
}

/** The fetch shape a skin asset load uses: a URL string and an optional abort signal. */
export type SkinAssetFetcher = (
  url: string,
  init?: { readonly signal?: AbortSignal },
) => Promise<Response>;

/** Where a lazy skin asset load fetches from and where verified payloads are kept. */
export interface ISkinAssetLoadOptions {
  /** Cloudflare public gateway root. Default `https://gateway.threenative.com/api/assets/public`. */
  readonly origin?: string;
  /** Custom fetch implementation, for tests or a native asset bridge. */
  readonly fetcher?: SkinAssetFetcher;
  /** Verified-payload cache. Default the module-wide cache shared by every skin caller. */
  readonly cache?: Map<string, Promise<Uint8Array>>;
  /** Optional abort signal forwarded to the fetch call. */
  readonly signal?: AbortSignal;
}

/** The default origin every staged skin payload is fetched from. */
export const SKIN_ASSET_ORIGIN = "https://gateway.threenative.com/api/assets/public";

/**
 * The skin binaries the package reads, with the published bytes and digests they must match.
 *
 * `micro-normal.bin` and the three Soft Porcelain v1 maps are MIT Humanoit assets: nothing is
 * checked into git, the publisher stages them on Cloudflare R2 and this manifest is what keeps a
 * stale or corrupted upload out of the renderer.
 */
export const SKIN_ASSETS = {
  microNormal: {
    slug: "metahuman-skin-micro-normal",
    sha256: "04368ec5ba46b942700e881e1890217f67e2bffd93efda89192f70ba9e0bb7f8",
    bytes: 4_194_304,
  },
  porcelainColor: {
    slug: "metahuman-skin-porcelain-color",
    sha256: "9df2e63700578f3958c7c03f9a23b15d7ff3a04b5f088fba14e29c74a37982f0",
    bytes: 4_854_499,
  },
  porcelainGray: {
    slug: "metahuman-skin-porcelain-gray",
    sha256: "2553a1abd1d780f47e6e4707ca475ebf57e49d10a3aa24c47c1601c3f585e3e0",
    bytes: 4_654_997,
  },
  porcelainNormal: {
    slug: "metahuman-skin-porcelain-normal",
    sha256: "f7da09b9c5ec1138fa85721e0c07f57fbebf02ccdf74b8b4b79fceb0bd707be9",
    bytes: 7_417_927,
  },
} as const satisfies Readonly<Record<string, ISkinAssetEntry>>;

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const verified = new Map<string, Promise<Uint8Array>>();

function validateEntry(entry: ISkinAssetEntry): void {
  if (typeof entry?.slug !== "string" || !SLUG.test(entry.slug))
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      `skin asset slug "${String(entry?.slug)}" is invalid`,
    );
  if (typeof entry.sha256 !== "string" || !SHA256.test(entry.sha256))
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      `skin asset ${entry.slug} has no lowercase sha256`,
    );
  if (!Number.isSafeInteger(entry.bytes) || entry.bytes <= 0)
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      `skin asset ${entry.slug} has an invalid byte length`,
    );
}

/**
 * Fetches one staged skin binary once, verifies its length and SHA-256, and caches the verified
 * bytes by digest. A failed fetch or a digest mismatch rejects rather than returning bytes, and
 * leaves the cache empty so a later attempt can retry.
 *
 * @situation load a skin texture whose bytes must match the published SHA-256 before upload
 * @situation stage micro-normal.bin or the Soft Porcelain v1 maps on Cloudflare R2
 * @constraint a malformed manifest entry, an HTTP failure, a byte-length mismatch and a digest mismatch each reject with a stable TN_MH_* code
 * @constraint nothing is fetched until called; repeated loads of the same digest share one request and one payload
 * @requires npm i @threenative/metahuman
 * @example const bytes = await loadSkinAsset(SKIN_ASSETS.microNormal);
 */
export async function loadSkinAsset(
  asset: ISkinAssetEntry,
  options: ISkinAssetLoadOptions = {},
): Promise<Uint8Array> {
  validateEntry(asset);
  const cache = options.cache ?? verified;
  const cached = cache.get(asset.sha256);
  if (cached !== undefined) return await cached;
  const job = (async (): Promise<Uint8Array> => {
    const origin = (options.origin ?? SKIN_ASSET_ORIGIN).replace(/\/+$/u, "");
    const fetcher: SkinAssetFetcher =
      options.fetcher ?? ((url, init) => fetch(url, init as RequestInit | undefined));
    let response: Response;
    try {
      response = await fetcher(
        `${origin}/${asset.slug}`,
        options.signal === undefined ? undefined : { signal: options.signal },
      );
    } catch (error) {
      throw new MetaHumanAssetError(
        "TN_MH_ASSET_FETCH",
        `skin asset ${asset.slug} could not be fetched: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!response.ok)
      throw new MetaHumanAssetError(
        "TN_MH_ASSET_FETCH",
        `skin asset ${asset.slug} answered HTTP ${response.status}`,
      );
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== asset.bytes)
      throw new MetaHumanAssetError(
        "TN_MH_LENGTH",
        `skin asset ${asset.slug} is ${bytes.byteLength} bytes, expected ${asset.bytes}`,
      );
    const actual = await sha256Hex(bytes);
    if (actual !== asset.sha256)
      throw new MetaHumanAssetError(
        "TN_MH_HASH_MISMATCH",
        `skin asset ${asset.slug} sha256 ${actual} does not match ${asset.sha256}`,
      );
    return bytes;
  })();
  cache.set(asset.sha256, job);
  try {
    return await job;
  } catch (error) {
    if (cache.get(asset.sha256) === job) cache.delete(asset.sha256);
    throw error;
  }
}
