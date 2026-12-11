#!/usr/bin/env node
// Stage the Zero Build artifact for a CDN bucket, rehearse its publication, and refuse a remote one
// that cannot be write-once.
//
//   node scripts/zero-build-release.mjs                  stage and print the plan (dry run, default)
//   node scripts/zero-build-release.mjs --local          stage and publish into Wrangler's local R2 store
//   node scripts/zero-build-release.mjs --upload --bucket <name> --gate-report <report.json>
//
// Layout (the key prefix is the bucket root that `https://cdn.threenative.com/` would serve):
//   <version>/threenative.mjs   the artifact, immutable for a year
//   <version>/manifest.json     sizes and sha256, immutable
//   latest/threenative.mjs      `export * from "../<version>/threenative.mjs"`, 5 minutes
//   latest/version.json         { version, url, sha256 }, 5 minutes; `url` is relative to this file
// Cross-origin reads need the bucket CORS rule in `cors.json` (`wrangler r2 bucket cors set`).
//
// Staging hashes the real bytes: the built artifact must match its manifest's size and sha256, the
// package version read now, the installed Three.js and the patch, and the staged copy must hash the
// same. `publishObjects` writes a versioned key only when it is absent (an identical existing object
// is skipped, a different one stops the release), reads every versioned key back, and only then
// moves `latest/`.
//
// `--upload` fails closed, always, today. Wrangler's `r2 object put` has no create-only condition,
// so a remote put could overwrite an immutable version. R2 does support create-only writes
// (`PutObject` with `If-None-Match: *` through its S3 API, or `onlyIf` on a Worker binding), but
// this repository has no writer for them and no R2 S3 credential: both are owner prerequisites. The
// other approvals are still checked and reported, so the refusal lists everything that is missing.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ZERO_BUILD_DIR,
  ZERO_BUILD_ENTRY,
  ZERO_BUILD_MANIFEST,
  ZERO_BUILD_NOTICES,
  artifactVersion,
  installedThreeVersion,
  sha256Of,
  verifyZeroBuildArtifact,
} from "../packages/core/scripts/build-zero-build.mjs";
import { validateGateReport } from "./zero-build-gate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STAGE_DIR = path.join(ROOT, "dist/zero-build-release");
const IMMUTABLE = "public, max-age=31536000, immutable";
const SHORT = "public, max-age=300";
const JS = "text/javascript; charset=utf-8";
const JSON_TYPE = "application/json; charset=utf-8";
// Pinned, so every rehearsal runs the same CLI. TN_WRANGLER overrides it.
const WRANGLER = (process.env.TN_WRANGLER ?? "npx -y wrangler@4.129.1").split(" ");
export const WRITE_ONCE_PREREQUISITE =
  "no create-only remote writer: `wrangler r2 object put` always overwrites, so an immutable version could be replaced. Remote publication needs a writer that sends R2 S3 PutObject with `If-None-Match: *` (https://developers.cloudflare.com/r2/api/s3/conditional-operations/) and an owner-issued R2 S3 token; neither exists here";

export const CORS_POLICY = {
  rules: [{ allowed: { origins: ["*"], methods: ["GET", "HEAD"] }, maxAgeSeconds: 86400 }],
};

const fail = (code, message) => {
  throw new Error(`${code}: ${message}`);
};

/** `{ mode: "dry-run" | "local" | "upload", bucket?, gateReport? }`; bad or conflicting flags throw. */
export function parseReleaseArgs(argv) {
  const options = { mode: "dry-run" };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--local" || flag === "--upload") {
      const mode = flag.slice(2);
      if (options.mode !== "dry-run" && options.mode !== mode)
        fail("TN_ZERO_BUILD_RELEASE_BAD_ARGS", "--local and --upload cannot be combined");
      options.mode = mode;
      continue;
    }
    if (flag !== "--bucket" && flag !== "--gate-report")
      fail("TN_ZERO_BUILD_RELEASE_BAD_ARGS", `unknown argument '${flag}'`);
    const value = argv[index + 1];
    if (value === undefined || value === "" || value.startsWith("--"))
      fail("TN_ZERO_BUILD_RELEASE_BAD_ARGS", `${flag} needs a value`);
    const key = flag === "--bucket" ? "bucket" : "gateReport";
    if (key in options) fail("TN_ZERO_BUILD_RELEASE_BAD_ARGS", `${flag} is given twice`);
    options[key] = value;
    index += 1;
  }
  return options;
}

