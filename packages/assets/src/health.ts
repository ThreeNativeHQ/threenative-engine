import path from "node:path";
import { type Document, ImageUtils, type Node } from "@gltf-transform/core";
import { getBounds } from "@gltf-transform/functions";
import { Box3, Matrix4, Vector3 } from "three";
import {
  type AssetKind,
  type IAssetHealthConfig,
  type IAssetTargets,
  classify,
} from "./compile-types.js";
import { createGltfReader, readGltfDocument } from "./gltf-io.js";
import { globMatch } from "./passes/glob.js";
import { parsePng } from "./png.js";

export type AssetFindingGrade = "fail" | "ok" | "warn";

export interface IAssetFinding {
  readonly asset: string;
  readonly grade: AssetFindingGrade;
  readonly id: string;
  readonly message: string;
  readonly subject?: string;
  readonly target?: number;
  readonly value: boolean | number | string;
}

export interface ITextureStats {
  readonly alpha: boolean;
  readonly height: number;
  readonly powerOfTwo: boolean;
  readonly width: number;
}

export interface IModelStats {
  readonly animationClips: number;
  readonly colliderPresent: boolean;
  readonly materials: number;
  readonly rootMotion: boolean;
  readonly textures: readonly ITextureStats[];
  readonly triangles: number;
}

export interface IAssetHealthEntry {
  readonly asset: string;
  readonly kind: AssetKind;
  readonly license: string;
  readonly origin: AssetOrigin;
  readonly licenseDetails?: IAssetLicenseDetails;
  readonly model?: IModelStats;
  readonly texture?: ITextureStats;
}

export interface IAssetHealthReport {
  readonly entries: readonly IAssetHealthEntry[];
  readonly failed: boolean;
  readonly findings: readonly IAssetFinding[];
  readonly summary: Readonly<Record<AssetFindingGrade, number>>;
}

export interface IAssetHealthInput {
  readonly data: Buffer;
  /** Contents of the adjacent source-side licence record, when present. */
  readonly licenseSidecar?: Buffer;
  readonly logicalPath: string;
  /** Compiler-owned model output, when an imported source's GLB references shared images. */
  readonly modelPath?: string;
}

interface IParsedModel {
  readonly license: string;
  readonly model: IModelStats;
  readonly bounds: { readonly longestAxis: number; readonly minY: number } | undefined;
}

export const LICENSE_SIDECAR_SUFFIX = ".license.json";
const ORIGINS = [
  "cc0",
  "cc-by",
  "user",
  "ai-generated",
  "procedural",
  "marketplace",
  "unknown",
] as const;
const LICENSES: ReadonlySet<string> = new Set([
  "cc0",
  "cc-by",
  "cc-by-sa",
  "cc-by-nc",
  "cc-by-nd",
  "editorial",
  "proprietary",
  "ai-generated",
  "mit",
  "ofl",
  "unknown",
]);
const LICENSE_TEXT_FIELDS = [
  "licenseUrl",
  "author",
  "attribution",
  "source",
  "sourceUrl",
  "acquiredAt",
] as const;

export type AssetOrigin = (typeof ORIGINS)[number];

export interface IAssetLicenseDetails {
  readonly author: string;
  readonly attribution: string;
  readonly licenseUrl: string;
  readonly source: string;
  readonly sourceUrl: string;
  readonly commercialUse: "yes" | "no" | "unknown";
  readonly allowNonCommercial: boolean;
  readonly acquiredAt: string;
}

