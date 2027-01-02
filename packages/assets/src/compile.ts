import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ASSET_LOCK_NAME, checkAssetLock } from "./asset-lock.js";
import { assertBudget, measureBudget } from "./budget.js";
import { BASIS_DIRECTORY, copyBasisTranscoder, resolveBasisTranscoder } from "./compile-basis.js";
import { resolveLayout, walkSources } from "./compile-layout.js";
import {
  AssetSourceVanishedError,
  type IPassCostRecord,
  assertCompletePassCosts,
  assertNoUndeclaredOutputs,
  auxiliaryManifestFields,
  buildPassCostRows,
  declaredAuxiliaryOutputs,
  hasSourceDirectory,
  outputExists,
  outputNameFor,
  readExistingManifest,
  readInput,
  readPreviousReceiptPaths,
  recordCachedInputs,
  recordRanTimings,
  removeStaleReceiptOutputs,
  resolveAuxiliaryOutputs,
  resolveStaleReceiptOutputs,
  reusableEntry,
  sameEntry,
  sourceFileSize,
  sourceModelExtensions,
  walkOutputFiles,
  withFreshLodRuntime,
  writeManifest,
  writeNativePackageOutput,
  writeOutput,
  writePendingOwnership,
  writeReceipt,
} from "./compile-receipt.js";
import {
  BASISU_EXTENSION,
  MANIFEST_NAME,
  PENDING_RECEIPT_NAME,
  PIPELINE_VERSION,
  RECEIPT_NAME,
  audioRow,
  compactRow,
  embeddedTextureRow,
  isRecord,
  lodRow,
  materialRow,
  simplifyRow,
  skippedCompressionRows,
} from "./compile-rows.js";
import { classify } from "./compile-types.js";
import type {
  AssetKind,
  IAssetCompileOptions,
  IAssetCompileResult,
  IAssetManifestEntry,
  IBakeReceiptOutput,
  IBasisTranscoder,
  ICompileLayout,
  ICookedModel,
  ISharedImageManifestEntry,
} from "./compile-types.js";
import type { IModelDedupeSummary } from "./content/model-dedupe.js";
import { formatModelDedupe, groupModelSources } from "./content/model-dedupe.js";
import type { IStandaloneDedupeSummary } from "./content/standalone-dedupe.js";
import { formatStandaloneDedupe, groupStandaloneSources } from "./content/standalone-dedupe.js";
import {
  modelCookCache,
  readModelCook,
  remoteModelCook,
  restoreModelCook,
  writeModelCook,
} from "./cook-cache.js";
import type { IAssetHealthInput } from "./health.js";
import { formatHealthReport, runHealthReport } from "./health.js";
import { readTextureQuality } from "./image-quality.js";
import { NATIVE_PACKAGE_NAME } from "./native-package.js";
import { applyPasses } from "./pass-chain.js";
import { audioPass, audioPolicy } from "./passes/audio.js";
import { BLENDER_IMPORT_PASS, needsBlenderImport } from "./passes/blender-import.js";
import { globMatch } from "./passes/glob.js";
import { BASIS_TRANSCODER_BYTES } from "./passes/model-textures.js";
import { modelPass } from "./passes/model.js";
import { createSharedImageStore, unpackGlb } from "./passes/shared-images.js";
import { texturePolicy, textureResizePolicy } from "./passes/texture.js";
import type { IAudioRow, IModelSizeRow, ISkippedReportRow, ITextureSizeRow } from "./report.js";
import {
  formatAudioSizes,
  formatBudget,
  formatModelSizes,
  formatPassCosts,
  formatSkippedCompression,
  formatTextureBudget,
  formatTextureQualityTotals,
  formatTextureRungs,
  formatTextureSizes,
} from "./report.js";
import { createPassPool, resolveConcurrency } from "./worker-pool.js";
import {
  applyProxiesToWorld,
  cookWorldProxies,
  formatWorldHlod,
  readWorldPackage,
} from "./world/proxy.js";

export type {
  AssetKind,
  IAssetAuxiliaryOutput,
  IAssetCompileOptions,
  IAssetCompileResult,
  IAssetPass,
  IAssetPassOutput,
  IAssetSourceConfig,
  IAssetTargets,
  IAudioConfig,
  IBakeReceipt,
  IBakeReceiptOutput,
  IBasisTranscoder,
  IModelsConfig,
  ITexturesConfig,
} from "./compile-types.js";
export { classify } from "./compile-types.js";
export { resolveBasisTranscoder } from "./compile-basis.js";

/**
 * The Basis transcoder is one download per build, so whether model images may use KTX2 is decided
 * for the whole build: free when a standalone texture or a required model image already ships it,
 * or when the KTX2 savings summed over every model repay it; otherwise each image pays it alone.
 */
interface ITranscoderChargeState {
  readonly countedImages: Set<string>;
  readonly countedOutputs: Set<string>;
  needsSharedRecount: boolean;
  paid: boolean;
  savings: number;
}

function addTranscoderCharge(entry: IAssetManifestEntry, state: ITranscoderChargeState): void {
  if (entry.kind === "texture" && entry.format !== undefined) {
    if (entry.format !== "none" && entry.format !== "astc4x4") state.paid = true;
    return;
  }
  const row = entry.embeddedTextures;
  // Content-identical sources share one output; its images download once.
  if (row === undefined || state.countedOutputs.has(entry.output)) return;
  state.countedOutputs.add(entry.output);
  state.paid ||= row.transcoderRequired === true;
  const images = entry.sharedImages;
  if (images === undefined || images.length === 0) {
    state.savings += row.transcoderSavings ?? 0;
    return;
  }
  const detailed = images.filter(isAccountedSharedImage);
  if (detailed.length !== images.length) {
    // Probe with KTX2 so the recook writes per-image savings, then settle from that manifest.
    state.needsSharedRecount ||= (row.transcoderSavings ?? 0) > 0;
    return;
  }
  for (const image of detailed) {
    if (state.countedImages.has(image.key)) continue;
    state.countedImages.add(image.key);
    state.paid ||= image.transcoderRequired;
    state.savings += image.transcoderSavings;
  }
}

export function modelTranscoderCharge(
  entries: Readonly<Record<string, IAssetManifestEntry>>,
): 0 | undefined | "either" {
  const state: ITranscoderChargeState = {
    countedImages: new Set(),
    countedOutputs: new Set(),
    needsSharedRecount: false,
    paid: false,
    savings: 0,
  };
  for (const entry of Object.values(entries)) addTranscoderCharge(entry, state);
  if (state.needsSharedRecount) return 0;
  // No model image would save bytes as KTX2, so the charge changes nothing.
  if (state.savings === 0) return "either";
  return state.paid || state.savings >= BASIS_TRANSCODER_BYTES ? 0 : undefined;
}

