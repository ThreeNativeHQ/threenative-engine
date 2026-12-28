import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
// @ts-expect-error -- the postinstall helper is plain ESM with no type declarations.
import { requireScaffold } from "../scripts/require-scaffold.mjs";

const packageRoot = path.resolve(fileURLToPath(import.meta.url), "..", "..");

/** A project root with core installed in it, the state the package manager leaves at postinstall. */
function installed(
  files: Record<string, string> = {},
  corePath = "node_modules/@threenative/core",
) {
  const root = realpathSync(makeTempDirSync("tn-scaffold-gate-"));
  const core = path.join(root, corePath);
  mkdirSync(core, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return { core, root };
}

const coreOnly = JSON.stringify({ dependencies: { "@threenative/core": "0.3.0" }, name: "game" });

describe("requireScaffold", () => {
  it.each([
    ["a folder with no package.json yet", {}],
    ["a project that lists only core", { "package.json": coreOnly }],
  ])("refuses %s", (_name, files) => {
    const { core, root } = installed(files);
    expect(() => requireScaffold({ INIT_CWD: root }, core)).toThrow(
      /^TN_SCAFFOLD_REQUIRED[\s\S]*npx -y create-threenative@latest[\s\S]*zero-build/u,
    );
  });

  it("refuses `npm --prefix`, which runs from another folder", () => {
    const { core, root } = installed({ "package.json": coreOnly });
    const environment = { INIT_CWD: "/", npm_config_local_prefix: root };
    expect(() => requireScaffold(environment, core)).toThrow(/^TN_SCAFFOLD_REQUIRED/u);
  });

  it("refuses a core-only pnpm install", () => {
    const { core, root } = installed(
      { "package.json": coreOnly },
      "node_modules/.pnpm/@threenative+core@0.3.0/node_modules/@threenative/core",
    );
    expect(() => requireScaffold({ INIT_CWD: root }, core)).toThrow(/^TN_SCAFFOLD_REQUIRED/u);
  });

  it.each([
    [
      "a generated project",
      { "package.json": JSON.stringify({ devDependencies: { "create-threenative": "0.2.0" } }) },
    ],
    [
      "a monorepo whose game was scaffolded (npm hoists it)",
      { "node_modules/create-threenative/package.json": "{}", "package.json": "{}" },
    ],
    [
      "a monorepo whose game was scaffolded (pnpm store)",
      { "node_modules/.pnpm/create-threenative@0.2.0/x": "", "package.json": "{}" },
    ],
    [
      "a monorepo production install that omits dev dependencies",
      { "package-lock.json": '"node_modules/create-threenative": {}', "package.json": "{}" },
    ],
    [
      "a server or test client",
      { "package.json": JSON.stringify({ dependencies: { "@threenative/backend": "0.2.0" } }) },
    ],
    [
      "a first `npm i` of a server, before npm writes package.json",
      { "node_modules/@threenative/backend/package.json": "{}" },
    ],
    [
      "a server in the pnpm store",
      { "node_modules/.pnpm/@threenative+backend@0.2.0/x": "", "package.json": "{}" },
    ],
  ])("accepts %s", (_name, files) => {
    const { core, root } = installed(files);
    expect(() => requireScaffold({ INIT_CWD: root }, core)).not.toThrow();
  });

  it.each([
    { npm_config_omit: "dev" },
    { NODE_ENV: "production" },
    { npm_config_production: "true" },
  ])("accepts a production install with no lockfile, %j", (environment) => {
    const { core, root } = installed({ "package.json": '{"workspaces":["apps/*"]}' });
    expect(() => requireScaffold({ INIT_CWD: root, ...environment }, core)).not.toThrow();
  });

  it("accepts npx and global installs, which do not install into the caller's folder", () => {
    const { core } = installed();
    const caller = makeTempDirSync("tn-scaffold-caller-");
    const environment = { INIT_CWD: caller, npm_config_local_prefix: caller };
    expect(() => requireScaffold(environment, core)).not.toThrow();
  });

  it("accepts the engine checkout, where core is not under node_modules", () => {
    expect(() => requireScaffold({ INIT_CWD: packageRoot }, packageRoot)).not.toThrow();
  });

  it("stops the shipped postinstall with a readable error, before it writes anything", () => {
    const { core, root } = installed({ "package.json": coreOnly });
    for (const entry of ["scripts", "mcp", "package.json"])
      cpSync(path.join(packageRoot, entry), path.join(core, entry), { recursive: true });
    const result = spawnSync(process.execPath, ["./scripts/postinstall.mjs"], {
      cwd: core,
      encoding: "utf8",
      env: { ...process.env, INIT_CWD: root, NODE_ENV: "test", npm_config_omit: "" },
    });
    expect(result.status).toBe(1);
    // The message alone: npm prints stderr, and a stack trace would bury the command to run.
    expect(result.stderr).toMatch(/^TN_SCAFFOLD_REQUIRED/u);
    expect(result.stderr).not.toContain("    at ");
    expect(existsSync(path.join(root, ".mcp.json"))).toBe(false);
  });
});