/** The objects to write, in order: versioned (immutable) keys first, `latest/` last. */
export function releasePlan(version, stageDir = STAGE_DIR) {
  const object = (key, type, immutable) => ({
    key,
    file: path.join(stageDir, ...key.split("/")),
    type,
    cache: immutable ? IMMUTABLE : SHORT,
    immutable,
  });
  return [
    object(`${version}/${ZERO_BUILD_ENTRY}`, JS, true),
    object(`${version}/${ZERO_BUILD_MANIFEST}`, JSON_TYPE, true),
    object(`${version}/${ZERO_BUILD_NOTICES}`, "text/plain; charset=utf-8", true),
    object(`latest/${ZERO_BUILD_ENTRY}`, JS, false),
    object("latest/version.json", JSON_TYPE, false),
  ];
}

/**
 * Verifies the built artifact against its real bytes and the package read now, stages it, and
 * verifies the staged copy again. Returns `{ verified, plan }`; each plan entry carries the sha256
 * of the exact staged bytes it will write.
 */
export function stage({
  artifactDir = ZERO_BUILD_DIR,
  stageDir = STAGE_DIR,
  version = artifactVersion(),
  three = installedThreeVersion(),
} = {}) {
  const verified = verifyZeroBuildArtifact(artifactDir, { version, three });
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(path.join(stageDir, version), { recursive: true });
  mkdirSync(path.join(stageDir, "latest"), { recursive: true });
  for (const name of [ZERO_BUILD_ENTRY, ZERO_BUILD_MANIFEST, ZERO_BUILD_NOTICES])
    copyFileSync(path.join(artifactDir, name), path.join(stageDir, version, name));
  // A re-export keeps one module instance per version: a page that imports `latest` and one that
  // imports the version it resolves to share the same `THREE`.
  writeFileSync(
    path.join(stageDir, "latest", ZERO_BUILD_ENTRY),
    `export * from "../${version}/${ZERO_BUILD_ENTRY}";\n`,
  );
  writeFileSync(
    path.join(stageDir, "latest", "version.json"),
    `${JSON.stringify({ version, url: `../${version}/${ZERO_BUILD_ENTRY}`, sha256: verified.sha256, three }, null, 2)}\n`,
  );
  writeFileSync(path.join(stageDir, "cors.json"), `${JSON.stringify(CORS_POLICY, null, 2)}\n`);
  // The staged copy, not the build output, is what goes up: hash it again.
  verifyZeroBuildArtifact(path.join(stageDir, version), {
    version,
    three,
    sha256: verified.sha256,
  });
  const plan = releasePlan(version, stageDir).map((object) => ({
    ...object,
    sha256: sha256Of(readFileSync(object.file)),
  }));
  return { verified, plan };
}

/** Every reason `--upload` must refuse; the write-once prerequisite is always one of them today. */
export function uploadRefusals({ verified, bucket, report, env = process.env }) {
  const refusals = [];
  if (env.TN_ZERO_BUILD_UPLOAD_APPROVED !== verified.version)
    refusals.push(
      `set TN_ZERO_BUILD_UPLOAD_APPROVED=${verified.version} after the owner approves this release`,
    );
  if (!bucket) refusals.push("pass --bucket <name>; there is no default bucket");
  if (report === undefined)
    refusals.push("pass --gate-report with a release report from `pnpm zero-build:gate`");
  else
    for (const problem of validateGateReport(report, verified, "release"))
      refusals.push(`gate report: ${problem}`);
  refusals.push(WRITE_ONCE_PREREQUISITE);
  return refusals;
}

const bytesEqual = (bytes, sha256) => bytes !== undefined && sha256Of(bytes) === sha256;

/**
 * Writes `plan` into `store` without ever replacing an immutable object.
 * `store.get(key)` returns the bytes or `undefined`; `store.createOnly(object)` writes only an
 * absent key and returns "created" or "exists" atomically; `store.put(object)` overwrites. A
 * versioned key that exists with the same bytes is skipped; with other bytes the release stops.
 * `latest/` moves only after every versioned key reads back with its expected sha256.
 */
export async function publishObjects(store, plan) {
  const log = [];
  const immutable = plan.filter((object) => object.immutable);
  const pointers = plan.filter((object) => !object.immutable);
  const settle = async (object) => {
    const existing = await store.get(object.key);
    if (existing === undefined) return undefined;
    if (bytesEqual(existing, object.sha256)) return "skipped";
    fail(
      "TN_ZERO_BUILD_IMMUTABLE_EXISTS",
      `${object.key} already holds other bytes (sha256 ${sha256Of(existing)}, this release ${object.sha256}); a published version is never replaced`,
    );
  };
  for (const object of immutable) {
    let action = await settle(object);
    if (action === undefined) {
      action = (await store.createOnly(object)) === "created" ? "created" : await settle(object);
      if (action === undefined)
        fail("TN_ZERO_BUILD_RELEASE_WRITE_FAILED", `${object.key} was neither created nor found`);
    }
    log.push({ key: object.key, action });
  }
  for (const object of immutable)
    if (!bytesEqual(await store.get(object.key), object.sha256))
      fail(
        "TN_ZERO_BUILD_RELEASE_VERIFY_FAILED",
        `${object.key} does not read back as ${object.sha256}; latest/ was not moved`,
      );
  for (const object of pointers) {
    await store.put(object);
    if (!bytesEqual(await store.get(object.key), object.sha256))
      fail(
        "TN_ZERO_BUILD_RELEASE_VERIFY_FAILED",
        `${object.key} does not read back as ${object.sha256}`,
      );
    log.push({ key: object.key, action: "moved" });
  }
  return log;
}

