import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { declaredAuxiliaryOutputs, outputNameFor } from "./compile-receipt.js";
import { PIPELINE_VERSION, isRecord } from "./compile-rows.js";
import type { IAssetManifestEntry } from "./compile-types.js";

const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");

export function modelCookCache(
  root: string | undefined,
  logical: string,
  input: Buffer,
  settings: string,
) {
  const rawHash = sha256(input);
  // A pass can select per-path overrides and encode paths to sidecars in the GLB.
  const cookKey = sha256(JSON.stringify([PIPELINE_VERSION, rawHash, logical, settings]));
  const versionRoot = root ? path.resolve(root, String(PIPELINE_VERSION)) : undefined;
  const directory = versionRoot === undefined ? undefined : path.join(versionRoot, cookKey);
  return { cookKey, directory, logical, rawHash, versionRoot };
}

type CookCache = ReturnType<typeof modelCookCache>;
type CookOutput = { readonly path: string; readonly buffer: Buffer };
const safeOutput = (relative: string): boolean =>
  !relative.includes("\\") &&
  !relative.includes("\0") &&
  relative.split("/").every((part) => part !== "" && part !== "." && part !== "..");

function metadataOf(cache: CookCache, entry: IAssetManifestEntry, outputs: readonly CookOutput[]) {
  return {
    cookKey: cache.cookKey,
    entry,
    files: Object.fromEntries(outputs.map(({ buffer, path }) => [path, sha256(buffer)])),
    logical: cache.logical,
    pipelineVersion: PIPELINE_VERSION,
    rawHash: cache.rawHash,
  };
}

async function parseModelCook(
  cache: CookCache,
  digest: string,
  metadata: unknown,
  read: (relative: string) => Buffer | Promise<Buffer>,
) {
  if (
    !isRecord(metadata) ||
    metadata.rawHash !== cache.rawHash ||
    metadata.cookKey !== cache.cookKey ||
    metadata.logical !== cache.logical ||
    metadata.pipelineVersion !== PIPELINE_VERSION ||
    !isRecord(metadata.entry) ||
    !isRecord(metadata.files)
  )
    return undefined;
  // `isRecord` proves only that it is an object; every field read below is checked before use, and
  // `metadata.pipelineVersion` above pins the manifest shape this parser was written for.
  const entry = metadata.entry as unknown as IAssetManifestEntry; // quality-allow: shape is field-checked immediately below, and the manifest version is pinned above
  if (
    entry.kind !== "model" ||
    entry.output !== outputNameFor(cache.logical, digest, ".glb") ||
    !Array.isArray(entry.passes) ||
    !entry.passes.every((pass) => typeof pass === "string")
  )
    return undefined;
  const auxiliary = declaredAuxiliaryOutputs(entry);
  const outputs: CookOutput[] = [];
  for (const file of [{ bytes: entry.bytes, path: entry.output }, ...auxiliary]) {
    if (!safeOutput(file.path)) return undefined;
    const buffer = await read(file.path);
    if (buffer.length !== file.bytes || metadata.files[file.path] !== sha256(buffer))
      return undefined;
    outputs.push({ buffer, path: file.path });
  }
  return { auxiliary, entry, outputs };
}

export async function readModelCook(cache: CookCache, digest: string) {
  const directory = cache.directory;
  if (directory === undefined) return undefined;
  try {
    const metadata: unknown = JSON.parse(
      await readFile(path.join(directory, "entry.json"), "utf8"),
    );
    return await parseModelCook(cache, digest, metadata, (file) =>
      readFile(path.join(directory, "files", file)),
    );
  } catch {
    // An absent or unreadable cache entry falls back to the normal cook.
    return undefined;
  }
}

const MAX_BUNDLE_BYTES = 40 * 1024 * 1024;
let remoteWarning = false;

function warnRemote(reason: string): void {
  if (remoteWarning) return;
  remoteWarning = true;
  console.warn(`TN_ASSETS_COOK_CACHE_REMOTE: ${reason}; using the local cook`);
}

