import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import denied from "./fixtures/character-provenance/blocked-hashes.json" with { type: "json" };

interface IFingerprints {
  readonly sha1: readonly string[];
  readonly sha256: readonly string[];
  readonly gitBlobs: readonly string[];
}

const reviewed = new Map([
  ["fixtures/synthetic.dna", "4e0a83427eb7b42f7258dc9597ed46f2ebeca19629f94aad78fb5a17e3352913"],
  [
    "fixtures/synthetic-mhr.fmr",
    "3bd9d4c604c9d1054c68716d16e64f084caadf01798b530bbcf24b88607e765b",
  ],
  ["wasm/riglogic.wasm", "17af572313bb5b53b88d8b579deeb5db8a6853eb2d933b78a261fe31c32b141a"],
  [
    "wasm/hair/mesh_to_groom.wasm",
    "641f829e602f34b8dd2b37e3d0a68d4a5a12365509c8f2c174701031d4086a25",
  ],
  [
    "wasm/hair/mesh_to_groom_64.wasm",
    "5f59dca1d33b3ac7d3ec1007347592279ffd31c3a018916e520e020802c63c52",
  ],
]);
const authoredUnrealFixture = "packages/raw-unreal/fixtures/SM_cube.uasset";
const authoredUnrealFixtureHash =
  "6302cfb9f81d1e71f1f5386c8d2a7d4851bea06cc73b14289554d155751f2283";
const restrictedName = /\.(?:dna|uasset|uexp|ubulk|shf|safetensors|onnx)$/iu;
const restrictedPath =
  /(?:^|\/)(?:Addons\/(?:stockings|textiles)|PrivateAssets|SAFE-Hair|USC-HairSalon)(?:\/|$)/iu;
const binaryName =
  /\.(?:bin|wasm|dll|exe|so|dylib|zip|tar|tgz|gz|7z|fmr|glb|png|webp|jpe?g|exr|ktx2|mp[34]|wav)$/iu;
const maxArchive = 128 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const sha = (hash: "sha1" | "sha256", bytes: Buffer) =>
  createHash(hash).update(bytes).digest("hex");

function inspector(policy: IFingerprints) {
  const sha1 = new Set(policy.sha1);
  const sha256 = new Set(policy.sha256);
  const blobs = new Set(policy.gitBlobs);
  return (name: string, bytes: Buffer, strict: boolean) => {
    const digest = sha("sha256", bytes);
    if (sha256.has(digest)) return `${name}: restricted SHA-256 ${digest}`;
    const legacy = sha("sha1", bytes);
    if (sha1.has(legacy)) return `${name}: restricted SHA-1 ${legacy}`;
    const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (blobs.has(blob)) return `${name}: restricted Git blob ${blob}`;
    if (bytes.subarray(0, 4).toString() === "SHF1" || bytes.subarray(12, 16).toString() === "SHF1")
      return `${name}: SAFE-Hair research data (SHA-256 ${digest})`;
    if (
      (strict && digest === reviewed.get(name)) ||
      (!strict && name === authoredUnrealFixture && digest === authoredUnrealFixtureHash)
    )
      return;
    if (restrictedName.test(name) || restrictedPath.test(name))
      return `${name}: restricted path (SHA-256 ${digest})`;
    if (!strict) return;
    if (binaryName.test(name) || bytes.includes(0)) return `${name}: unreviewed binary`;
    try {
      utf8.decode(bytes);
    } catch {
      return `${name}: unreviewed binary`;
    }
  };
}

/** Audit catalog bytes. The seeder validates its binary formats separately from the npm allowlist. */
export function assertCharacterPayload(name: string, bytes: Uint8Array): void {
  const finding = inspector(denied)(
    name,
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    false,
  );
  if (finding) throw new Error(finding);
}

function walk(root: string, prefix = ""): string[] {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    if ([".git", "node_modules"].includes(entry.name)) return [];
    const name = posix.join(prefix, entry.name);
    return entry.isDirectory() ? walk(root, name) : [name];
  });
}

export function auditCharacterTree(root: string, policy: IFingerprints = denied): string[] {
  const inspect = inspector(policy);
  return walk(root).flatMap((name) => {
    const file = join(root, name);
    if (!lstatSync(file).isFile()) return [`${name}: expected a regular file`];
    return inspect(name, readFileSync(file), true) ?? [];
  });
}

export function auditCharacterArchive(file: string, policy: IFingerprints = denied): string[] {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > maxArchive) throw new Error("Expected a bounded npm archive");
  const archive = gunzipSync(readFileSync(file), { maxOutputLength: maxArchive });
  const inspect = inspector(policy);
  const names = new Set<string>();
  const findings: string[] = [];
  for (let offset = 0; offset + 512 <= archive.length; ) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      if (
        !names.size ||
        archive.length - offset < 1024 ||
        archive.subarray(offset).some((byte) => byte !== 0)
      )
        throw new Error("Invalid npm archive trailer");
      return findings;
    }
    const field = (start: number, end: number) =>
      utf8.decode(header.subarray(start, end)).split("\0")[0] ?? "";
    const kind = field(156, 157);
    const prefix = field(345, 500);
    const path = [prefix, field(0, 100)].filter(Boolean).join("/");
    const checksum = header.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0);
    const sizeText = field(124, 136).trim();
    const size = Number.parseInt(sizeText, 8);
    const end = offset + 512 + Math.ceil(size / 512) * 512;
    if (
      field(257, 263).trimEnd() !== "ustar" ||
      checksum !== Number.parseInt(field(148, 156), 8) ||
      !/^[0-7]+$/u.test(sizeText) ||
      end > archive.length ||
      !path.startsWith("package/") ||
      path.includes("\\") ||
      path.split("/").some((part) => !part || part === "." || part === "..") ||
      names.has(path.toLowerCase()) ||
      (kind !== "0" && kind !== "")
    )
      throw new Error(`Invalid npm package member: ${path}`);
    names.add(path.toLowerCase());
    const finding = inspect(
      path.slice("package/".length),
      archive.subarray(offset + 512, offset + 512 + size),
      true,
    );
    if (finding) findings.push(finding);
    offset = end;
  }
  throw new Error("Truncated npm archive");
}

function auditCheckout() {
  const inspect = inspector(denied);
  const root = "packages/metahuman/";
  const names = new Set(
    execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    })
      .split("\0")
      .filter(Boolean),
  );
  return [...names].flatMap((name) => {
    const strict =
      name.startsWith(root) || /(?:\/render\/character\/|\/metahuman-showcase\/)/u.test(name);
    const stat = lstatSync(name, { throwIfNoEntry: false });
    if (!stat) return [];
    if (!stat.isFile()) return strict ? [`${name}: expected a regular file`] : [];
    const item = inspect(
      name.startsWith(root) ? name.slice(root.length) : name,
      readFileSync(name),
      strict,
    );
    return item ? [`${name}: ${item.split(": ").at(-1)}`] : [];
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const archives = process.argv.slice(2);
  const findings = archives.length
    ? archives.flatMap((file) => auditCharacterArchive(file))
    : auditCheckout();
  for (const finding of findings) process.stderr.write(`${finding}\n`);
  if (findings.length) process.exitCode = 1;
  else process.stdout.write("Character provenance passed.\n");
}