function readLicense(
  input: IAssetHealthInput,
): Pick<IAssetHealthEntry, "license" | "origin" | "licenseDetails"> | undefined {
  if (input.licenseSidecar === undefined) return undefined;
  try {
    const raw: unknown = JSON.parse(input.licenseSidecar.toString("utf8"));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new Error("expected an object");
    const record = raw as Record<string, unknown>;
    const { origin, license, commercialUse, allowNonCommercial, acquiredAt } = record;
    if (
      record.schema !== "threenative.license/v1" ||
      record.file !== path.posix.basename(input.logicalPath) ||
      typeof license !== "string" ||
      !LICENSES.has(license) ||
      (commercialUse !== "yes" && commercialUse !== "no" && commercialUse !== "unknown") ||
      typeof allowNonCommercial !== "boolean" ||
      LICENSE_TEXT_FIELDS.some(
        (key) => typeof record[key] !== "string" || (record[key] as string).trim() === "",
      ) ||
      (acquiredAt !== "unknown" && !Number.isFinite(Date.parse(acquiredAt as string)))
    ) {
      throw new Error("expected a complete threenative.license/v1 record for this file");
    }
    const recognizedOrigin = ORIGINS.find((value) => value === origin);
    if (recognizedOrigin === undefined) throw new Error("unrecognised origin");
    const { attribution, author, licenseUrl, source, sourceUrl } = record as Record<
      (typeof LICENSE_TEXT_FIELDS)[number],
      string
    >;
    return {
      license,
      origin: recognizedOrigin,
      licenseDetails: {
        attribution,
        author,
        licenseUrl,
        source,
        sourceUrl,
        commercialUse,
        allowNonCommercial,
        acquiredAt: acquiredAt as string,
      },
    };
  } catch (error) {
    throw new Error(
      `TN_ASSETS_LICENSE_INVALID: ${input.logicalPath}${LICENSE_SIDECAR_SUFFIX}: ${messageOf(error)}`,
    );
  }
}

const UNKNOWN_LICENSE = "unknown";
const MODE_TRIANGLES = 4;
const MODE_TRIANGLE_STRIPS = 5;
const MODE_TRIANGLE_FANS = 6;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

function carriedLicense(asset: { readonly copyright?: string }): string {
  const copyright = asset.copyright?.trim();
  return copyright !== undefined && copyright.length > 0 ? copyright : UNKNOWN_LICENSE;
}

/** Godot import convention (`-col`, `-colonly`, `-convcolonly`) plus any explicit "collider". */
function marksCollider(name: string): boolean {
  return /collider/iu.test(name) || /(?:^|[-_. ])col(?:only|convcolonly|convcol)?$/iu.test(name);
}

/**
 * The container a JPEG or PNG carries, from its own signature and header.
 * @situation label a texture whose bytes arrive without a declared MIME
 * @constraint bytes that are neither a readable JPEG nor a checksum-clean PNG return undefined
 * @example const mime = sniffImageMime(bytes) ?? "image/jpeg";
 */
export function sniffImageMime(bytes: Buffer): "image/jpeg" | "image/png" | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return parsePng(bytes) === undefined ? undefined : "image/png";
}

/** Shared with the KTX2 texture pass, which picks its codec from the alpha channel it reports. */
export function textureStats(bytes: Buffer, mimeType?: string): ITextureStats {
  const mime = mimeType ?? sniffImageMime(bytes);
  let width = 0;
  let height = 0;
  let alpha = false;
  if (mime !== undefined) {
    if (mime === "image/png") {
      const png = parsePng(bytes);
      if (png !== undefined) {
        ({ height, width } = png);
        alpha = png.hasAlpha;
      }
    } else {
      try {
        const size = ImageUtils.getSize(bytes, mime);
        if (size !== null) [width, height] = size;
      } catch {
        // Unreadable image headers stay at zero and are reported as-is; hard failures
        // belong to the decode passes of later PRDs.
      }
    }
  }
  return {
    alpha,
    height,
    powerOfTwo: isPowerOfTwo(width) && isPowerOfTwo(height),
    width,
  };
}

async function parseModel(
  data: Buffer,
  logicalPath: string,
  modelPath?: string,
): Promise<Document> {
  // Share the codec-aware reader with the model pass, including when models: "none" skips the
  // cook. An unregistered texture extension or missing Meshopt decoder is not a health finding.
  try {
    const io = await createGltfReader(data);
    return modelPath === undefined ? await readGltfDocument(io, data) : await io.read(modelPath);
  } catch (error) {
    throw new Error(
      `TN_ASSETS_MODEL_UNREADABLE: could not parse '${logicalPath}' for the health report: ${messageOf(error)}. External buffer or image URIs are not measured; use a self-contained .glb.`,
    );
  }
}

function primitiveTriangles(
  mode: number,
  indices: number | undefined,
  vertices: number | undefined,
): number {
  const drawn = indices ?? vertices ?? 0;
  if (mode === MODE_TRIANGLES) return Math.floor(drawn / 3);
  if (mode === MODE_TRIANGLE_STRIPS || mode === MODE_TRIANGLE_FANS) return Math.max(0, drawn - 2);
  return 0;
}