/**
 * One publisher at a time for a local store. The holder file is written in a private folder that is
 * then renamed into place, so the lock appears whole or not at all, and a second run stops. A lock
 * left by a dead process is reported, not taken over: two runs that both decide "stale" could
 * otherwise remove each other's fresh lock.
 */
export function withLocalLock(dir, run) {
  const lock = path.join(dir, ".zero-build-release.lock");
  mkdirSync(dir, { recursive: true });
  const pending = mkdtempSync(path.join(dir, ".zero-build-release.pending-"));
  writeFileSync(path.join(pending, "holder.json"), JSON.stringify({ pid: process.pid }));
  try {
    renameSync(pending, lock);
  } catch (error) {
    rmSync(pending, { recursive: true, force: true });
    if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
    let holder = "unknown";
    try {
      holder = JSON.parse(readFileSync(path.join(lock, "holder.json"), "utf8")).pid;
    } catch {}
    fail(
      "TN_ZERO_BUILD_RELEASE_LOCKED",
      `process ${holder} holds ${lock}; if that process is gone, remove the folder and run again`,
    );
  }
  return Promise.resolve()
    .then(run)
    .finally(() => rmSync(lock, { recursive: true, force: true }));
}

/** Wrangler's local R2 store. Its only writer is this script under `withLocalLock`. */
export function wranglerLocalStore(bucket, persistTo, wrangler = WRANGLER) {
  const call = (args, options = {}) =>
    spawnSync(wrangler[0], [...wrangler.slice(1), ...args, "--local", "--persist-to", persistTo], {
      maxBuffer: 64 * 1024 * 1024,
      ...options,
    });
  const put = (object) => {
    const result = call(
      [
        "r2",
        "object",
        "put",
        `${bucket}/${object.key}`,
        "--file",
        object.file,
        "--content-type",
        object.type,
        "--cache-control",
        object.cache,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    if (result.status !== 0)
      fail(
        "TN_ZERO_BUILD_RELEASE_WRITE_FAILED",
        `${object.key}: ${String(result.stderr).slice(-300)}`,
      );
  };
  return {
    get: async (key) => {
      const result = call(["r2", "object", "get", `${bucket}/${key}`, "--pipe"]);
      if (result.status === 0) return result.stdout;
      if (/does not exist/u.test(String(result.stderr))) return undefined;
      fail("TN_ZERO_BUILD_RELEASE_READ_FAILED", `${key}: ${String(result.stderr).slice(-300)}`);
    },
    // Create-only holds because the lock excludes every other writer of this store.
    createOnly: async (object) => {
      put(object);
      return "created";
    },
    put: async (object) => put(object),
  };
}

async function main() {
  const options = parseReleaseArgs(process.argv.slice(2));
  const { verified, plan } = stage();
  process.stdout.write(
    `staged ${path.relative(ROOT, STAGE_DIR)}/ for ${verified.version}: ${ZERO_BUILD_ENTRY} ${verified.bytes} B sha256 ${verified.sha256} (three@${installedThreeVersion()}, patched)\n`,
  );
  for (const object of plan)
    process.stdout.write(
      `  ${object.immutable ? "create-only" : "overwrite  "} ${object.key} ${object.sha256} (${object.cache})\n`,
    );
  if (options.mode === "upload") {
    const report =
      options.gateReport !== undefined && existsSync(options.gateReport)
        ? JSON.parse(readFileSync(options.gateReport, "utf8"))
        : undefined;
    const refusals = uploadRefusals({ verified, bucket: options.bucket, report });
    fail("TN_ZERO_BUILD_UPLOAD_NOT_APPROVED", `\n- ${refusals.join("\n- ")}`);
  }
  if (options.mode === "local") {
    const bucket = options.bucket ?? "zero-build-rehearsal";
    const persistTo = path.join(STAGE_DIR, ".local-r2");
    const log = await withLocalLock(persistTo, () =>
      publishObjects(wranglerLocalStore(bucket, persistTo), plan),
    );
    for (const entry of log)
      process.stdout.write(`local ${bucket}: ${entry.action} ${entry.key}\n`);
    return;
  }
  process.stdout.write(
    `dry run: nothing was written. Remote publication refuses: ${WRITE_ONCE_PREREQUISITE}.\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