function isAccountedSharedImage(value: unknown): value is ISharedImageManifestEntry & {
  readonly key: string;
  readonly transcoderRequired: boolean;
  readonly transcoderSavings: number;
} {
  return (
    isRecord(value) &&
    typeof value.key === "string" &&
    typeof value.transcoderRequired === "boolean" &&
    typeof value.transcoderSavings === "number"
  );
}

export async function compileAssets(
  options: IAssetCompileOptions = {},
): Promise<IAssetCompileResult> {
  return compileAssetsInternal(options);
}

export interface IAssetCookOptions extends IAssetCompileOptions {
  /** Run worker-compatible passes in a worker even when concurrency is one. */
  readonly offloadPasses?: boolean;
  /**
   * The dev loop's cook: a pass failure fails only its own asset, which keeps its last good
   * output or stays out of the manifest, and is returned in `failed`. A build leaves this off
   * and fails closed on the first broken asset.
   */
  readonly isolateFailures?: boolean;
}

/** One asset an isolating cook could not cook, with the pass error that names it. */
export interface IAssetCookFailure {
  readonly logical: string;
  readonly message: string;
}

export interface IAssetCookResult extends IAssetCompileResult {
  readonly failed?: readonly IAssetCookFailure[];
}

export async function compileAssetsInternal(options: IAssetCookOptions): Promise<IAssetCookResult> {
  // Re-scan once if a collected source disappeared. A fresh scan also elects a new canonical
  // for any model duplicates and drops any proxy that depended on the vanished file.
  const cook = async (cookOptions: IAssetCookOptions): Promise<IAssetCookResult> => {
    try {
      return await compileOnce(cookOptions);
    } catch (error) {
      if (!(error instanceof AssetSourceVanishedError)) throw error;
      return compileOnce(cookOptions);
    }
  };
  if (options.modelTranscoderBytes !== undefined) return cook(options);
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const manifestPath = path.join(resolveLayout(cwd, options).outputRoot, MANIFEST_NAME);
  const charge = async () =>
    modelTranscoderCharge((await readExistingManifest(manifestPath)).entries);
  // The last bake's manifest predicts the decision, so a warm build cooks once.
  const predicted = await charge();
  const used = predicted === "either" ? undefined : predicted;
  const result = await cook({ ...options, modelTranscoderBytes: used });
  const decided = await charge();
  if (decided === "either" || decided === used) return result;
  // ponytail: a build whose decision flips cooks its models twice, once; the manifest then
  // carries the decision. Decide inside one cook if cold builds of large projects hurt.
  const second = await cook({ ...options, modelTranscoderBytes: decided });
  return { ...second, written: result.written + second.written };
}

