import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { declaredAuxiliaryOutputs, outputNameFor } from "./compile-receipt.js";
import { PIPELINE_VERSION, isRecord } from "./compile-rows.js";
import type { IAssetManifestEntry } from "./compile-types.js";

const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");

export function modelCookCache(root: string, logical: string, input: Buffer, settings: string) {
  const rawHash = sha256(input);
  // A pass can select per-path overrides and encode paths to sidecars in the GLB.
  const cookKey = sha256(JSON.stringify([PIPELINE_VERSION, rawHash, logical, settings]));
  const versionRoot = path.resolve(root, String(PIPELINE_VERSION));
  return { cookKey, directory: path.join(versionRoot, cookKey), logical, rawHash, versionRoot };
}

type CookCache = ReturnType<typeof modelCookCache>;
type CookOutput = { readonly path: string; readonly buffer: Buffer };
const safeOutput = (relative: string): boolean =>
  !relative.includes("\\") &&
  !relative.includes("\0") &&
  relative.split("/").every((part) => part !== "" && part !== "." && part !== "..");

export async function readModelCook(cache: CookCache, digest: string) {
  try {
    const metadata: unknown = JSON.parse(
      await readFile(path.join(cache.directory, "entry.json"), "utf8"),
    );
    if (
      !isRecord(metadata) ||
      metadata.rawHash !== cache.rawHash ||
      metadata.cookKey !== cache.cookKey ||
      metadata.pipelineVersion !== PIPELINE_VERSION ||
      !isRecord(metadata.entry) ||
      !isRecord(metadata.files)
    )
      return undefined;
    const entry = metadata.entry as unknown as IAssetManifestEntry;
    if (
      entry.kind !== "model" ||
      entry.output !== outputNameFor(cache.logical, digest, ".glb") ||
      !Array.isArray(entry.passes) ||
      !entry.passes.every((pass) => typeof pass === "string")
    )
      return undefined;
    const auxiliary = declaredAuxiliaryOutputs(entry);
    const files = metadata.files;
    const outputs = [];
    for (const file of [{ bytes: entry.bytes, path: entry.output }, ...auxiliary]) {
      if (!safeOutput(file.path)) return undefined;
      const buffer = await readFile(path.join(cache.directory, "files", file.path));
      if (buffer.length !== file.bytes || files[file.path] !== sha256(buffer)) return undefined;
      outputs.push({ buffer, path: file.path });
    }
    return { auxiliary, entry, outputs };
  } catch {
    // An absent or unreadable cache entry falls back to the normal cook.
    return undefined;
  }
}

export async function writeModelCook(
  cache: CookCache,
  entry: IAssetManifestEntry,
  outputs: readonly CookOutput[],
): Promise<void> {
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
      JSON.stringify({
        cookKey: cache.cookKey,
        entry,
        files: Object.fromEntries(outputs.map(({ buffer, path }) => [path, sha256(buffer)])),
        logical: cache.logical,
        pipelineVersion: PIPELINE_VERSION,
        rawHash: cache.rawHash,
      }),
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
