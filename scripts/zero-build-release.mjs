#!/usr/bin/env node
// Stage the Zero Build artifact for a CDN bucket, and print or run the upload.
//
//   node scripts/zero-build-release.mjs                 stage and print the plan (dry run, default)
//   node scripts/zero-build-release.mjs --local         stage and put into Wrangler's local R2 store
//   node scripts/zero-build-release.mjs --upload --bucket <name> --gate-report <report.json>
//
// Layout (the key prefix is the bucket root that `https://cdn.threenative.com/` would serve):
//   <version>/threenative.mjs   the artifact, immutable for a year
//   <version>/manifest.json     sizes and sha256, immutable
//   latest/threenative.mjs      `export * from "../<version>/threenative.mjs"`, 5 minutes
//   latest/version.json         { version, url, sha256 }, 5 minutes
// The versioned keys go up first and `latest/` last, so `latest` never points at a missing file.
// Cross-origin reads need the bucket CORS rule in `cors.json` (`wrangler r2 bucket cors set`).
//
// `--upload` fails closed. It needs TN_ZERO_BUILD_UPLOAD_APPROVED set to the exact version, an
// explicit bucket, and a passing `pnpm zero-build:gate` report for the same sha256. No bucket,
// route or DNS record exists for cdn.threenative.com yet: the owner creates and approves them.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT_DIR = path.join(ROOT, "packages/core/dist/zero-build");
const STAGE_DIR = path.join(ROOT, "dist/zero-build-release");
const IMMUTABLE = "public, max-age=31536000, immutable";
const SHORT = "public, max-age=300";
const JS = "text/javascript; charset=utf-8";
const JSON_TYPE = "application/json; charset=utf-8";
// Pinned, so the rehearsal and the upload run the same CLI. TN_WRANGLER overrides it.
const WRANGLER = (process.env.TN_WRANGLER ?? "npx -y wrangler@4.129.1").split(" ");

export const CORS_POLICY = {
  rules: [{ allowed: { origins: ["*"], methods: ["GET", "HEAD"] }, maxAgeSeconds: 86400 }],
};

/** The objects to put, in upload order: versioned keys first, `latest/` last. */
export function releasePlan(manifest, stageDir = STAGE_DIR) {
  const entry = manifest.files.find((file) => file.path === manifest.entry);
  if (!entry)
    throw new Error(`TN_ZERO_BUILD_RELEASE_MANIFEST: ${manifest.entry} is not in manifest.json`);
  const v = manifest.version;
  return [
    {
      key: `${v}/threenative.mjs`,
      file: path.join(stageDir, v, "threenative.mjs"),
      type: JS,
      cache: IMMUTABLE,
    },
    {
      key: `${v}/manifest.json`,
      file: path.join(stageDir, v, "manifest.json"),
      type: JSON_TYPE,
      cache: IMMUTABLE,
    },
    {
      key: "latest/threenative.mjs",
      file: path.join(stageDir, "latest", "threenative.mjs"),
      type: JS,
      cache: SHORT,
    },
    {
      key: "latest/version.json",
      file: path.join(stageDir, "latest", "version.json"),
      type: JSON_TYPE,
      cache: SHORT,
    },
  ];
}

function stage() {
  const manifestFile = path.join(ARTIFACT_DIR, "manifest.json");
  if (!existsSync(manifestFile))
    throw new Error(
      "TN_ZERO_BUILD_RELEASE_NO_ARTIFACT: run `pnpm --filter @threenative/core build` first.",
    );
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const entry = manifest.files.find((file) => file.path === manifest.entry);
  rmSync(STAGE_DIR, { recursive: true, force: true });
  mkdirSync(path.join(STAGE_DIR, manifest.version), { recursive: true });
  mkdirSync(path.join(STAGE_DIR, "latest"), { recursive: true });
  copyFileSync(
    path.join(ARTIFACT_DIR, manifest.entry),
    path.join(STAGE_DIR, manifest.version, "threenative.mjs"),
  );
  copyFileSync(manifestFile, path.join(STAGE_DIR, manifest.version, "manifest.json"));
  // A re-export keeps one module instance per version: a page that imports `latest` and one that
  // imports the version it resolves to share the same `THREE`.
  writeFileSync(
    path.join(STAGE_DIR, "latest", "threenative.mjs"),
    `export * from "../${manifest.version}/threenative.mjs";\n`,
  );
  writeFileSync(
    path.join(STAGE_DIR, "latest", "version.json"),
    `${JSON.stringify({ version: manifest.version, url: `../${manifest.version}/threenative.mjs`, sha256: entry.sha256, three: manifest.three }, null, 2)}\n`,
  );
  writeFileSync(path.join(STAGE_DIR, "cors.json"), `${JSON.stringify(CORS_POLICY, null, 2)}\n`);
  return manifest;
}

const putArgs = (bucket, object, target) => [
  ...(target === "--local" ? ["--persist-to", path.join(STAGE_DIR, ".local-r2")] : []),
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
  target,
];

function approvedUpload(manifest, bucket, gateReport) {
  const refusals = [];
  if (process.env.TN_ZERO_BUILD_UPLOAD_APPROVED !== manifest.version)
    refusals.push(
      `set TN_ZERO_BUILD_UPLOAD_APPROVED=${manifest.version} after the owner approves this release`,
    );
  if (!bucket) refusals.push("pass --bucket <name>; there is no default bucket");
  const entry = manifest.files.find((file) => file.path === manifest.entry);
  const report =
    gateReport && existsSync(gateReport) ? JSON.parse(readFileSync(gateReport, "utf8")) : undefined;
  if (!report?.pass || report.published || report.artifact?.sha256 !== entry.sha256)
    refusals.push(
      `pass --gate-report with a passing local \`pnpm zero-build:gate\` report for sha256 ${entry.sha256}`,
    );
  if (refusals.length > 0)
    throw new Error(`TN_ZERO_BUILD_UPLOAD_NOT_APPROVED:\n- ${refusals.join("\n- ")}`);
}

function option(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function main() {
  const manifest = stage();
  const upload = process.argv.includes("--upload");
  const local = process.argv.includes("--local");
  const bucket = option("--bucket") ?? (local ? "zero-build-rehearsal" : undefined);
  if (upload) approvedUpload(manifest, bucket, option("--gate-report"));
  const target = local ? "--local" : "--remote";
  const plan = releasePlan(manifest);
  process.stdout.write(
    `staged ${path.relative(ROOT, STAGE_DIR)}/ for ${manifest.version} (three@${manifest.three})\n`,
  );
  for (const object of plan) {
    const args = putArgs(bucket ?? "<bucket>", object, target);
    process.stdout.write(
      `${[...WRANGLER, ...args].map((arg) => (/[\s;<>]/u.test(arg) ? `'${arg}'` : arg)).join(" ")}\n`,
    );
    if (!upload && !local) continue;
    const run = spawnSync(WRANGLER[0], [...WRANGLER.slice(1), ...args], { stdio: "inherit" });
    if (run.status !== 0) throw new Error(`TN_ZERO_BUILD_RELEASE_PUT_FAILED: ${object.key}`);
  }
  process.stdout.write(
    `CORS: wrangler r2 bucket cors set ${bucket ?? "<bucket>"} --file ${path.relative(ROOT, path.join(STAGE_DIR, "cors.json"))}\n`,
  );
  if (!upload && !local) process.stdout.write("dry run: nothing was uploaded.\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