/** glTF skin matrices map a mesh position directly into world space in the authored pose. */
function expandNodeBounds(node: Node, box: Box3): void {
  const mesh = node.getMesh();
  if (mesh === null) return;
  const skin = node.getSkin();
  const inverses = skin?.getInverseBindMatrices();
  const inverse = new Matrix4();
  const matrix = new Matrix4().fromArray(node.getWorldMatrix());
  const skinMatrices = skin?.listJoints().map((joint, index) => {
    if (inverses != null) inverse.fromArray(inverses.getElement(index, []));
    return new Matrix4().fromArray(joint.getWorldMatrix()).multiply(inverse);
  });
  const local = new Vector3();
  const position = new Vector3();
  const part = new Vector3();
  const coords: number[] = [];
  const jointIds: number[] = [];
  const weights: number[] = [];
  for (const primitive of mesh.listPrimitives()) {
    const positions = primitive.getAttribute("POSITION");
    if (positions === null) continue;
    const joints = primitive.getAttribute("JOINTS_0");
    const influence = primitive.getAttribute("WEIGHTS_0");
    const indices = primitive.getIndices();
    const count = indices?.getCount() ?? positions.getCount();
    for (let element = 0; element < count; element += 1) {
      const index = indices?.getScalar(element) ?? element;
      local.fromArray(positions.getElement(index, coords));
      if (skinMatrices === undefined || joints === null || influence === null) {
        box.expandByPoint(position.copy(local).applyMatrix4(matrix));
        continue;
      }
      joints.getElement(index, jointIds);
      influence.getElement(index, weights);
      position.set(0, 0, 0);
      let total = 0;
      for (const [slot, weight] of weights.entries()) {
        if (weight === 0) continue;
        const joint = skinMatrices[jointIds[slot] ?? -1];
        if (joint === undefined) throw new Error("Invalid glTF skin joint index");
        position.addScaledVector(part.copy(local).applyMatrix4(joint), weight);
        total += weight;
      }
      if (total > 0) box.expandByPoint(position.multiplyScalar(1 / total));
    }
  }
}

function sceneBounds(root: ReturnType<Document["getRoot"]>) {
  return root
    .listScenes()
    .map((scene) => {
      if (root.listSkins().length === 0) return getBounds(scene);
      const bounds = new Box3();
      scene.traverse((node) => expandNodeBounds(node, bounds));
      return { min: bounds.min.toArray(), max: bounds.max.toArray() };
    })
    .filter(({ min, max }) => min.every(Number.isFinite) && max.every(Number.isFinite));
}

async function parseModelStats(
  data: Buffer,
  logicalPath: string,
  modelPath?: string,
): Promise<IParsedModel> {
  const root = (await parseModel(data, logicalPath, modelPath)).getRoot();
  let triangles = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      triangles += primitiveTriangles(
        prim.getMode(),
        prim.getIndices()?.getCount(),
        prim.getAttribute("POSITION")?.getCount(),
      );
    }
  }
  const colliderPresent =
    [...root.listNodes(), ...root.listMeshes()].some((property) =>
      marksCollider(property.getName() ?? ""),
    ) || root.listScenes().some((scene) => marksCollider(scene.getName() ?? ""));
  const rootNodes = new Set(root.listScenes().flatMap((scene) => scene.listChildren()));
  let rootMotion = false;
  for (const animation of root.listAnimations()) {
    for (const channel of animation.listChannels()) {
      const targetNode = channel.getTargetNode();
      if (channel.getTargetPath() === "translation" && targetNode && rootNodes.has(targetNode)) {
        rootMotion = true;
      }
    }
  }
  const textures = root.listTextures().map((texture) => {
    const image = texture.getImage();
    const bytes = image
      ? Buffer.from(image.buffer, image.byteOffset, image.byteLength)
      : Buffer.alloc(0);
    return textureStats(bytes, texture.getMimeType());
  });
  const bounds = sceneBounds(root);
  return {
    bounds:
      bounds.length === 0
        ? undefined
        : {
            longestAxis: Math.max(
              ...bounds.flatMap(({ min, max }) => [
                max[0] - min[0],
                max[1] - min[1],
                max[2] - min[2],
              ]),
            ),
            minY: Math.min(...bounds.map(({ min }) => min[1])),
          },
    license: carriedLicense(root.getAsset()),
    model: {
      animationClips: root.listAnimations().length,
      colliderPresent,
      materials: root.listMaterials().length,
      rootMotion,
      textures,
      triangles,
    },
  };
}

