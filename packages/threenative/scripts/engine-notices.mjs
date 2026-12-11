// Third-party notices for the full-engine folder (PRD-967), from the build's real graph:
// - npm packages: every bundled module id under node_modules (the Zero Build's bundledThirdParty);
// - emitted .wasm and loader assets: licenses/index.json maps each one to the components inside it;
// - the Rust physics Wasm: its normal crate graph for wasm32 from `cargo metadata --locked`.
// An emitted asset that no pattern names, or a component without a non-empty text, stops the build.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { bundledThirdParty } from "../../core/scripts/build-zero-build.mjs";

const LICENSE_FILE = /^(?:licen[cs]e|copying)(?:[.-][a-z0-9.-]+)?$/iu;
const normalize = (text) => text.replace(/\r\n?/gu, "\n").trimEnd();
const fail = (detail) => {
  throw new Error(`TN_ENGINE_NOTICE_MISSING: ${detail}`);
};

/** The normal (linked) crates of `crateDir` for wasm32, without proc macros or the root crate. */
export function cargoThirdParty(crateDir, apache) {
  const meta = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version",
        "1",
        // Not --offline: a CI runner has no crate cache, and the license files live in the
        // crate sources that metadata downloads. --locked keeps the graph to Cargo.lock.
        "--locked",
        "--filter-platform",
        "wasm32-unknown-unknown",
      ],
      { cwd: crateDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    ),
  );
  const packages = new Map(meta.packages.map((pkg) => [pkg.id, pkg]));
  const nodes = new Map(meta.resolve.nodes.map((node) => [node.id, node]));
  const linked = new Set();
  const visit = (id) => {
    for (const dep of nodes.get(id)?.deps ?? []) {
      const normal = dep.dep_kinds.some((kind) => kind.kind === null);
      const macro = packages.get(dep.pkg).targets.some((t) => t.kind.includes("proc-macro"));
      if (!normal || macro || linked.has(dep.pkg)) continue;
      linked.add(dep.pkg);
      visit(dep.pkg);
    }
  };
  visit(meta.resolve.root);
  return [...linked].map((id) => {
    const pkg = packages.get(id);
    const dir = path.dirname(pkg.manifest_path);
    const files = readdirSync(dir)
      .filter((name) => LICENSE_FILE.test(name))
      .sort();
    const text = files
      .map((name) => normalize(readFileSync(path.join(dir, name), "utf8")))
      .filter((body) => body.length > 0)
      .join("\n\n");
    // A crate that ships no license file but offers Apache-2.0 as a choice is taken under Apache-2.0,
    // which needs only the license text. Any other crate without a file stops the build.
    if (text.length === 0) {
      if (!/ OR /u.test(pkg.license ?? "") || !/\bApache-2\.0\b/u.test(pkg.license))
        fail(`crate ${pkg.name}@${pkg.version} ships no license file in ${dir}.`);
      return {
        name: pkg.name,
        version: pkg.version,
        license: `Apache-2.0, elected from ${pkg.license}`,
        licenseFiles: ["licenses/Apache-2.0.txt"],
        text: apache,
      };
    }
    return {
      name: pkg.name,
      version: pkg.version,
      license: pkg.license ?? "UNKNOWN",
      licenseFiles: files,
      text,
    };
  });
}

/**
 * Every third-party item in the folder, sorted by name then version. `moduleIds` are the bundle's
 * module ids, `assets` the emitted asset file names (basename only), `root` the threenative package.
 */
export function engineThirdParty({ moduleIds, assets, root, cargo = cargoThirdParty }) {
  const ids = moduleIds.map((id) => id.replace(/^\0/u, "").replace(/\?.*$/u, ""));
  // Vite's own runtime helpers (preload, module preload polyfill) are virtual ids under vite/.
  if (ids.some((id) => id.startsWith("vite/")))
    ids.push(createRequire(path.join(root, "package.json")).resolve("vite/package.json"));
  const npm = bundledThirdParty(Object.fromEntries(ids.map((id) => [id, {}])), "/");
  const three = npm.find((item) => item.name === "three");
  const index = JSON.parse(readFileSync(path.join(root, "licenses/index.json"), "utf8"));
  const lock = JSON.parse(
    readFileSync(path.join(root, "../runtime-native/native-deps.lock.json"), "utf8"),
  );
  const items = new Map(npm.map((item) => [`${item.name}@${item.version}`, item]));
  const add = (item) => items.set(`${item.name}@${item.version}`, item);
  for (const asset of assets.filter((name) => /\.(?:wasm|js|mjs)$/u.test(name))) {
    const rule = index.assets.find((entry) => new RegExp(entry.match, "u").test(asset));
    if (rule === undefined)
      fail(`${asset} is in the folder, but licenses/index.json names no component for it.`);
    for (const key of rule.components) {
      const component = index.components[key];
      if (component === undefined) fail(`licenses/index.json has no component "${key}".`);
      const version = component.three
        ? (three?.version ?? fail(`${key} ships in three, but three is not bundled.`))
        : component.lock
          ? (lock.components.find((entry) => entry.name === component.lock)?.version ??
            fail(`native-deps.lock.json has no "${component.lock}".`))
          : component.version;
      const text = component.files
        .map((file) => normalize(readFileSync(path.join(root, "licenses", file), "utf8")))
        .join("\n\n");
      if (text.trim().length === 0) fail(`licenses/${component.files.join(", ")} is empty.`);
      add({ name: key, version, license: component.license, licenseFiles: component.files, text });
    }
    if (rule.cargo) {
      const apache = normalize(readFileSync(path.join(root, "licenses/Apache-2.0.txt"), "utf8"));
      for (const item of cargo(path.join(root, rule.cargo), apache)) add(item);
    }
  }
  return [...items.values()].sort((a, b) =>
    a.name === b.name ? a.version.localeCompare(b.version) : a.name.localeCompare(b.name),
  );
}