async function readRemoteBundle(body: ReadableStream<Uint8Array>): Promise<unknown> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.length;
    if (size > MAX_BUNDLE_BYTES) {
      await reader.cancel();
      throw new Error("GET exceeded the cooked bundle limit");
    }
    chunks.push(chunk.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function remoteModelCook(url: string | undefined, token: string | undefined) {
  if (!url) return undefined;
  const request = async (cache: CookCache, init: RequestInit): Promise<Response> => {
    const target = new URL(url);
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password)
      throw new Error("invalid cache URL");
    target.pathname = `${target.pathname.replace(/\/+$/u, "")}/${cache.cookKey}`;
    return await fetch(target, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(2_000),
    });
  };
  return {
    async read(cache: CookCache, digest: string) {
      try {
        const response = await request(cache, { method: "GET" });
        if (response.status === 404) {
          await response.body?.cancel();
          return undefined;
        }
        if (!response.ok || response.body === null) {
          await response.body?.cancel();
          throw new Error(`GET answered ${response.status}`);
        }
        const bundle = await readRemoteBundle(response.body);
        if (isRecord(bundle) && isRecord(bundle.files)) {
          const files = bundle.files;
          const hit = await parseModelCook(cache, digest, bundle.metadata, (relative) => {
            const encoded = files[relative];
            if (typeof encoded !== "string") throw new Error("incomplete cooked bundle");
            return Buffer.from(encoded, "base64");
          });
          if (hit !== undefined) return hit;
        }
        throw new Error("invalid cooked bundle");
      } catch (error) {
        warnRemote(
          error instanceof TypeError ? "cache connection failed" : (error as Error).message,
        );
        return undefined;
      }
    },
    async write(cache: CookCache, entry: IAssetManifestEntry, outputs: readonly CookOutput[]) {
      try {
        if (
          outputs.reduce((sum, output) => sum + output.buffer.length, 0) >
          MAX_BUNDLE_BYTES * 0.75
        )
          return;
        const files = Object.fromEntries(
          outputs.map(({ path, buffer }) => [path, buffer.toString("base64")]),
        );
        const body = JSON.stringify({ files, metadata: metadataOf(cache, entry, outputs) });
        if (Buffer.byteLength(body) > MAX_BUNDLE_BYTES) return;
        const response = await request(cache, { body, method: "PUT" });
        await response.body?.cancel();
        if (!response.ok) throw new Error(`PUT answered ${response.status}`);
      } catch (error) {
        warnRemote(
          error instanceof TypeError ? "cache connection failed" : (error as Error).message,
        );
      }
    },
  };
}

export async function writeModelCook(
  cache: CookCache,
  entry: IAssetManifestEntry,
  outputs: readonly CookOutput[],
): Promise<void> {
  if (cache.versionRoot === undefined || cache.directory === undefined) return;
  let temporary: string | undefined;
  try {
    await mkdir(cache.versionRoot, { recursive: true });
    temporary = await mkdtemp(path.join(cache.versionRoot, ".tmp-"));
    for (const { buffer, path: relative } of outputs) {
      if (!safeOutput(relative)) throw new Error(`Invalid cooked output: ${relative}`);
      const target = path.join(temporary, "files", relative);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buffer);
    }
    await writeFile(
      path.join(temporary, "entry.json"),
      JSON.stringify(metadataOf(cache, entry, outputs)),
    );
    await rename(temporary, cache.directory);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // Two concurrent cooks can publish the same key. Either complete entry is enough.
    if (code !== "EEXIST" && code !== "ENOTEMPTY")
      console.warn(`TN_ASSETS_COOK_CACHE_WRITE: ${String(error)}`);
  } finally {
    if (temporary !== undefined)
      await rm(temporary, { force: true, recursive: true }).catch(() => undefined);
  }
}

export async function restoreModelCook(outputRoot: string, outputs: readonly CookOutput[]) {
  for (const { buffer, path: relative } of outputs) {
    const output = path.join(outputRoot, relative);
    await mkdir(path.dirname(output), { recursive: true });
    const temporary = `${output}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, buffer);
      await rename(temporary, output);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }
}