interface IDraft {
  entries: IAssetHealthEntry[];
  findings: IAssetFinding[];
}

function budgeted(
  draft: IDraft,
  id: string,
  asset: string,
  value: number,
  noun: string,
  target: number | undefined,
  overrideGlob?: string,
): void {
  const exceeded = target !== undefined && value > target;
  draft.findings.push({
    asset,
    grade: exceeded ? "fail" : "ok",
    id,
    ...(target === undefined ? {} : { target }),
    message: `${value} ${noun}${exceeded ? `, above the target of ${target}` : ""}${overrideGlob === undefined ? "" : ` (assets.health.overrides: ${overrideGlob}, max ${target})`}`,
    value,
  });
}

function textureFindings(
  draft: IDraft,
  asset: string,
  subject: string,
  texture: ITextureStats,
  targets: IAssetTargets,
): void {
  const readable = texture.width > 0 && texture.height > 0;
  const dimensionText = readable ? `${texture.width}x${texture.height}` : "unknown";
  const exceeded =
    targets.maxTextureDimension !== undefined &&
    readable &&
    Math.max(texture.width, texture.height) > targets.maxTextureDimension;
  draft.findings.push({
    asset,
    grade: exceeded ? "fail" : "ok",
    id: "texture.dimensions",
    ...(targets.maxTextureDimension === undefined ? {} : { target: targets.maxTextureDimension }),
    message: readable
      ? `${dimensionText} pixels${exceeded ? `, above the declared target of ${targets.maxTextureDimension}` : ""}`
      : "dimensions unknown",
    subject,
    value: dimensionText,
  });
  if (!readable) return;
  draft.findings.push({
    asset,
    grade: texture.powerOfTwo ? "ok" : "warn",
    id: "texture.powerOfTwo",
    message: texture.powerOfTwo ? "power-of-two dimensions" : "dimensions are not power-of-two",
    subject,
    value: texture.powerOfTwo,
  });
  draft.findings.push({
    asset,
    grade: "ok",
    id: "texture.alpha",
    message: texture.alpha ? "alpha channel present" : "no alpha channel",
    subject,
    value: texture.alpha,
  });
}

function conventionFinding(
  draft: IDraft,
  asset: string,
  id: "scale" | "grounding",
  value: number,
  issue: string | undefined,
  config: IAssetHealthConfig,
): void {
  const projectAllow = config.allow?.includes(id) === true;
  const globAllow =
    config.overrides
      ?.find(({ allow, glob }) => allow !== undefined && globMatch(glob, asset))
      ?.allow?.includes(id) === true;
  const allowed = projectAllow || globAllow;
  const override = projectAllow ? "assets.health.allow" : "assets.health.overrides[].allow";
  draft.findings.push({
    asset,
    id,
    value,
    grade: issue === undefined ? "ok" : allowed ? "warn" : "fail",
    message: `${issue ?? `${id} measured: ${value.toFixed(3)}`}${
      allowed
        ? ` (allowed by ${override}: ["${id}"])`
        : issue === undefined
          ? ""
          : ` (override with assets.health.allow: ["${id}"])`
    }`,
  });
}

