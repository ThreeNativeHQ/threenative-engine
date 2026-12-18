import { strToU8, zipSync } from "fflate";
import { sha256Hex } from "../../sha256.js";
import { epicNotice, zipDate } from "./export-terms.js";
import {
  checkProjectEntries,
  projectHash,
  projectZipLimit,
  readProjectZip,
} from "./project-zip.js";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
interface IProjectDocument {
  [key: string]: Json | undefined;
  version: 3;
}

interface IHumanoitProject {
  project: IProjectDocument;
  assets: ReadonlyMap<string, Uint8Array>;
  thumbnail?: Uint8Array;
}

const libraries = [
  ["faces.json", "faceLibrary", "faceLibraryHash"],
  ["lips.json", "lipLibrary", "lipLibraryHash"],
  ["wardrobe.json", "wardrobe", "wardrobeHash"],
] as const;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safe(value: unknown, depth = 0): Json {
  if (depth > 18) throw Error("Project JSON nesting is too deep.");
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((item) => safe(item, depth + 1));
  if (record(value) && [null, Object.prototype].includes(Object.getPrototypeOf(value))) {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, item]) => {
        if (key === "__proto__" || key === "constructor" || key === "prototype")
          throw Error(`Unsafe project JSON field: ${key}`);
        return item === undefined ? [] : [[key, safe(item, depth + 1)]];
      }),
    );
  }
  throw Error("Invalid project JSON value.");
}

function decode(data: Uint8Array): Json {
  return safe(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)));
}

function document(value: Json): IProjectDocument {
  if (
    !record(value) ||
    value.version !== 3 ||
    !((typeof value.preset === "string" && value.preset) || record(value.targets))
  )
    throw Error("Expected a Humanoit v3 project with a preset or targets.");
  return value as IProjectDocument;
}

function references(project: IProjectDocument): Set<string> {
  const ids = new Set<string>();
  if (project.attachments === undefined) return ids;
  if (!record(project.attachments)) throw Error("Invalid project attachments.");
  for (const item of Object.values(project.attachments)) {
    if (!record(item) || typeof item.id !== "string" || !projectHash.test(item.id))
      throw Error("Invalid project attachment hash.");
    ids.add(item.id);
  }
  return ids;
}

function thumbnail(data: Uint8Array | undefined) {
  if (data !== undefined && (data[0] !== 0xff || data[1] !== 0xd8))
    throw Error("Invalid project JPEG thumbnail.");
}

/**
 * Reads a Humanoit v3 ZIP and verifies its SHA-256 content-addressed payloads.
 * @situation import a local editable character project without trusting ZIP or JSON metadata
 * @requires npm i @threenative/metahuman
 * @example const { project, assets } = await readHumanoitProject(fileBytes);
 */
export async function readHumanoitProject(bytes: Uint8Array): Promise<IHumanoitProject> {
  const files = readProjectZip(bytes);
  const project = document(decode(files.get("project.json") as Uint8Array));
  for (const [path, key, hash] of libraries) {
    const data = files.get(path);
    if (data !== undefined || project[hash] !== undefined) {
      if (!data || project[key] !== undefined || (await sha256Hex(data)) !== project[hash])
        throw Error(`Project library hash mismatch: ${path}`);
      project[key] = decode(data);
      delete project[hash];
    }
  }
  const assets = new Map<string, Uint8Array>();
  const ids = references(project);
  for (const [name, data] of files) {
    if (!name.startsWith("assets/")) continue;
    const id = name.slice(7);
    if (!ids.has(id) || (await sha256Hex(data)) !== id)
      throw Error(`Project attachment hash mismatch: ${name}`);
    assets.set(id, data);
  }
  if (assets.size !== ids.size) throw Error("Missing project attachment hash payload.");
  const image = files.get("thumbnail.jpg");
  thumbnail(image);
  return { project, assets, ...(image && { thumbnail: image }) };
}

/**
 * Writes a deterministic Humanoit v3 project ZIP with SHA-256 library and attachment identifiers.
 * @situation save editable studio state and its attachments for a later session
 * @requires npm i @threenative/metahuman
 * @example const bytes = await writeHumanoitProject({ project: { version: 3, preset: "custom" }, assets: new Map() });
 */
export async function writeHumanoitProject(input: IHumanoitProject): Promise<Uint8Array> {
  const project = document(safe(input.project));
  const ids = references(project);
  const assets = input.assets;
  if (ids.size !== assets.size)
    throw Error("Project attachment set does not match its references.");
  const files = new Map<string, Uint8Array>();
  for (const [path, key, hash] of libraries) {
    if (project[hash] !== undefined) throw Error(`Reserved project hash field: ${hash}`);
    const value = project[key];
    if (value === undefined) continue;
    files.set(path, strToU8(JSON.stringify(value)));
    delete project[key];
    project[hash] = "0".repeat(64);
  }
  for (const id of [...ids].sort()) {
    const data = assets.get(id);
    if (!data) throw Error(`Missing project attachment hash payload: ${id}`);
    files.set(`assets/${id}`, data);
  }
  thumbnail(input.thumbnail);
  if (input.thumbnail) files.set("thumbnail.jpg", input.thumbnail);
  if (project.engine === "epic") project.exportNotice = epicNotice;
  files.set("project.json", strToU8(JSON.stringify(project)));
  checkProjectEntries(Array.from(files, ([name, data]) => [name, data.length]));
  for (const [name, data] of files) files.set(name, data.slice());
  for (const [path, , hash] of libraries) {
    const data = files.get(path);
    if (data) project[hash] = await sha256Hex(data);
  }
  for (const id of ids)
    if ((await sha256Hex(files.get(`assets/${id}`) as Uint8Array)) !== id)
      throw Error(`Project attachment hash mismatch: ${id}`);
  files.set("project.json", strToU8(JSON.stringify(project)));
  // Stored entries keep every emitted project inside the reader's 200× guard.
  const zipBytes =
    22 +
    Array.from(files).reduce((size, [name, data]) => size + 76 + 2 * name.length + data.length, 0);
  if (zipBytes > projectZipLimit) throw Error("Project ZIP exceeds 256 MB.");
  return zipSync(Object.fromEntries(files), { level: 0, mtime: zipDate });
}
