#!/usr/bin/env node
// PRD-630: "A main commit whose version is already on npm does nothing." It used to fail instead:
// `npm-release.yml` resolved the promotion proof's gate receipts first, and a promotion that moves
// only CI fixes carries no `release-proof` proof, so there was no receipt for its tree and nothing
// to publish either. This answers the one question that decides whether the rest of the job runs
// at all, with node alone — no install, no build, no setup — so a commit that publishes nothing
// stops in seconds, and a commit that publishes still pays for its receipts and setup exactly as
// before.

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** The publishable workspace manifests, read the way `publishSet` reads them: `packages/*`, not private. */
export function cohortManifests(root = REPO) {
  const packages = join(root, "packages");
  let entries = [];
  try {
    entries = readdirSync(packages, { withFileTypes: true });
  } catch {
    // No packages directory is an empty cohort, which `cohortPublished` refuses by name.
  }
  return entries
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      let manifest;
      try {
        manifest = JSON.parse(readFileSync(join(packages, entry.name, "package.json"), "utf8"));
      } catch {
        return [];
      }
      return manifest?.private === true || typeof manifest?.name !== "string" ? [] : [manifest];
    });
}

function npmHasVersion(name, version) {
  try {
    const served = execFileSync("npm", ["view", `${name}@${version}`, "version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return served === version;
  } catch {
    return false;
  }
}

/** Whether every package of the cohort is on npm at its manifest version. */
export function cohortPublished(root = REPO, has = npmHasVersion) {
  const cohort = cohortManifests(root);
  if (cohort.length === 0)
    throw new Error(
      "TN_COHORT_ON_NPM_EMPTY: no publishable manifest was found; refusing to read an empty list as a served cohort.",
    );
  const missing = cohort.filter(({ name, version }) => !has(name, version));
  for (const { name, version } of missing)
    console.error(`${name}@${version} is not on npm at this commit's manifest version.`);
  return missing.length === 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`published=${cohortPublished()}`);
}