async function measureAsset(
  draft: IDraft,
  input: IAssetHealthInput,
  targets: IAssetTargets,
  config: IAssetHealthConfig,
): Promise<IAssetHealthEntry> {
  const kind = classify(input.logicalPath);
  const licenseInfo = readLicense(input);
  if (kind === "model") {
    const { bounds, license, model } = await parseModelStats(
      input.data,
      input.logicalPath,
      input.modelPath,
    );
    if (bounds !== undefined) {
      const { longestAxis, minY } = bounds;
      conventionFinding(
        draft,
        input.logicalPath,
        "scale",
        longestAxis,
        longestAxis >= 100
          ? `likely centimetres (longest axis ${longestAxis.toFixed(3)}); export in metres with normaliseToMetres or correct the source scale`
          : undefined,
        config,
      );
      conventionFinding(
        draft,
        input.logicalPath,
        "grounding",
        minY,
        minY < -0.01
          ? `minY ${minY.toFixed(3)} is below its floor at y=0; move the source pivot or use GroundSnap at placement`
          : undefined,
        config,
      );
    }
    const override = config.overrides?.find(
      ({ glob, maxTriangles }) => maxTriangles !== undefined && globMatch(glob, input.logicalPath),
    );
    budgeted(
      draft,
      "triangles",
      input.logicalPath,
      model.triangles,
      "triangles",
      override?.maxTriangles ?? targets.maxTriangles,
      override?.maxTriangles === undefined ? undefined : override.glob,
    );
    budgeted(
      draft,
      "materials",
      input.logicalPath,
      model.materials,
      "material(s)",
      targets.maxMaterials,
    );
    draft.findings.push({
      asset: input.logicalPath,
      grade: model.colliderPresent ? "ok" : "warn",
      id: "collider",
      message: model.colliderPresent
        ? "collider node present"
        : "no collider found (name a node or mesh '-col' or 'collider')",
      value: model.colliderPresent,
    });
    draft.findings.push({
      asset: input.logicalPath,
      grade: "ok",
      id: "rootMotion",
      message: model.rootMotion
        ? "root motion detected in an animation clip"
        : "no root motion detected",
      value: model.rootMotion,
    });
    model.textures.forEach((texture, index) => {
      textureFindings(draft, input.logicalPath, `tex${index}`, texture, targets);
    });
    return {
      asset: input.logicalPath,
      kind,
      model,
      ...(licenseInfo ?? { license, origin: "unknown" }),
    };
  }
  if (kind === "texture") {
    const texture = textureStats(input.data);
    textureFindings(draft, input.logicalPath, "tex0", texture, targets);
    return {
      asset: input.logicalPath,
      kind,
      texture,
      ...(licenseInfo ?? { license: UNKNOWN_LICENSE, origin: "unknown" }),
    };
  }
  return {
    asset: input.logicalPath,
    kind,
    ...(licenseInfo ?? { license: UNKNOWN_LICENSE, origin: "unknown" }),
  };
}

/**
 * Measures every compiled asset and grades findings against the declared targets.
 * Measures scale and grounding by default. Explicit allows keep measurements visible.
 */
export async function runHealthReport(
  inputs: readonly IAssetHealthInput[],
  targets: IAssetTargets = {},
  config: IAssetHealthConfig & { readonly release?: boolean } = {},
): Promise<IAssetHealthReport> {
  const draft: IDraft = { entries: [], findings: [] };
  for (const input of inputs) {
    const entry = await measureAsset(draft, input, targets, config);
    draft.entries.push(entry);
    const restricted =
      entry.licenseDetails?.commercialUse === "no" ||
      /\b(?:cc[- ]by[- ](?:nc|nd)|non[- ]?commercial|no[- ]derivatives|editorial)\b/iu.test(
        entry.license,
      );
    const allowed = entry.licenseDetails?.allowNonCommercial === true;
    draft.findings.push({
      asset: input.logicalPath,
      grade: restricted
        ? config.release !== false && !allowed
          ? "fail"
          : "warn"
        : entry.license.toLowerCase() === UNKNOWN_LICENSE
          ? "warn"
          : "ok",
      id: "license",
      message: restricted
        ? `license: ${entry.license} (restricted; ${
            allowed
              ? "allowed by the sidecar's allowNonCommercial override"
              : "release requires an explicit allowNonCommercial override in the licence sidecar"
          })`
        : `license: ${entry.license}`,
      value: entry.license,
    });
  }
  const summary: Record<AssetFindingGrade, number> = { fail: 0, ok: 0, warn: 0 };
  for (const finding of draft.findings) summary[finding.grade] += 1;
  return { ...draft, failed: summary.fail > 0, summary };
}

/** The person-readable form printed by the compile step, one line per finding plus a summary. */
export function formatHealthReport(report: IAssetHealthReport): readonly string[] {
  const lines = report.findings.map((finding) => {
    const where =
      finding.subject === undefined ? finding.asset : `${finding.asset} ${finding.subject}`;
    return `[${finding.grade}] ${where}: ${finding.message}`;
  });
  const { fail, ok, warn } = report.summary;
  lines.push(
    `asset health: ${report.entries.length} asset(s), ${ok} ok, ${warn} warn, ${fail} fail`,
  );
  return lines;
}
