import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDirSync } from "../../test-support/temp-dir.js";
import { cohortManifests, cohortPublished } from "../cohort-on-npm.mjs";
import { publicWorkspacePackages } from "../workspace-packages.js";

const repo = path.resolve(import.meta.dirname, "../..");

function workspace(manifests: Record<string, unknown>): string {
  const root = makeTempDirSync("tn-cohort-on-npm-");
  for (const [directory, manifest] of Object.entries(manifests)) {
    mkdirSync(path.join(root, "packages", directory), { recursive: true });
    writeFileSync(path.join(root, "packages", directory, "package.json"), JSON.stringify(manifest));
  }
  return root;
}

describe("whether a commit's cohort is already on npm", () => {
  it("reads the same publishable packages the publish set reads", () => {
    const names = cohortManifests(repo)
      .map((manifest) => manifest.name)
      .sort();
    expect(names).toEqual(publicWorkspacePackages(repo).map(({ name }) => name));
  });

  it("is published only when every publishable package is on npm at its manifest version", () => {
    const root = workspace({
      core: { name: "@threenative/core", version: "1.2.3" },
      private: { name: "@threenative/private", version: "9.9.9", private: true },
    });
    const served = new Set(["@threenative/core@1.2.3"]);
    expect(cohortPublished(root, (name, version) => served.has(`${name}@${version}`))).toBe(true);
    served.delete("@threenative/core@1.2.3");
    expect(cohortPublished(root, (name, version) => served.has(`${name}@${version}`))).toBe(false);
  });

  it("refuses an empty cohort rather than reading it as published", () => {
    expect(() => cohortPublished(workspace({}))).toThrow("TN_COHORT_ON_NPM_EMPTY");
  });
});