async function compileOnce(options: IAssetCookOptions): Promise<IAssetCookResult> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const layout = resolveLayout(cwd, options);
  const receiptPath = path.join(layout.outputRoot, RECEIPT_NAME);
  const manifestPath = path.join(layout.outputRoot, MANIFEST_NAME);
  const pendingReceiptPath = path.join(layout.outputRoot, PENDING_RECEIPT_NAME);
  const successfulBefore = await readPreviousReceiptPaths(receiptPath);
  const failedBefore = await readPreviousReceiptPaths(pendingReceiptPath);
  const writtenBefore = new Set([...successfulBefore, ...failedBefore]);
  // `models: "none"` is the author's word that every model ships as it is, the web root's too.
  const packWebRoot =
    layout.runtimeDecoderCapabilities.acl === true && options.config?.models !== "none";
  if (!(await hasSourceDirectory(layout.sourceRoot))) {
    await removeStaleReceiptOutputs(layout.outputRoot, writtenBefore, new Set());
    for (const line of formatBudget(
      await measureBudget({}, layout.outputRoot, layout.runtimeDecoderCapabilities, layout.budget),
    ))
      console.log(line);
    await writeManifest(manifestPath, layout.outputRoot, undefined, {});
    await rm(receiptPath, { force: true });
    await rm(pendingReceiptPath, { force: true });
    // Nothing to cook, but a web root of hand-placed files (Midway's `public/assets`) still ships
    // to the native engine, and the receipt names the package so a later bake can remove it.
    const native = layout.nativePackage
      ? await writeNativePackageOutput(
          layout.outputRoot,
          {},
          writtenBefore,
          layout.exclude,
          packWebRoot,
        )
      : undefined;
    if (native !== undefined) await writeReceipt(layout.outputRoot, [native]);
    return { concurrencyUsed: 1, passCosts: [], skipped: 0, skippedCompression: [], written: 0 };
  }
  const previous = await readExistingManifest(manifestPath);

  // Snapshot before the first write and source walk: new outputs can retain old timestamps when
  // copied, so modification time alone cannot distinguish them from authored static files.
  const runStart = Date.now();
  const existingBefore = new Set(await walkOutputFiles(layout.outputRoot));

  const sources = await walkSources(layout.sourceRoot);
  const excluded = sources.filter((logical) =>
    layout.exclude.some((glob) => globMatch(glob, logical)),
  );
  const excludedSet = new Set(excluded);
  const logicals = sources.filter((logical) => !excludedSet.has(logical));
  let excludedBytes = 0;
  for (const logical of excluded) excludedBytes += await sourceFileSize(layout.sourceRoot, logical);
  console.log(`TN_ASSETS_EXCLUDED: ${excluded.length} file(s), ${excludedBytes} bytes`);
  // The determinism gate's seam: reversed processing order reverses which input's work completes
  // first, so the gate can prove the emitted bytes do not depend on it.
  if (options.processingOrder === "reversed") logicals.reverse();

  /**
   * PRD-473 AC-4: cook each authored world cell's chunks into one HLOD proxy GLB.
   *
   * The proxy and the rewritten world JSON are *virtual* sources: they live only in this overlay,
   * so the authored tree is never mutated and every chunk file is retained beside it. The proxy is
   * an ordinary model input — it takes the model pass, the content-addressed output name and the
   * cache — while the world JSON, classified `other`, publishes the rewritten bytes unchanged.
   * `cell.proxy` is optional, so a world that declined every cell ships exactly as authored.
   */
  const overlay = new Map<string, Buffer>();
  const logicalSet = new Set(logicals);
  const isExcluded = (logical: string): boolean =>
    layout.exclude.some((glob) => globMatch(glob, logical));
  // Every read is gated on the collected input set: an overlay entry this run generated, or a
  // logical the source walk actually included. A `../` chunk reference, an excluded chunk, or any
  // path the walk never produced therefore fails closed instead of reading off disk.
  const readSource = async (logical: string): Promise<Buffer> => {
    const overlaid = overlay.get(logical);
    if (overlaid !== undefined) return overlaid;
    if (!logicalSet.has(logical)) {
      throw new Error(
        `TN_ASSETS_INPUT_UNREADABLE: '${logical}' was not collected under '${layout.sourceRoot}'.`,
      );
    }
    return readInput(layout.sourceRoot, logical);
  };
  const worldJsonLogicals = logicals.filter(
    (logical) => path.extname(logical).toLowerCase() === ".json",
  );
  for (const worldLogical of worldJsonLogicals) {
    let bytes: Buffer;
    try {
      bytes = await readSource(worldLogical);
    } catch {
      continue;
    }
    const world = readWorldPackage(bytes);
    if (world === undefined) continue;
    const result = await cookWorldProxies({
      included: (logical) => logicalSet.has(logical),
      read: readSource,
      world,
      worldLogical,
    });
    // A proxy whose own logical is excluded by globs, or already an authored source, is not
    // written; the cell is reported declined rather than silently skipped.
    const declined = [...result.declined];
    const accepted = result.proxies.filter((proxy) => {
      if (isExcluded(proxy.logical)) {
        declined.push({ reason: "excluded-proxy", x: proxy.x, z: proxy.z });
        return false;
      }
      if (logicalSet.has(proxy.logical)) {
        declined.push({ reason: "existing-output", x: proxy.x, z: proxy.z });
        return false;
      }
      return true;
    });
    if (accepted.length === 0 && declined.length === 0) continue;
    console.log(formatWorldHlod(worldLogical, { declined, proxies: accepted }));
    // A world that gained no proxy ships byte-identical: declines are reported, not rewritten.
    if (accepted.length === 0) continue;
    overlay.set(worldLogical, applyProxiesToWorld(world, accepted));
    for (const proxy of accepted) {
      overlay.set(proxy.logical, proxy.buffer);
      logicalSet.add(proxy.logical);
      logicals.push(proxy.logical);
    }
  }

  /**
   * Content-identical model sources cook once.
   *
   * A streamed world package shipped 374 model files for 101 distinct models — the same prop
   * exported under ten different object names — and every copy paid a full cook and a separate
   * output, because the output name carries the digest of the *named* bytes. The scan reads each
   * model source once and keys it on the binary chunk plus the glTF JSON with every `name`
   * removed, and the lexicographically smallest path in each group is the one that is cooked.
   *
   * A source carrying its own `assets.lod` override keeps its own cook: that block is keyed by
   * source path, so a shared output would silently serve it the canonical member's policy.
   */
  const modelSources = logicals.filter((logical) => classify(logical) === "model");
  const cookedWorlds = new Set<string>();
  for (const logical of modelSources) {
    if (path.extname(logical).toLowerCase() !== ".glb") continue;
    // The marker scan is not the readability authority. `models: "none"` leaves no model pass in
    // the chain, so nothing would parse the file at all and it must copy through as it did before
    // this scan existed; the model pass (when one runs) and the unconditional health report both
    // own the actionable malformed-model error. A GLB this unpacker refuses is simply not a
    // cooked terrain world.
    try {
      if (unpackGlb(await readSource(logical)).json.asset.extras?.tnTerrainWorld === 1) {
        cookedWorlds.add(logical);
      }
    } catch {}
  }
  const perAssetLod =
    typeof layout.lod === "object" && layout.lod !== null && layout.lod.overrides !== undefined
      ? new Set(Object.keys(layout.lod.overrides))
      : new Set<string>();
  const modelCanonicalOf = await groupModelSources(
    layout.sourceRoot,
    modelSources.filter((logical) => !perAssetLod.has(logical) && !cookedWorlds.has(logical)),
    readSource,
  );

  /**
   * The Blender importer joins the chain only when this source tree actually holds something it
   * owns, which is why the walk happens before the pass list is fixed.
   *
   * It was unconditional first, and that hung `threenative build` for every project shipping
   * `assets: { models: "none", textures: "none" }` — every template that targets mobile. With both
   * set to "none" the built-in chain is *empty*, and an empty `passSpecs` is what tells the driver
   * not to create a worker pool at all. One
   * unconditional no-op pass flipped that to a pool for a chain that can never do anything, and
   * `threenative build --target web` finished its work and then never exited — 45 minutes to a
   * job timeout in CI, reproduced locally at exit code 124.
   *
   * A game with no importable source now pays one extension test per input and nothing else,
   * which is also what its manifest should say: `passes` lists the chain that ran.
   */
  const importsModels = logicals.some((logical) => needsBlenderImport(logical));
  const activePasses = importsModels
    ? layout.passes
    : layout.passes.filter((pass) => pass.name !== BLENDER_IMPORT_PASS);
  const activePassSpecs = importsModels
    ? layout.passSpecs
    : layout.passSpecs.filter((spec) => spec.kind !== "blender-import");

  const passNames = activePasses.map((pass) => pass.name);
  // Per-kind, so an asset hashes only the passes that can change it. A model-only option edit
  // (an LOD preset, an audio knob, a quantize bit depth) must not rename every texture; a pass
  // that does not declare `appliesTo` is assumed able to change any input and stays everywhere.
  const passConfigurationFor = (kind: AssetKind): string => {
    const included = activePasses.filter(
      (pass) => pass.appliesTo === undefined || pass.appliesTo.includes(kind),
    );
    const cacheKeys = included.map((pass) => pass.cacheKey ?? null);
    return JSON.stringify({
      ...(cacheKeys.some((key) => key !== null) ? { passCacheKeys: cacheKeys } : {}),
      ...(options.runtimeIdentity === undefined && options.runtimeDecoders === undefined
        ? {}
        : {
            runtime: {
              identity: options.runtimeIdentity ?? null,
              decoders: layout.runtimeDecoderCapabilities,
            },
          }),
      pipelineVersion: PIPELINE_VERSION,
      passes: included.map((pass) => pass.name),
      options: included.map((pass) => pass.configuration ?? null),
    });
  };
  const passConfigurations: Readonly<Record<AssetKind, string>> = {
    audio: passConfigurationFor("audio"),
    model: passConfigurationFor("model"),
    other: passConfigurationFor("other"),
    texture: passConfigurationFor("texture"),
  };

  /**
   * PRD-994: standalone textures and sounds that are identical under two names cook once.
   *
   * A game copying one sound into two levels keeps both names without paying two encodes and two
   * files. Grouping keys on exact source bytes plus the effective policy each path resolves to:
   * kind, input format, target, ordered passes and every path-sensitive setting the texture and
   * audio policy resolvers decide (normal-map inference, explicit overrides, resize rules, loop
   * conditioning). A caller-supplied pass may depend on the logical path in a way this cannot
   * know, so an unknown path-sensitive pass excludes grouping instead of guessing.
   */
  const standaloneLogicals = logicals.filter((logical) => {
    const kind = classify(logical);
    return kind === "texture" || kind === "audio";
  });
  const knownStandalonePasses: Readonly<Record<"audio" | "texture", ReadonlySet<string>>> = {
    audio: new Set(["audio"]),
    texture: new Set(["ktx2", "texture-resize"]),
  };
  const unknownStandalonePass = activePasses.some((pass) => {
    const kinds = pass.appliesTo ?? (["audio", "model", "other", "texture"] as const);
    return kinds.some((kind) => {
      if (kind !== "audio" && kind !== "texture") return false;
      if (!layout.builtinRegistry) return true;
      return !knownStandalonePasses[kind].has(pass.name);
    });
  });
  const standaloneBypassReason = !layout.deduplicateStandalone
    ? "assets.deduplicateStandalone=false"
    : unknownStandalonePass
      ? "unknown-pass"
      : "none";
  const standaloneTextureSpec = layout.passSpecs.find((spec) => spec.kind === "texture");
  const standaloneTextureOptions =
    standaloneTextureSpec?.kind === "texture" ? standaloneTextureSpec.options : undefined;
  const standaloneResizeSpec = layout.passSpecs.find((spec) => spec.kind === "texture-resize");
  const standaloneResizeOptions =
    standaloneResizeSpec?.kind === "texture-resize" ? standaloneResizeSpec.options : undefined;
  const standaloneAudioSpec = layout.passSpecs.find((spec) => spec.kind === "audio");
  const standaloneAudioOptions =
    standaloneAudioSpec?.kind === "audio" ? standaloneAudioSpec.options : undefined;
  const standalonePassNames = (kind: AssetKind): readonly string[] =>
    activePasses
      .filter((pass) => pass.appliesTo === undefined || pass.appliesTo.includes(kind))
      .map((pass) => pass.name);
  const capKey = (value: number): number | "unbounded" =>
    Number.isFinite(value) ? value : "unbounded";
  const standaloneProcessingKey = (logical: string, kind: "audio" | "texture"): string => {
    const policy: Record<string, unknown> = {};
    if (kind === "texture") {
      if (standaloneTextureOptions !== undefined) {
        const choice = texturePolicy(logical, standaloneTextureOptions);
        policy.texture = {
          codec: choice.codec,
          explicit: choice.explicit,
          maxSize: capKey(choice.maxSize),
          normalMap: choice.normalMap,
          quality: choice.quality,
        };
      }
      if (standaloneResizeOptions !== undefined) {
        const choice = textureResizePolicy(logical, standaloneResizeOptions);
        policy.resize = {
          excluded: choice.excluded,
          maxSize: capKey(choice.maxSize),
          normalMap: choice.normalMap,
        };
      }
    } else if (standaloneAudioOptions !== undefined) {
      policy.audio = audioPolicy(logical, standaloneAudioOptions);
    }
    return JSON.stringify({
      configuration: passConfigurations[kind],
      format: path.extname(logical).toLowerCase(),
      kind,
      passes: standalonePassNames(kind),
      policy,
      target: {
        platform: options.platform ?? "web",
        runtimeDecoders: layout.runtimeDecoderCapabilities,
        runtimeIdentity: options.runtimeIdentity ?? null,
      },
    });
  };
  const standaloneCanonicalOf =
    standaloneLogicals.length === 0 || standaloneBypassReason !== "none"
      ? new Map<string, string>()
      : await groupStandaloneSources({
          candidates: standaloneLogicals.map((logical) => ({
            logical,
            policyKey: standaloneProcessingKey(logical, classify(logical) as "audio" | "texture"),
          })),
          read: readSource,
          sizeOf: (logical) => sourceFileSize(layout.sourceRoot, logical),
        });
  const canonicalOf = new Map<string, string>([...modelCanonicalOf, ...standaloneCanonicalOf]);
  const entries: Record<string, IAssetManifestEntry> = {};
  const receiptOutputs: IBakeReceiptOutput[] = [];
  // Cooked terrain owns its geometry and look; native only needs a portable buffer layout.
  const terrainPasses =
    options.platform === undefined || options.platform === "web"
      ? []
      : [
          modelPass({
            vertexLayout: "separate",
            compact: false,
            passes: {
              dedup: false,
              meshopt: false,
              prune: false,
              quantize: false,
              reorder: false,
              restTracks: false,
            },
            textures: "none",
            virtual: "none",
            lod: false,
          }),
        ];
  const terrainPassNames = terrainPasses.map((pass) => pass.name);
  // A cooked world takes its own path, so the ordinary chain's digest never sees it: the pipeline
  // version and the passes it does run are the only things that can change its bytes. Hashing a
  // bare constant served the stale world after every pipeline fix that bumped PIPELINE_VERSION.
  const terrainConfiguration = JSON.stringify({
    layout: terrainPasses.length === 0 ? "terrain-world-v1" : "terrain-world-native-separate-v2",
    pipelineVersion: PIPELINE_VERSION,
    passCacheKeys: terrainPasses.map((pass) => pass.cacheKey ?? null),
    options: terrainPasses.map((pass) => pass.configuration ?? null),
  });

  const costInputs = new Map<string, IPassCostRecord>();
  for (const name of new Set([...passNames, ...terrainPassNames]))
    costInputs.set(name, { cachedInputs: 0, ranInputs: 0, timings: [] });

  const healthInputs: IAssetHealthInput[] = [];
  const audioRows: IAudioRow[] = [];
  const textureRows: ITextureSizeRow[] = [];
  const modelRows: IModelSizeRow[] = [];
  let written = 0;
  let skipped = 0;
  /** Cooked bytes the content-identical model sources saved by sharing one output. */
  let dedupeSavedBytes = 0;
  /** Duplicate standalone texture or sound jobs skipped under a canonical source. */
  let standaloneSkippedJobs = 0;
  let textureCount = 0;
  let ktx2TextureCount = 0;
  let compressedModelCount = 0;

  // Asset-free projects still serve the manifest the runtime loader requests.
  if (logicals.length === 0) {
    for (const line of formatBudget(
      await measureBudget({}, layout.outputRoot, layout.runtimeDecoderCapabilities, layout.budget),
    ))
      console.log(line);
    await removeStaleReceiptOutputs(layout.outputRoot, writtenBefore, new Set());
    await writeManifest(manifestPath, layout.outputRoot, previous.raw, {});
    await rm(receiptPath, { force: true });
    await rm(pendingReceiptPath, { force: true });
    const report = await runHealthReport([], layout.targets);
    return options.health === true
      ? {
          concurrencyUsed: 1,
          passCosts: [],
          report,
          skipped: 0,
          skippedCompression: [],
          written: 0,
        }
      : { concurrencyUsed: 1, passCosts: [], skipped: 0, skippedCompression: [], written: 0 };
  }

  const pendingPaths = new Set(failedBefore);
  let pendingUpdate = Promise.resolve();
  const recordPendingOutputs = async (outputs: readonly string[]): Promise<void> => {
    for (const output of outputs) pendingPaths.add(output);
    // `processOne` may have several runners. Serialize journal writes so one runner cannot publish
    // an older snapshot after another has already recorded more owned outputs.
    pendingUpdate = pendingUpdate.then(() =>
      writePendingOwnership(layout.outputRoot, pendingPaths),
    );
    await pendingUpdate;
  };

  /** Everything one entry contributes to the receipt, the health report and the size report.
   *
   * `measured` is what the health report reads. For everything the runtime can already load it is
   * the source, deliberately — see the comment at the `healthInputs.push` below. For a `.fbx`,
   * `.blend`, `.obj` or `.dae` it is the converted GLB, because the source is not a document this
   * reader knows: measuring it raised TN_ASSETS_MODEL_UNREADABLE and failed the whole compile. */
  const bookkeep = (
    logical: string,
    measured: Buffer,
    entry: IAssetManifestEntry,
    auxiliary: readonly {
      readonly bytes: number;
      readonly path: string;
      readonly producer: string;
    }[],
    lightmap: IModelSizeRow["lightmap"] | undefined,
  ): void => {
    // Declared from the entry rather than from the write below, because a cache hit skips the
    // write and the file is still this bake's output: the delete-test has to remove it too.
    receiptOutputs.push({
      bytes: entry.bytes,
      path: entry.output,
      producer: entry.passes.join("+"),
      source: logical,
    });
    for (const output of auxiliary) receiptOutputs.push({ ...output, source: logical });
    if (entry.extensions?.includes(BASISU_EXTENSION) === true) compressedModelCount += 1;
    // The health report measures the source, not the compiled bytes — deliberately for both
    // kinds. Texture dimensions, alpha and power-of-two are authoring properties a KTX2
    // output hides; model triangles and materials are the counts targets are declared
    // against, and the pass's self-verification guarantees they survive compilation within
    // tolerance. Byte savings are reported per kind below instead. A Blender-imported source is
    // the exception the caller resolves: its earliest readable form is the converted GLB.
    healthInputs.push({
      data: measured,
      logicalPath: logical,
      ...(needsBlenderImport(logical)
        ? { modelPath: path.join(layout.outputRoot, entry.output) }
        : {}),
    });
    if (entry.audio !== undefined) {
      // Routed before the texture branch: an audio entry carries `bytesBefore` and no triangle
      // count, which is exactly the shape the texture fallback below claims for itself.
      audioRows.push(entry.audio);
      return;
    }
    if (entry.bytesBefore === undefined) return;
    if (entry.triangles !== undefined) {
      modelRows.push({
        after: entry.bytes,
        before: entry.bytesBefore,
        ...(entry.embeddedTextures === undefined
          ? {}
          : { embeddedTextures: entry.embeddedTextures }),
        ...(entry.simplify === undefined ? {} : { simplify: entry.simplify }),
        ...(entry.compact === undefined ? {} : { compact: entry.compact }),
        ...(entry.lod === undefined ? {} : { lod: entry.lod }),
        ...(entry.materials === undefined ? {} : { materials: entry.materials }),
        extensions: entry.extensions,
        logicalPath: logical,
        ...(lightmap === undefined ? {} : { lightmap }),
        triangles: entry.triangles,
      });
    } else {
      textureRows.push({
        ...(entry.quality === undefined ? {} : { quality: entry.quality }),
        after: entry.bytes,
        before: entry.bytesBefore,
        // Read off the manifest entry, not off the pass: a cache hit reuses the previous entry
        // and never runs the pass that decided this, and a silent flat row is what let an
        // uncompressed texture look like a compressed one.
        ...(entry.compressionSkipped === undefined
          ? {}
          : { compressionSkipped: entry.compressionSkipped }),
        format: entry.format,
        logicalPath: logical,
      });
      textureCount += 1;
      // Raw ASTC is a KTX2 container but needs no Basis transcoder. Any Basis codec does.
      if (entry.format !== undefined && entry.format !== "none" && entry.format !== "astc4x4")
        ktx2TextureCount += 1;
    }
  };

  // The scheduler: independent work runs bounded-concurrent, everything that depends on order
  // — the merge, the writes, the counters — stays on this thread and is keyed or
  // stable-merged, which the determinism gate proves. A compile with custom passes has no
  // serialisable mirror and runs sequential.
  const concurrency = resolveConcurrency(options.concurrency ?? layout.concurrency);
  const pool =
    activePassSpecs.length > 0 && (concurrency > 1 || options.offloadPasses === true)
      ? createPassPool(concurrency, activePassSpecs, layout.outputRoot)
      : undefined;

  const cookCacheRoot = process.env.THREENATIVE_COOK_CACHE_DIR;
  const remoteCook = remoteModelCook(
    process.env.THREENATIVE_COOK_CACHE_URL,
    process.env.THREENATIVE_COOK_CACHE_TOKEN,
  );

  /** Publish authored data with the target's vertex layout. */
  const cookOne = async (logical: string): Promise<ICookedModel> => {
    const input = await readSource(logical);
    const terrainWorld = cookedWorlds.has(logical);
    const configuration = terrainWorld
      ? terrainConfiguration
      : passConfigurations[classify(logical)];
    const digest = createHash("sha256")
      .update(input)
      .update(configuration, "utf8")
      .digest("hex")
      .slice(0, 8);
    const names = terrainWorld ? terrainPassNames : passNames;
    const cache =
      (cookCacheRoot || remoteCook) &&
      layout.builtinRegistry &&
      path.extname(logical).toLowerCase() === ".glb"
        ? modelCookCache(
            cookCacheRoot,
            logical,
            input,
            JSON.stringify({
              configuration,
              decoders: layout.runtimeDecoderCapabilities,
              names,
              platform: options.platform ?? "web",
              runtime: options.runtimeIdentity ?? null,
            }),
          )
        : undefined;
    // Prefer the game's existing output and only restore from the shared directory on a miss.
    const previousEntry = previous.entries[logical];
    let reusable =
      previousEntry === undefined
        ? undefined
        : await reusableEntry(layout.outputRoot, logical, digest, previousEntry);
    let reusedEntry = previousEntry;
    if (reusable === undefined && cache !== undefined) {
      const local = await readModelCook(cache, digest);
      const cached = local ?? (await remoteCook?.read(cache, digest));
      if (local === undefined && cached !== undefined)
        await writeModelCook(cache, cached.entry, cached.outputs);
      if (cached !== undefined) {
        await recordPendingOutputs(cached.outputs.map((output) => output.path));
        await restoreModelCook(layout.outputRoot, cached.outputs);
        reusedEntry = cached.entry;
        reusable = cached.auxiliary;
      }
    }
    if (reusedEntry !== undefined && reusable !== undefined) {
      const reused = withFreshLodRuntime(reusedEntry, logical, layout.lod, layout.lodLegacy);
      entries[logical] = reused;
      const measured = needsBlenderImport(logical)
        ? await readFile(path.join(layout.outputRoot, reusedEntry.output))
        : input;
      bookkeep(logical, measured, reused, reusable, undefined);
      recordCachedInputs(costInputs, names);
      skipped += 1;
      return { auxiliary: reusable, entry: reused, lightmap: undefined, measured };
    }
    const applied = terrainWorld
      ? await applyPasses(terrainPasses, input, logical)
      : pool === undefined
        ? await applyPasses(activePasses, input, logical)
        : await pool.run(logical, input);
    recordRanTimings(costInputs, logical, applied.timings);
    const auxiliaryOutputs = resolveAuxiliaryOutputs(logical, applied.auxiliaryOutputs);
    const auxiliaryFields = auxiliaryManifestFields(auxiliaryOutputs);
    const extensions = Array.isArray(applied.entry?.extensions)
      ? (applied.entry.extensions as string[])
      : sourceModelExtensions(logical, input);
    const created: IAssetManifestEntry = {
      bytes: applied.buffer.length,
      kind: classify(logical),
      output: outputNameFor(logical, digest, applied.extension),
      passes: [...(terrainWorld ? terrainPassNames : passNames)],
      ...auxiliaryFields,
      ...(extensions === undefined ? {} : { extensions }),
      ...(applied.entry === undefined
        ? {}
        : {
            bytesAfter: applied.buffer.length,
            bytesBefore: input.length,
            audio: audioRow(applied.entry.audio),
            embeddedTextures: embeddedTextureRow(applied.entry.embeddedTextures),
            quality: readTextureQuality(applied.entry.quality),
            compact: compactRow(applied.entry.compact),
            simplify: simplifyRow(applied.entry.simplify),
            lod: lodRow(applied.entry.lod),
            materials: materialRow(applied.entry.materials),
            format: typeof applied.entry.format === "string" ? applied.entry.format : undefined,
            ...(applied.entry.compressionSkipped === "block-size" ||
            applied.entry.compressionSkipped === "below-floor" ||
            applied.entry.compressionSkipped === "not-smaller"
              ? { compressionSkipped: applied.entry.compressionSkipped }
              : {}),
            importedFrom:
              typeof applied.entry.importedFrom === "string"
                ? applied.entry.importedFrom
                : undefined,
            lightmapAtlas: isRecord(applied.entry.lightmapAtlas)
              ? applied.entry.lightmapAtlas
              : undefined,
            triangles:
              typeof applied.entry.triangles === "number" ? applied.entry.triangles : undefined,
            transcodeTargets: Array.isArray(applied.entry.transcodeTargets)
              ? (applied.entry.transcodeTargets as string[])
              : undefined,
            vertices:
              typeof applied.entry.vertices === "number" ? applied.entry.vertices : undefined,
          }),
    };
    const entry = withFreshLodRuntime(created, logical, layout.lod, layout.lodLegacy);
    entries[logical] = entry;
    const lightmapOutput = auxiliaryOutputs.find((output) => output.manifestField === "lightmaps");
    const lightmapMetadata = lightmapOutput?.metadata;
    const lightmapAtlas = applied.entry?.lightmapAtlas;
    const lightmap =
      lightmapOutput !== undefined &&
      isRecord(lightmapMetadata) &&
      isRecord(lightmapAtlas) &&
      typeof applied.entry?.lightmapBakeMs === "number"
        ? {
            atlasHeight: Number(lightmapAtlas.height),
            atlasWidth: Number(lightmapAtlas.width),
            ...(applied.entry.lightmapBackend === "cuda" || applied.entry.lightmapBackend === "cpu"
              ? { backend: applied.entry.lightmapBackend as "cpu" | "cuda" }
              : {}),
            ...(typeof applied.entry.lightmapFallback === "string"
              ? { fallbackReason: applied.entry.lightmapFallback }
              : {}),
            bakeMs: applied.entry.lightmapBakeMs,
            bytesAfter: lightmapOutput.buffer.length,
            bytesBefore: Number(lightmapMetadata.bytesBefore),
            dilatedTexels: Number(lightmapMetadata.dilatedTexels),
            occludedTexels: Number(lightmapMetadata.occludedTexels),
            validTexels: Number(lightmapMetadata.validTexels),
          }
        : undefined;
    const measured = needsBlenderImport(logical) ? applied.buffer : input;
    const auxiliary = auxiliaryOutputs.map((output) => ({
      bytes: output.buffer.length,
      path: output.output,
      producer: output.role,
    }));
    bookkeep(logical, measured, entry, auxiliary, lightmap);
    const existing = previous.entries[logical];
    if (
      existing !== undefined &&
      sameEntry(existing, entry) &&
      (await outputExists(path.join(layout.outputRoot, entry.output))) &&
      (
        await Promise.all(
          auxiliaryOutputs.map((output) =>
            outputExists(path.join(layout.outputRoot, output.output)),
          ),
        )
      ).every(Boolean)
    ) {
      skipped += 1;
      return { auxiliary, entry, lightmap, measured };
    }
    await recordPendingOutputs([entry.output, ...auxiliaryOutputs.map((output) => output.output)]);
    await writeOutput(layout.outputRoot, entry, applied.buffer);
    for (const output of auxiliaryOutputs) {
      const absolute = path.join(layout.outputRoot, output.output);
      // A shared image is content-addressed and may already have been written by another model
      // in this run or a previous one; identical bytes are not written twice. The write itself
      // is temp-then-rename: a concurrent merge of the same image must never observe a torn
      // file, and two identical-content writers cannot interleave.
      if (output.shared && (await outputExists(absolute))) continue;
      await mkdir(path.dirname(absolute), { recursive: true });
      const temporary = `${absolute}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, output.buffer);
        await rename(temporary, absolute);
      } finally {
        await rm(temporary, { force: true }).catch(() => undefined);
      }
    }
    if (cache !== undefined) {
      const outputs = [
        { buffer: applied.buffer, path: entry.output },
        ...auxiliaryOutputs.map((output) => ({ buffer: output.buffer, path: output.output })),
      ];
      await writeModelCook(cache, entry, outputs);
      await remoteCook?.write(cache, entry, outputs);
    }
    written += 1;
    return { auxiliary, entry, lightmap, measured };
  };

  /**
   * One source: cooked, or the cook it shares with a canonical member of its content group.
   *
   * A duplicate never reads its own bytes again and never runs a pass. It publishes the
   * canonical's entry — the same output URL, the same cooked bytes — with `bytesBefore` measured
   * against its own source, because what that file weighed is the one number about it that is
   * its own. Its auxiliary outputs and its health measurement are the canonical's, which is what
   * sharing one output means: the same embedded images, the same geometry.
   */
  const cookedByCanonical = new Map<string, Promise<ICookedModel>>();
  const processOne = async (logical: string): Promise<void> => {
    const canonical = canonicalOf.get(logical);
    if (canonical === undefined) {
      // Registered before the cook's first await, so a duplicate queued behind it always finds
      // the cook it reuses.
      const pending = cookOne(logical);
      cookedByCanonical.set(logical, pending);
      await pending;
      return;
    }
    const pending = cookedByCanonical.get(canonical);
    if (pending === undefined) {
      throw new Error(
        `TN_ASSETS_DEDUPE_ORDER: '${logical}' is content-identical to '${canonical}', which this cook has not reached; the queue must place every canonical before the members that share it.`,
      );
    }
    const cooked = await pending;
    if (cooked.entry.kind === "model") dedupeSavedBytes += cooked.entry.bytes;
    if (cooked.entry.kind === "texture" || cooked.entry.kind === "audio") {
      standaloneSkippedJobs += 1;
    }
    // A generated proxy exists only in the overlay, so its own bytes are the measurement; a real
    // duplicate is measured from disk. The audio row is per-path metadata, so it names its own
    // logical path rather than the canonical member's.
    const overlaid = overlay.get(logical);
    const shared =
      cooked.entry.audio === undefined
        ? cooked.entry
        : { ...cooked.entry, audio: { ...cooked.entry.audio, logicalPath: logical } };
    const entry = withFreshLodRuntime(
      {
        ...shared,
        bytesBefore: overlaid?.length ?? (await sourceFileSize(layout.sourceRoot, logical)),
      },
      logical,
      layout.lod,
      layout.lodLegacy,
    );
    entries[logical] = entry;
    bookkeep(logical, cooked.measured, entry, cooked.auxiliary, cooked.lightmap);
    recordCachedInputs(costInputs, passNames);
    skipped += 1;
  };

  // Every canonical is queued before any member that reuses its cook. That is what makes a
  // duplicate's wait terminate: the runner holding the canonical is never waiting on a duplicate.
  const queue = [
    ...logicals.filter((logical) => !canonicalOf.has(logical)),
    ...logicals.filter((logical) => canonicalOf.has(logical)),
  ];
  const runnerCount = Math.min(pool === undefined ? 1 : concurrency, queue.length);
  const failed: IAssetCookFailure[] = [];
  /**
   * An isolating cook's broken asset keeps serving its last good output when every file of it is
   * still on disk; otherwise it leaves the manifest until a good save cooks it. A pass failure
   * writes nothing (the chain runs before any output write), so there is nothing to roll back.
   */
  const keepLastGoodCook = async (logical: string): Promise<void> => {
    const last = previous.entries[logical];
    if (last === undefined) return;
    const auxiliary = declaredAuxiliaryOutputs(last);
    const present = await Promise.all(
      [last.output, ...auxiliary.map((output) => output.path)].map((relative) =>
        outputExists(path.join(layout.outputRoot, relative)),
      ),
    );
    if (!present.every(Boolean)) return;
    entries[logical] = last;
    receiptOutputs.push({
      bytes: last.bytes,
      path: last.output,
      producer: last.passes.join("+"),
      source: logical,
    });
    for (const output of auxiliary) receiptOutputs.push({ ...output, source: logical });
  };
  try {
    // Drain every runner before a retry touches the same pending receipt and output directory.
    const results = await Promise.allSettled(
      Array.from({ length: runnerCount }, () =>
        (async () => {
          for (;;) {
            const logical = queue.shift();
            if (logical === undefined) return;
            try {
              await processOne(logical);
            } catch (error) {
              if (
                options.isolateFailures !== true ||
                !(error instanceof Error) ||
                !error.message.startsWith("TN_ASSETS_PASS_FAILED:")
              )
                throw error;
              failed.push({ logical, message: error.message });
              await keepLastGoodCook(logical);
            }
          }
        })(),
      ),
    );
    const failures = results.filter((result) => result.status === "rejected");
    const failure =
      failures.find(({ reason }) => !(reason instanceof AssetSourceVanishedError)) ?? failures[0];
    if (failure !== undefined) throw failure.reason;
  } finally {
    await pool?.dispose();
  }

  // The transcoder ships once per build next to the compiled assets; the runtime loader points
  // at `<basePath>basis/` by convention. Copied only when an output is actually Basis-encoded:
  // a JPEG or PNG texture, and a model whose images stayed in their authored container, do not
  // need it. Restored when a cleaned public/ still lists KTX2 outputs, so a served manifest never
  // lacks its transcoder.
  if (ktx2TextureCount > 0 || compressedModelCount > 0) {
    const basisJs = path.join(layout.outputRoot, BASIS_DIRECTORY, "basis_transcoder.js");
    if (written > 0 || !(await outputExists(basisJs))) {
      await recordPendingOutputs([
        `${BASIS_DIRECTORY}/basis_transcoder.js`,
        `${BASIS_DIRECTORY}/basis_transcoder.wasm`,
      ]);
      await copyBasisTranscoder(
        layout.outputRoot,
        options.transcoder ?? resolveBasisTranscoder(cwd),
      );
    }
    // Copied on this run or restored from a previous one, the transcoder is still a file the
    // bake put there and the game must survive losing.
    for (const name of ["basis_transcoder.js", "basis_transcoder.wasm"]) {
      const relative = `${BASIS_DIRECTORY}/${name}`;
      const absolute = path.join(layout.outputRoot, BASIS_DIRECTORY, name);
      if (!(await outputExists(absolute))) continue;
      receiptOutputs.push({
        bytes: (await stat(absolute)).size,
        path: relative,
        producer: "basis-transcoder",
        source: null,
      });
    }
  }

  // The native cooked package (PRD-515) is an additional output, never a replacement: enabling
  // it leaves every existing output byte-identical. Written after the cook, so a cache hit
  // rebuilds it from the outputs already on disk.
  if (layout.nativePackage) {
    await recordPendingOutputs([NATIVE_PACKAGE_NAME]);
    const output = await writeNativePackageOutput(
      layout.outputRoot,
      entries,
      new Set([...writtenBefore, ...receiptOutputs.map((output) => output.path)]),
      layout.exclude,
      packWebRoot,
    );
    if (output !== undefined) receiptOutputs.push(output);
  }

  // The report runs unconditionally — it is the one place a user learns why their game is
  // slow. Only declared targets can fail it.
  // A failed asset recorded no cost: its chain stopped before the driver closed its records.
  const failedWorlds = failed.filter(({ logical }) => cookedWorlds.has(logical)).length;
  assertCompletePassCosts(
    costInputs,
    (pass) =>
      (passNames.includes(pass)
        ? logicals.length - cookedWorlds.size - (failed.length - failedWorlds)
        : 0) + (terrainPassNames.includes(pass) ? cookedWorlds.size - failedWorlds : 0),
  );
  const passCosts = buildPassCostRows(costInputs);
  const lost = layout.surfaceLock
    ? await checkAssetLock(
        healthInputs,
        path.join(path.dirname(layout.sourceRoot), ASSET_LOCK_NAME),
      )
    : [];
  const report = await runHealthReport(healthInputs, layout.targets, lost);
  for (const line of formatHealthReport(report)) console.log(line);
  for (const line of formatAudioSizes(audioRows)) console.log(line);
  for (const line of formatTextureSizes(textureRows)) console.log(line);
  for (const line of formatModelSizes(modelRows)) console.log(line);
  for (const line of formatTextureBudget(modelRows)) console.log(line);
  const rungs = [
    ...textureRows.map((row) => row.format ?? "none"),
    ...modelRows.flatMap((row) => Object.values(row.embeddedTextures?.formats ?? {})),
  ];
  if (rungs.length > 0) console.log(formatTextureRungs(rungs));
  const qualityScores = [
    ...textureRows.flatMap((row) => (row.quality === undefined ? [] : [row.quality])),
    ...modelRows.flatMap((row) => Object.values(row.embeddedTextures?.quality ?? {})),
  ];
  if (qualityScores.length > 0) console.log(formatTextureQualityTotals(qualityScores));
  const dedupe: IModelDedupeSummary | undefined =
    modelSources.length === 0
      ? undefined
      : {
          cooked: modelSources.length - modelCanonicalOf.size,
          savedBytes: dedupeSavedBytes,
          sources: modelSources.length,
        };
  if (dedupe !== undefined) console.log(formatModelDedupe(dedupe));
  const standaloneEntries = Object.values(entries).filter(
    (entry) => entry.kind === "texture" || entry.kind === "audio",
  );
  const standaloneOutputBytes = new Map<string, number>();
  let standaloneLogicalBytes = 0;
  for (const entry of standaloneEntries) {
    standaloneLogicalBytes += entry.bytes;
    if (!standaloneOutputBytes.has(entry.output)) {
      standaloneOutputBytes.set(entry.output, entry.bytes);
    }
  }
  const standaloneDedupe: IStandaloneDedupeSummary | undefined =
    standaloneLogicals.length === 0
      ? undefined
      : {
          bypassReason: standaloneBypassReason,
          logicalBytes: standaloneLogicalBytes,
          outputs: standaloneOutputBytes.size,
          physicalBytes: [...standaloneOutputBytes.values()].reduce(
            (total, bytes) => total + bytes,
            0,
          ),
          skippedJobs: standaloneSkippedJobs,
          sources: standaloneEntries.length,
        };
  if (standaloneDedupe !== undefined) console.log(formatStandaloneDedupe(standaloneDedupe));
  if (
    isRecord(options.config) &&
    isRecord(options.config.models) &&
    options.config.models.sharedImages === false
  ) {
    const embeddedBytes = modelRows.reduce(
      (total, row) => total + (row.embeddedTextures?.bytesAfter ?? 0),
      0,
    );
    console.log(
      `TN_ASSETS_SHARED_IMAGES_DISABLED: assets.models.sharedImages=false; ${modelRows.length} model(s), ${embeddedBytes} image bytes embedded separately; duplicates are not shared.`,
    );
  }
  const skippedCompression = skippedCompressionRows(entries, layout);
  for (const line of formatPassCosts(passCosts)) console.log(line);
  for (const line of formatSkippedCompression(skippedCompression)) console.log(line);
  const budgetReport = await measureBudget(
    entries,
    layout.outputRoot,
    layout.runtimeDecoderCapabilities,
    layout.budget,
    receiptOutputs,
  );
  for (const line of formatBudget(budgetReport)) console.log(line);
  assertBudget(budgetReport);
  if (report.failed) {
    const lostAssets = [...new Set(lost.map((finding) => `${finding.asset}: ${finding.message}`))];
    if (lostAssets.length > 0) throw new Error(`TN_ASSETS_LOST: ${lostAssets.join("; ")}`);
    const failedAssets = report.findings
      .filter((finding) => finding.grade === "fail")
      .map((finding) => finding.asset);
    throw new Error(
      `TN_ASSETS_HEALTH_FAILED: ${failedAssets.length} declared asset target(s) exceeded: ${[...new Set(failedAssets)].join(", ")}`,
    );
  }
  const currentReceiptPaths = new Set(receiptOutputs.map((output) => output.path));
  await assertNoUndeclaredOutputs(
    layout.outputRoot,
    currentReceiptPaths,
    runStart,
    writtenBefore,
    existingBefore,
  );
  const staleOutputs = await resolveStaleReceiptOutputs(
    layout.outputRoot,
    new Set([...writtenBefore, ...pendingPaths]),
    currentReceiptPaths,
  );
  // An invalid old receipt must not replace the last successful manifest with a manifest for a
  // cook that cannot commit. Validation is complete before this publication point.
  await writeManifest(manifestPath, layout.outputRoot, previous.raw, entries);
  for (const target of staleOutputs) await rm(target, { force: true });
  // Publish success only after cleanup. If validation/deletion fails, the old receipt and pending
  // journal jointly retain ownership for a reliable retry.
  const receipt = await writeReceipt(layout.outputRoot, receiptOutputs);
  await rm(pendingReceiptPath, { force: true });
  const concurrencyUsed = pool === undefined ? 1 : Math.min(concurrency, logicals.length);
  const shared = {
    concurrencyUsed,
    ...(dedupe === undefined ? {} : { dedupe }),
    ...(standaloneDedupe === undefined ? {} : { standaloneDedupe }),
    passCosts,
    receipt,
    skipped,
    skippedCompression,
    written,
    ...(failed.length === 0 ? {} : { failed }),
  };
  return options.health === true ? { ...shared, report } : shared;
}
