import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { classify } from "./compile-types.js";
import {
  type IAssetFinding,
  type IAssetHealthInput,
  documentTriangles,
  parseModel,
} from "./health.js";
import { measureSurfaces } from "./surface-health.js";

/** Shares of the covered area, 0 to 1. Absent when the map is in a container nobody reads here. */
interface ILockedMaterial {
  readonly relief?: number;
  readonly shine?: number;
}

interface ILockedModel {
  readonly clips: readonly string[];
  readonly materials: Readonly<Record<string, ILockedMaterial>>;
  readonly sha256: string;
  readonly triangles: number;
}

interface IAssetLock {
  readonly models: Readonly<Record<string, ILockedModel>>;
  readonly version: 1;
}

export const ASSET_LOCK_NAME = "assets.lock.json";
/** A re-export or another codec moves a share by a few points. */
const LOST_SHARE = 0.1;
const LOST_TRIANGLES = 0.5;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function readLock(lockPath: string): Promise<{ lock: IAssetLock; text: string }> {
  let text: string;
  try {
    text = await readFile(lockPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { lock: { models: {}, version: 1 }, text: "" };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = undefined;
  }
  const valid =
    isRecord(raw) &&
    raw.version === 1 &&
    isRecord(raw.models) &&
    Object.values(raw.models).every(
      (model) =>
        isRecord(model) &&
        typeof model.sha256 === "string" &&
        typeof model.triangles === "number" &&
        Array.isArray(model.clips) &&
        isRecord(model.materials) &&
        Object.values(model.materials).every(isRecord),
    );
  if (!valid) {
    throw new Error(
      `TN_ASSETS_LOCK_INVALID: '${lockPath}' is not an asset lock. Restore it from version control, or delete it to record the models again.`,
    );
  }
  return { lock: raw as unknown as IAssetLock, text };
}

const share = (bare: number | undefined): number | undefined =>
  bare === undefined ? undefined : Math.round((1 - bare) * 100) / 100;

async function describeModel(input: IAssetHealthInput, sha256: string): Promise<ILockedModel> {
  const document = await parseModel(input.data, input.logicalPath, input.modelPath);
  const materials: Record<string, ILockedMaterial> = {};
  for (const surface of await measureSurfaces(document, input.logicalPath)) {
    const relief = share(surface.flat);
    const shine = share(surface.uniform);
    let name = surface.material;
    for (let twin = 2; materials[name] !== undefined; twin += 1) {
      name = `${surface.material} #${String(twin)}`;
    }
    materials[name] = {
      ...(relief === undefined ? {} : { relief }),
      ...(shine === undefined ? {} : { shine }),
    };
  }
  return {
    clips: document
      .getRoot()
      .listAnimations()
      .map((clip) => clip.getName())
      .sort(),
    materials,
    sha256,
    triangles: documentTriangles(document),
  };
}

const percent = (value: number): string => `${String(Math.round(value * 100))}%`;

/** What the new version of a model no longer has. */
function losses(before: ILockedModel, now: ILockedModel): readonly string[] {
  const lost: string[] = [];
  const renamed = Object.keys(now.materials).some((name) => before.materials[name] === undefined);
  for (const [name, was] of Object.entries(before.materials)) {
    const is = now.materials[name];
    if (is === undefined) {
      if (!renamed) lost.push(`material '${name}' is gone`);
      continue;
    }
    for (const [key, noun] of [
      ["relief", "relief (normal map)"],
      ["shine", "varying shine (roughness map)"],
    ] as const) {
      const from = was[key];
      const to = is[key];
      if (from !== undefined && to !== undefined && from - to > LOST_SHARE) {
        lost.push(
          `material '${name}' had ${noun} on ${percent(from)} of its area, now ${percent(to)}`,
        );
      }
    }
  }
  if (now.triangles < before.triangles * LOST_TRIANGLES) {
    lost.push(`${String(before.triangles)} triangles became ${String(now.triangles)}`);
  }
  const clips = before.clips.filter((clip) => !now.clips.includes(clip));
  if (clips.length > 0) lost.push(`missing clip(s): ${clips.join(", ")}`);
  return lost;
}

/**
 * Compares every model with the version the lock recorded, and records what is new or better.
 * A loss is a `fail` finding, and the lock then keeps the old record for every model.
 */
export async function checkAssetLock(
  inputs: readonly IAssetHealthInput[],
  lockPath: string,
): Promise<readonly IAssetFinding[]> {
  const { lock, text } = await readLock(lockPath);
  // A model that this build left out, by an error or an `exclude`, keeps its record.
  const models: Record<string, ILockedModel> = { ...lock.models };
  const findings: IAssetFinding[] = [];
  const ordered = inputs
    .filter((input) => classify(input.logicalPath) === "model")
    .sort((a, b) => (a.logicalPath < b.logicalPath ? -1 : 1));
  for (const input of ordered) {
    const before = lock.models[input.logicalPath];
    const sha256 = createHash("sha256").update(input.data).digest("hex");
    if (before?.sha256 === sha256) {
      models[input.logicalPath] = before;
      continue;
    }
    const now = await describeModel(input, sha256);
    models[input.logicalPath] = now;
    for (const lost of before === undefined ? [] : losses(before, now)) {
      findings.push({
        asset: input.logicalPath,
        grade: "fail",
        id: "lost",
        message: `${lost}. Restore it in the source, or delete '${input.logicalPath}' from ${path.basename(lockPath)} to accept the new version`,
        value: true,
      });
    }
  }
  if (findings.length > 0 || (ordered.length === 0 && text === "")) return findings;
  const sorted = Object.fromEntries(Object.entries(models).sort(([a], [b]) => (a < b ? -1 : 1)));
  const next = `${JSON.stringify({ models: sorted, version: 1 } satisfies IAssetLock, null, 2)}\n`;
  if (next !== text) {
    const temporary = `${lockPath}.${String(process.pid)}.tmp`;
    await writeFile(temporary, next);
    await rename(temporary, lockPath);
  }
  return findings;
}
