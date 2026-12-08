import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { compileAssets } from "@threenative/assets";
import { read as readKTX2 } from "ktx-parse";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rgbaPng } from "../../../test-support/png.js";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { loadConfig } from "../src/config.js";
import {
  canonicalRenderSourcePath,
  cliHelp,
  createProject,
  discoverKitManifests,
  discoverTemplateNames,
  parseArgs,
  projectMcpServers,
  referenceDigest,
  scaffoldCompletionMessage,
  scaffoldNextSteps,
} from "../src/index.js";
import {
  type IScaffoldTreeBuckets,
  type IScaffoldTreePin,
  scaffoldTreeBuckets,
} from "./scaffold-tree.js";

const run = promisify(execFile);

const TEMPLATE_ROOT = path.resolve("packages/create-threenative/templates");
const KIT_FIXTURE_ROOT = path.resolve("packages/create-threenative/__tests__/fixtures/kits");
/** Where a generated project reads a reference page: the installed `create-threenative` copy
 * (PRD-449), the same path `assertReferenceBundle` checks against the package's bundle. */
const REFERENCE_PREFIX = "node_modules/create-threenative/agent-docs/references/";
const ASSET_MCP = "threenative-asset-mcp";
const SCULPT_MCP = "threenative-sculpt-mcp";
const ENGINE_MCP = "threenative-engine-mcp";
// Every server launches through a shim in `@threenative/core`, the one package a ThreeNative
// project always depends on directly, so the path resolves whatever the package manager did with
// the server packages themselves.
const CORE_SHIM = "./node_modules/@threenative/core/mcp";
const ALL_TEMPLATES = discoverTemplateNames(TEMPLATE_ROOT);

/**
 * Every template scaffolded once, into one root, for the corpus-wide assertions below: one scaffold
 * is ~37 MB of writes and ~45 ms of CPU per kit, and these tests only read the tree. The hook is
 * `beforeAll` because `makeTempDir`'s per-test cleanup would delete the root under the next test;
 * `afterAll` removes it, and the helper's process cleanup covers a crash.
 */
let corpusRoot: string | undefined;
let corpusTargets: Readonly<Record<string, string>> | undefined;

beforeAll(async () => {
  corpusRoot = await makeTempDir("threenative-scaffold-corpus-");
  const targets: Record<string, string> = {};
  for (const template of ALL_TEMPLATES)
    targets[template] = (
      await createProject({ install: false, target: template, template }, corpusRoot)
    ).target;
  corpusTargets = targets;
});

afterAll(async () => {
  if (corpusRoot !== undefined) await rm(corpusRoot, { force: true, recursive: true });
});
const AGENT_ROLE_PATHS = [
  ".threenative/agents/builder.md",
  ".threenative/agents/verifier.md",
  ".claude/agents/threenative-builder.md",
  ".claude/agents/threenative-verifier.md",
  ".agents/skills/threenative-builder/SKILL.md",
  ".agents/skills/threenative-verifier/SKILL.md",
] as const;

// The engine-bug report skill ships through `agent-files` to every scaffold, in the two skill
// directories hosts discover: Claude Code reads `.claude/skills`, Codex reads `.agents/skills`.
const BUG_REPORT_SKILL_PATHS = [
  ".claude/skills/file-engine-bug/SKILL.md",
  ".agents/skills/file-engine-bug/SKILL.md",
] as const;

/** Stages a broken template in a throwaway copy of the template tree and hands the body its
 * root, so a negative control never edits the shipped templates. It used to edit them in place
 * and put them back: `createProject` resolved its own root, so there was nowhere else to stage
 * one. Vitest runs spec files in parallel, so any file scaffolding `starter` during that window
 * read a template that was broken on purpose for this one — `build.spec.ts` failed intermittently
 * on `must launch from './node_modules/', not '-y'`, a red with nothing wrong behind it.
 * `createProject` now takes a template root; the copy is this test's alone. */
async function withBrokenTemplateFile<T>(
  relativePath: string,
  content: string | undefined,
  body: (root: string) => Promise<T>,
): Promise<T> {
  const root = await makeTempDir("threenative-broken-template-");
  try {
    // The package layout the scaffolder reads: templates/ plus the package-level siblings it
    // reaches up to (template-assets, agent-docs, agent-files). The copied tree
    // is the templates dir; the siblings ride along so a test breaks exactly the file it names.
    const packageDirectory = path.dirname(TEMPLATE_ROOT);
    // package.json: the authoring stamp records the package version (PRD-829).
    for (const sibling of [
      "template-assets",
      "template-character-assets.json",
      "agent-docs",
      "agent-files",
      "package.json",
    ]) {
      await cp(path.join(packageDirectory, sibling), path.join(root, sibling), {
        recursive: true,
      });
    }
    await cp(TEMPLATE_ROOT, path.join(root, "templates"), { recursive: true });
    const file = relativePath.startsWith("agent-files/")
      ? path.join(root, relativePath)
      : path.join(root, "templates", relativePath);
    if (content === undefined) await rm(file);
    else await writeFile(file, content);
    return await body(path.join(root, "templates"));
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

// Two hashes per kit: everything the scaffolder built from a shared input, and the kit's own files.
// A shared edit (agent-docs, agent-files, template-assets, core's tables, the shared render sources)
// moves only `shared`; a kit edit moves only `kit`. `pnpm scaffold:pin` rewrites the block below and
// says which one moved, so a re-pin no longer needs a paragraph of history to be readable.
// Pages `prepack` writes into the package; a source checkout has no copy until `pnpm build`.
const PACK_GENERATED_PAGES: readonly string[] = ["capability-reference.md"];

const SCAFFOLD_TREE_HASHES: Readonly<Record<string, IScaffoldTreePin>> = {
  // scaffold-pin:begin
  "action-rpg": {
    shared: "77319747ab236f27e3721fcaccffa27d9dcee7a29c6c77c6cdb38c1dc17afdfc",
    kit: "baf844ca996d747fa6a2c6712ba1a6bebfe23bd860c0faebfd4417b0d5d03fb4",
  },
  adventure: {
    shared: "72344daed39e5bd479b6e46e147339be050258849cb997172ba8ffd864b0952b",
    kit: "7b4e18c5354efc97c60745144fc7448f6cf5685a23b3ccda4097eb9684d82867",
  },
  "arena-fighter": {
    shared: "70ff6ac3bac4944974ddb0d4cf11e55acc065921cf544724afb0cc33e1902362",
    kit: "6302e536bfb60fda9e366278539e9120484c1428d2ea320341beb488c0e1b36f",
  },
  "board-party": {
    shared: "ef75b573e44ad18f2332812e08100667421a6247665ea0c6c58e85091f9976fe",
    kit: "0f27835f080b2059fea5488555789ec693a801fd8fe7f0c21137c5d98431006a",
  },
  "car-combat": {
    shared: "ad67155c73e3b6a9e6e8c90b5cae1b36d4e214f4b560696c76e7721a9a804b3b",
    kit: "191e9f8327cc353467c397518c44f02d7b2b72b56ca4f6b127018ffe50a1bd0c",
  },
  collectathon: {
    shared: "17e85419a97f6578dd1d05c93537de9162bc42dad6b6cba7a39581add0849dbc",
    kit: "296bd766c784fdb36304a61088db277aa8d1e0333f0a4062ea9a443c0c062d2f",
  },
  farming: {
    shared: "69aed67739821ccf9904ac62d5a7f7ffcfca68b794cbb4c3c38c0ffba51a233d",
    kit: "3772d4ec85f96c04f3ead894c4767aa30d6c65453fd7fd976d090811ef2abb84",
  },
  flight: {
    shared: "7abbc7203492cf6c119c996c2e81a56072111b9340b7d259a7ba29f6917bc971",
    kit: "4a4fc8d8f5e2fef8616b4df0717a16e334a01e9481aa4220f1e3232c5cd11579",
  },
  kart: {
    shared: "449cea8f0b93adaee7bf3075d17612d20fe97a93471eb395209941dda1698285",
    kit: "873a6643a300a6f5d469624894f0b9bde4c57d853df2c3e10518158935081349",
  },
  metroidvania: {
    shared: "758e1c725e7c74e9e218a9246ad40dab00f974181922899da6f39be45ecf343f",
    kit: "5d8381e06f0fb01a90319f9927df58bbedbc2a2b1452aa6a0b5c31cbaaf669e9",
  },
  "military-shooter": {
    shared: "eb823d6ec928a372f0941e816f2f4429e4812b04bbb08ff3f1fb7a9bc1d2a435",
    kit: "59bf282110da3f7511728ddbd66eb6d493216f4214a45c6444eff02ea1c0a37d",
  },
  minimal: {
    shared: "ed86ac044dd931a21080ba020baea28a17004eb3f80ccf85859538d6cddc7ee5",
    kit: "32437581ba7059b144f88fd953c68a3a78ea8d7f0ba0e087c657225ae1ba1787",
  },
  "open-world": {
    shared: "b02ef1c011d25c7f01b21fb2108df2f4d43393928eb03ca4534ca65a23fac5c5",
    kit: "4b75345ff42230d52e17bdd487df2686b69360f717a8f4281a2312aa4e714332",
  },
  "planet-platformer": {
    shared: "8fc160c51087fe674b2683d3e447834dd909dd90dbe5ea23308681a2f30568c8",
    kit: "507668e655032ba1afbfd2ba34a82dda5d15b22df22f663739011ea86e61c95f",
  },
  "platform-fighter": {
    shared: "68492e79668a1bcc90e2b39d373e407ee9886beccfe1c6f1c76e488f235bf8ca",
    kit: "1f17f6aa7dcdbd64f33f5e5c2cba06705cf66deba19b73aa155ed1302e0c0be0",
  },
  platformer: {
    shared: "5d8626983b46247ed99c531bea38fde33b2ac5a1c1c8a870f2dd421e1a499277",
    kit: "57799f1da171b26a6aec804ee0f9be8504ac8d4c00c9f6e946870ac9054bb28f",
  },
  "portal-puzzle": {
    shared: "6fee29d58e9b103be270ca46b01780d7107afe7940fb6f96962baba60a974dad",
    kit: "13fea637d690e26f013902702c27a936c3e0dfd5b20b7cf1246a1d1846254a16",
  },
  puzzle: {
    shared: "bed3bb295672813350ea9f21203e6c42b123c73ccebd5c53ed984288e8f9b753",
    kit: "d1d6ed6112a3f1a4179859fd029e02816a7d69b20bae8130319fb44bb76c30f5",
  },
  racing: {
    shared: "03295a7f4d6182dfb25479258076237fa54ea43819dcec518661b14ab7bcee48",
    kit: "9b67155b0aae42991d7af1717e6d83e6c21e526cba411f00e6e7c3cb8d4954b8",
  },
  "rail-shooter": {
    shared: "a84124be87e91e435a4838e59a7435de2418335cac1a34aaa461a6dac6970d45",
    kit: "d8f77b6e851b77fec6e2f39dc257650611644efee50c6f79054ee272588e0cb5",
  },
  rain: {
    shared: "c10b9123f9ee2095f1d6454654a46ccdb4fd2dd6c014351212aac5a7405f11d1",
    kit: "339a9ee413219b4f66233fbdfa6b5479be9edd0b38c1120d74fe2f4bd0e2b4ba",
  },
  rhythm: {
    shared: "9f7a91bc7a8da1ca105df9662febab66a451911aa89dc8909b03e6f4ce508554",
    kit: "6c7ad2fc1b06a63307b4243e52fc18672296f8fb7b9266433adebd6262f432ab",
  },
  roguelike: {
    shared: "7db162d95ed773a8cd5203b0b060fd1b2634cb5a917170d9d20cf78351ce5886",
    kit: "3a1884f98c114eec87e68a6ce0fe923f662baf9e70239dbe475aeca79c66fc85",
  },
  rpg: {
    shared: "a7b0db8b78ba45523d386a07e13275aa321a688e24d31d8e48da9b2a1f927363",
    kit: "abebf3188b054921f4c0cddac6434bc48c724d8b027b14012a0daf2998090492",
  },
  rts: {
    shared: "32f5cad6ae63695d8c6eb0ba227a5e4c3f85cba31e3ad36872ce098f63e11fa1",
    kit: "bbabd8c6bc3ec08d191f269a38b424f83994dca4db93b220f6a3b21791380837",
  },
  runner: {
    shared: "88ad81a74657da37814e3adedcfa4697b0dad9efa8ca2f820670fa6cd1ca4464",
    kit: "4c7d9de14e6da41c79c374e91819ac9b8b34dd0abccac1e68ea2deb16790ce53",
  },
  sailing: {
    shared: "666062c19bc759875a0e739a12c9bbcb8b3cc2a273b878ce977508c792546d76",
    kit: "bc8f1e82dc600030faf8c0312c526f577062693e8b232cb2e8c029ef2f3d49dd",
  },
  shooter: {
    shared: "4eab92020ad806f22dc5f38465323b0e270515eb0beef4541d36d566e5bddf2b",
    kit: "6bc3c280197b5b933ff0a860ef20f1305c52c0eb942779c3e1b3ff5d7197e75d",
  },
  snow: {
    shared: "2f7526e89d11e8faaa35e2ae49bb311ae46d206fb5500b4cdb7ff76dcfbb02ed",
    kit: "7dbe1e787d5f486d8fa45be8b48bae138e961a957e0b906f37ec8f1cf68752e7",
  },
  "squad-commander": {
    shared: "1a7e4d17d88deafdf5c6abbac2f3e5467cf7210cdc02f74ff68e9a8a4759dd62",
    kit: "8b81347b0b284bce3e2577f86742e84fc47c478cde421f1cdc1dae6386a31e17",
  },
  starter: {
    shared: "6bc5e7b7a273dd6aae5229aab5d5a4f79d43335257b9a8596988f85ea59cb4fc",
    kit: "a32ccd9e7e064516fed94fbe7698e9f523d7f3ed606903b0f82bff9573e39359",
  },
  stealth: {
    shared: "6966cd586887366c229575aeaf8bf1b1aec9cbb3a4dbecf2184ac7a1211ac3cc",
    kit: "2a12191aad3b8138dabc2c35f462ff5ce0a076723044520c27d97e986f925b70",
  },
  "survival-crafting": {
    shared: "27bff4bb7fae29ae8434fb7afda59365934d56d61d4a8d3109ff1e9c0e7dcc3a",
    kit: "313268ffb15a16c2f10b38e6a069c542e72536ac17f5b0417f6826f4be9122be",
  },
  "survival-horror": {
    shared: "cd7214f1e80ffa0086813e76aeddaba3f7d75c0b36778dd6fed37517592ca101",
    kit: "6959b371ff7ec01b8d3ee88aa299568e600977f5b70468c83de1e9ffbfe188e0",
  },
  "tomb-explorer": {
    shared: "683ef7fe0ca380d544cb4adabac5fa30416dd7e48a2fe94fb69f4d7d1b680fe0",
    kit: "01096a4e09358bbe802a84e8f9e1ad319e531e50c211ba3e3c80416d198abaae",
  },
  "tower-defense": {
    shared: "d6866a181fac58f2477ae4f3a85632a08d4b56d3207e09fe2f29a58aafa7a501",
    kit: "fa14a44e449f6fa6061bddc3bc5ebca5d952c01acb9faa1dbafb7c0bd8feb08d",
  },
  "turn-based-tactics": {
    shared: "31a9401c65645f1fafc565a95c49b36dc4bd4994eb0b6016355c98d8072f6bbf",
    kit: "97c0d80d7503310e524796c04f06024ac2346bd92bb4e5fc59c8b97f0572d462",
  },
  // scaffold-pin:end
};

describe("create-threenative", () => {
  it("discovers manifests and generates its template help from them", () => {
    const manifests = discoverKitManifests(TEMPLATE_ROOT);
    expect(manifests.map(({ name }) => name)).toEqual(
      [...manifests].map(({ name }) => name).sort(),
    );
    for (const name of ["minimal", "platformer", "starter"]) {
      expect(manifests.some((manifest) => manifest.name === name)).toBe(true);
    }
    expect(manifests.find(({ name }) => name === "platformer")).toMatchObject({
      blurb: expect.any(String),
      genre: "platformer",
      kit: true,
      title: "Fox Dash",
    });
    const help = cliHelp();
    expect(help).toContain("Templates:");
    const width = Math.max(...manifests.map(({ name }) => name.length));
    for (const manifest of manifests) {
      expect(help).toContain(
        `${manifest.name.padEnd(width)}  ${manifest.title}: ${manifest.blurb}`,
      );
    }
  });

  it("derives the scaffold completion message from every discovered kit", async () => {
    const root = await makeTempDir("threenative-message-manifests-");
    try {
      const templates = path.join(root, "templates");
      await cp(TEMPLATE_ROOT, templates, { recursive: true });
      await cp(path.join(KIT_FIXTURE_ROOT, "scratch"), path.join(templates, "scratch"), {
        recursive: true,
      });
      const manifests = discoverKitManifests(templates);

      expect(scaffoldCompletionMessage(manifests)).toBe(
        `Templates: ${manifests
          .map(({ name }) => (name === "starter" ? `${name} (default)` : name))
          .join(", ")}. Choose with --template <name>.\n`,
      );
      expect(scaffoldCompletionMessage(manifests)).toContain("scratch");
      const source = await readFile(
        path.resolve("packages/create-threenative/src/index.ts"),
        "utf8",
      );
      expect(source).toContain("scaffoldCompletionMessage(discoverKitManifests())");
      expect(source).not.toContain("Templates: minimal (smallest)");
      // Kit-loop rows 1-6 (PRD-750): a cold agent scaffolds from its session folder, so the host
      // never loads the game's .mcp.json (a probe that wrote it mid-session got NO_TOOL) and five
      // builds made zero engine calls. The last line hands it every server through mcp/call.mjs.
      const servers = ["threenative-assets", "threenative-sculpt", "threenative-engine"];
      const next = scaffoldNextSteps("/w/mario64", true, servers);
      expect(next).toMatch(/\/w\/mario64[\s\S]*\.mcp\.json[\s\S]*pnpm test/u);
      expect(next).toContain(`.mcp.json (${servers.join(", ")})`);
      expect(next).toContain(
        "`node /w/mario64/node_modules/@threenative/core/mcp/call.mjs <server>` lists its tools",
      );
      expect(next).toContain(
        "node /w/mario64/node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_capabilities",
      );
      expect(next).toMatch(
        /Read AGENTS\.md once; CLAUDE\.md is its copy, and the skills it names are \.claude\/skills/u,
      );
      expect(scaffoldNextSteps("/w/mario64", false)).toMatch(/pnpm install[\s\S]*\.mcp\.json/u);
      expect(projectMcpServers(root)).toEqual([]);
      // Sandboxes 4-6 (2026-10-27): no reference call even with a ready command, and a printed title
      // list was read and none opened. The scaffold runs the search and prints the pinned sources.
      const calls: string[][] = [];
      const hit = (id: string, kind: string) => ({
        game: "sm64",
        id,
        kind,
        name: id,
        summary: `${id} summary`,
        title: "Super Mario 64",
      });
      const detail = (id: string) =>
        id === "a"
          ? {
              repo: "https://github.com/n64decomp/sm64",
              sha: "9921382a68",
              node: {
                purpose: "Mario actions",
                functions: [
                  { name: "set_mario_action", path: "src/game/mario.c", lines: [979, 1013] },
                ],
              },
              children: [{ id: "wall-kick" }],
            }
          : {
              repo: "https://github.com/n64decomp/sm64",
              sha: "9921382a68",
              card: {
                behavior: `${id} behavior`,
                constants: [
                  {
                    name: "kick speed",
                    value: 24,
                    unit: "units/frame",
                    source: "src/game/mario_actions_airborne.c:12",
                  },
                ],
                sources: [{ path: "src/game/mario_actions_airborne.c", line: 40 }],
              },
            };
      const digest = referenceDigest("/w/mario64", "mario", (args) => {
        calls.push(args);
        if (args[1] === "engine_reference_detail")
          return JSON.stringify(detail(JSON.parse(args[2] ?? "{}").id));
        return JSON.stringify({
          results: [hit("a", "node"), ...["b", "c", "d", "e", "f"].map((id) => hit(id, "card"))],
        });
      });
      const engine = "/w/mario64/node_modules/@threenative/core/mcp/engine.mjs";
      expect(calls).toEqual([
        [engine, "engine_search_references", '{"situation":"mario"}'],
        [engine, "engine_reference_detail", '{"game":"sm64","id":"a","kind":"node"}'],
        [engine, "engine_reference_detail", '{"game":"sm64","id":"b","kind":"card"}'],
        [engine, "engine_reference_detail", '{"game":"sm64","id":"c","kind":"card"}'],
      ]);
      expect(digest).toContain('Mechanics references for "mario"');
      expect(digest).toContain(
        "- Super Mario 64 / a: a summary\n  https://github.com/n64decomp/sm64@9921382: Mario actions\n  set_mario_action src/game/mario.c:979\n  children: wall-kick\n",
      );
      expect(digest).toContain(
        "- Super Mario 64 / b: b summary\n  https://github.com/n64decomp/sm64@9921382: b behavior\n  kick speed = 24 units/frame (src/game/mario_actions_airborne.c:12)\n  sources: src/game/mario_actions_airborne.c:40\n",
      );
      expect(digest).toContain("- Super Mario 64 / d: d summary\n- Super Mario 64 / e:");
      expect(digest).not.toContain("- Super Mario 64 / f:");
      expect(digest).toContain(
        `node /w/mario64/node_modules/@threenative/core/mcp/call.mjs threenative-engine engine_search_references '{"situation":"<mechanic>"}'`,
      );
      expect(
        referenceDigest("/w/mario64", "mario", () => {
          throw new Error("TN_REFERENCES_OFFLINE: fetch failed\nstack");
        }),
      ).toBe("References unavailable: TN_REFERENCES_OFFLINE: fetch failed\n");
      expect(referenceDigest("/w/x", "zzz", () => '{"results":[]}')).toBe(
        'No mechanics references match "zzz".\n',
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("keeps package flags and template substitution single-sourced", async () => {
    const source = await readFile(path.resolve("packages/create-threenative/src/index.ts"), "utf8");
    expect(source.match(/const PACKAGE_SOURCE_FLAGS =/gu)).toHaveLength(1);
    expect(
      source.match(/type PackageSourceName = keyof typeof PACKAGE_SOURCE_FLAGS;/gu),
    ).toHaveLength(1);
    expect(source).not.toMatch(/type PackageSourceName = ["']/u);
    expect(
      source.match(/for \(const \[name, flag\] of Object\.entries\(PACKAGE_SOURCE_FLAGS\)\)/gu),
    ).toHaveLength(1);
    expect(source).not.toContain("for (const [name, flag] of [");
    expect(source.match(/function substituteTemplateVariables\(/gu)).toHaveLength(1);
    // Declaration plus its one call: `renderTemplate`. The reference bundle no longer renders
    // through it (PRD-449), so a second call site means a new substitution nobody gated.
    expect(source.match(/substituteTemplateVariables\(/gu)).toHaveLength(2);
    expect(source.match(/replaceAll\(placeholder, value\)/gu)).toHaveLength(1);
  });

  it.each([undefined, {}])(
    "pins the supported packageManager in generated projects (%j)",
    async (packageSources) => {
      const root = await makeTempDir("threenative-scaffold-pm-");
      try {
        const created = await createProject(
          { install: false, packageSources, target: "pm-game", template: "starter" },
          root,
        );
        const manifest = JSON.parse(
          await readFile(path.join(created.target, "package.json"), "utf8"),
        ) as { packageManager?: string };
        expect(manifest.packageManager).toBe("pnpm@10.25.0");
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  // Every kit, not one: a kit is usable only when its scaffold carries the whole authoring layer and
  // doctor reads it back as ok (PRD-922).
  it.each(ALL_TEMPLATES)(
    "stamps the %s authoring layer it wrote, and doctor reports it ok (PRD-829)",
    async (template) => {
      const root = await makeTempDir("threenative-scaffold-stamp-");
      try {
        const { target } = await createProject(
          { install: false, target: "stamped", template },
          root,
        );
        const stamp = JSON.parse(
          await readFile(path.join(target, ".threenative/agent-files.json"), "utf8"),
        ) as { createThreenative: string; kit: string; files: Record<string, string> };
        const own = JSON.parse(
          await readFile(path.resolve("packages/create-threenative/package.json"), "utf8"),
        ) as { version: string };
        expect({ version: stamp.createThreenative, kit: stamp.kit }).toEqual({
          version: own.version,
          kit: template,
        });
        for (const file of [
          "AGENTS.md",
          "CLAUDE.md",
          ".claude/settings.json",
          ".claude/hooks/discovery-gate.mjs",
          ".agents/skills/threenative-capabilities/SKILL.md",
        ])
          expect(Object.keys(stamp.files)).toContain(file);
        for (const [file, hash] of Object.entries(stamp.files))
          expect(
            createHash("sha256")
              .update(await readFile(path.join(target, file)))
              .digest("hex"),
            file,
          ).toBe(hash);
        const { diagnoseProject, readProject } = await import("../src/doctor.js");
        const report = diagnoseProject(await readProject(target));
        expect(report.checks.find(({ name }) => name === "authoring layer")).toMatchObject({
          status: "ok",
        });
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    },
    60_000,
  );

  it("keeps every no-install scaffold tree byte-stable, in a shared and a kit hash", async () => {
    const targets = corpusTargets as Readonly<Record<string, string>>;
    const actual: Record<string, IScaffoldTreePin> = {};
    for (const template of ALL_TEMPLATES) {
      const target = targets[template] as string;
      expect(SCAFFOLD_TREE_HASHES[template]).toBeDefined();
      const buckets = await scaffoldTreeBuckets(target, template);
      actual[template] = { kit: buckets.kit, shared: buckets.shared };
      if (template === "platformer") {
        await expect(stat(path.join(target, "assets/sky.jpg"))).rejects.toThrow(/ENOENT/u);
      }
      if (template === "collectathon" || template === "adventure") {
        // Hop Garden's and Lantern Vale's geometry is procedural; their tiling surfaces are images (owner,
        // 2026-10-24: "make sure it doesnt bloat the games with many mb"): at most 1.5 MB, each
        // traced in PROVENANCE.md.
        const files = await readdir(path.join(target, "assets"), { recursive: true });
        const sizes = await Promise.all(
          files.map(async (file) => {
            const info = await stat(path.join(target, "assets", file));
            return info.isFile() ? info.size : 0;
          }),
        );
        expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(1_500_000);
        // The textures ship once in `template-assets/assets/tex-*`; the licence record follows.
        const provenance = await readFile(path.join(target, "assets", "tex-PROVENANCE.md"), "utf8");
        const textures = files.filter((name) => name.endsWith(".webp"));
        expect(textures).toHaveLength(template === "collectathon" ? 12 : 5);
        for (const file of textures) expect(provenance).toContain(path.basename(file).slice(4));
      }
      if (template === "kart") {
        // Clover Cup is all procedural (owner, 2026-10-24): no assets folder and
        // no image or model file but the shared icon, so every texture is painted in code.
        await expect(stat(path.join(target, "assets"))).rejects.toThrow(/ENOENT/u);
        const media = (await readdir(target, { recursive: true })).filter(
          (file) =>
            /\.(png|jpe?g|webp|ktx2|hdr|exr|glb|gltf|fbx|obj)$/u.test(file) &&
            file !== path.join("public", "icon.png"),
        );
        expect(media).toEqual([]);
      }
    }
    // Two hashes per kit, so a stale pin says which side of the scaffold moved.
    for (const [template, buckets] of Object.entries(actual)) {
      expect(SCAFFOLD_TREE_HASHES[template], template).toEqual({
        kit: buckets.kit,
        shared: buckets.shared,
      });
    }
    expect(Object.keys(actual).sort()).toEqual([...ALL_TEMPLATES].sort());
  });

  it("ships the quality gate as two thin root configs and three scripts in every template", async () => {
    const targets = corpusTargets as Readonly<Record<string, string>>;
    for (const template of ALL_TEMPLATES) {
      const target = targets[template] as string;
      const nonblank = (
        await Promise.all(
          ["eslint.config.js", "biome.json"].map((name) =>
            readFile(path.join(target, name), "utf8"),
          ),
        )
      )
        .join("\n")
        .split("\n")
        .filter((line) => line.trim() !== "").length;
      expect(nonblank, `${template} config lines`).toBeLessThanOrEqual(80);
      const manifest = JSON.parse(await readFile(path.join(target, "package.json"), "utf8")) as {
        devDependencies: Record<string, string>;
        scripts: Record<string, string>;
      };
      expect(manifest.scripts.check, template).toBe(
        "pnpm typecheck && pnpm lint && pnpm format:check",
      );
      expect(manifest.scripts.lint, template).toBe("eslint src");
      expect(manifest.scripts["format:check"], template).toBe("biome format src");
      expect(manifest.scripts.test, template).toMatch(/^pnpm check && /u);
      expect(manifest.devDependencies.eslint, template).toMatch(/^\d/u);
      expect(manifest.devDependencies["@biomejs/biome"], template).toMatch(/^\d/u);
      expect(Object.values(manifest.scripts).join(" "), template).not.toContain("npx");
    }
  });

  it("copies the canonical native icon to every fixed generated output", async () => {
    const canonical = await readFile(
      path.resolve("packages/create-threenative/template-assets/icon.png"),
    );
    const root = await makeTempDir("threenative-scaffold-icon-");
    try {
      for (const template of ALL_TEMPLATES) {
        const { target } = await createProject(
          { install: false, target: `${template}-game`, template },
          root,
        );
        expect(await readFile(path.join(target, "public/icon.png")), template).toEqual(canonical);
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  // PRD-449: the pages ship inside the installed `create-threenative`, so the scaffold writes no
  // `agent-docs/` at all. The links the generated instructions carry must still resolve, or a
  // cold agent follows one into a dead path — checked here against the package's bundle, which is
  // exactly what the package's `files` list installs.
  //
  // One page is not in a source checkout: PRD-836 made the capability reference prepack output, so
  // a clone that never ran `pnpm build` has no file to look at. `publication.spec.ts` asserts the
  // packed tarball carries it, which is where the link actually has to resolve.
  it("should ship no reference bundle and leave every link resolving in the package", async () => {
    const root = await makeTempDir("threenative-reference-bundle-");
    const bundleDirectory = path.resolve("packages/create-threenative/agent-docs/references");
    try {
      const result = await createProject(
        { install: false, target: "my-game", template: "starter" },
        root,
      );
      await expect(lstat(path.join(result.target, "agent-docs"))).rejects.toThrow();
      const instructionFiles = [
        "AGENTS.md",
        "CLAUDE.md",
        ...(await readdir(path.join(result.target, ".agents/skills"))).map(
          (skill) => `.agents/skills/${skill}/SKILL.md`,
        ),
      ];
      for (const file of instructionFiles) {
        const content = await readFile(path.join(result.target, file), "utf8");
        const pages = [
          ...content.matchAll(
            /create-threenative\/agent-docs\/references\/([a-z0-9][a-z0-9-]*\.md)/gu,
          ),
        ]
          .map((match) => match[1] ?? "")
          .filter((page) => !PACK_GENERATED_PAGES.includes(page));
        for (const page of pages) {
          expect(
            existsSync(path.join(bundleDirectory, page)),
            `${file} links a page the package does not ship: ${page}`,
          ).toBe(true);
        }
        // Not a vacuous pass: the kit router names the conventions page, its kit notes and the recipes.
        if (file === "AGENTS.md") expect(pages.length).toBeGreaterThanOrEqual(4);
      }
      // Nothing substitutes into the pages any more, so a token would ship literally.
      for (const page of await readdir(bundleDirectory)) {
        const content = await readFile(path.join(bundleDirectory, page), "utf8");
        expect(content, page).not.toContain("__PROJECT_NAME__");
        expect(content, page).not.toContain("__PROJECT_ID__");
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("should expose the shared visual workflow and authoring scripts in a fresh scaffold", async () => {
    const root = await makeTempDir("threenative-dream-loop-scaffold-");
    try {
      const result = await createProject(
        { install: false, target: "dream-game", template: "starter" },
        root,
      );
      // The page lives in the installed package, not the project (PRD-449); the generated skill
      // still points at the file it ships.
      const workflow = await readFile(
        path.resolve("packages/create-threenative/agent-docs/references/dream-loop.md"),
        "utf8",
      );
      expect(workflow).toContain("node scripts/reference.mjs");
      expect(workflow).toContain("node scripts/visual-loop.mjs");
      expect(workflow).toContain("Anshu Chimala");
      for (const host of [".agents/skills", ".claude/skills"]) {
        const visual = await readFile(
          path.join(result.target, host, "threenative-visuals/SKILL.md"),
          "utf8",
        );
        const assets = await readFile(
          path.join(result.target, host, "threenative-assets/SKILL.md"),
          "utf8",
        );
        expect(visual).toContain(REFERENCE_PREFIX);
        expect(assets).toContain(REFERENCE_PREFIX);
      }
      await expect(stat(path.join(result.target, "scripts/reference.mjs"))).resolves.toBeTruthy();
      await expect(stat(path.join(result.target, "scripts/visual-loop.mjs"))).resolves.toBeTruthy();
      const gitignore = await readFile(path.join(result.target, ".gitignore"), "utf8");
      for (const rule of [
        ".dream-loop/",
        ".threenative/discovery-gate.json",
        "node_modules/",
        ".env",
        ".env.*",
        "!.env.example",
      ])
        expect(gitignore).toContain(rule);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  // One stored copy, two host directories. A duplicated skill drifts the day one adapter is
  // edited, and a copied `capabilities.json` drifts the day the engine dependency moves — the
  // installed `@threenative/core` copy is what the MCP actually reads.
  it("should store each skill once and link it into the Claude host directory", async () => {
    const root = await makeTempDir("threenative-single-skill-copy-");
    try {
      const { target } = await createProject(
        { install: false, target: "linked-skill-game", template: "starter" },
        root,
      );
      const claudeSkills = path.join(target, ".claude", "skills");
      const stored = (
        await readdir(path.join(target, ".agents", "skills"), { withFileTypes: true })
      )
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      expect(stored.length).toBeGreaterThan(0);
      // Claude Code gets builder and verifier as subagents, not skills, so it has no skill to link.
      const linked = (await readdir(claudeSkills, { withFileTypes: true })).map(
        (entry) => entry.name,
      );
      for (const subagentOnly of ["threenative-builder", "threenative-verifier"]) {
        expect(stored).toContain(subagentOnly);
        expect(linked, subagentOnly).not.toContain(subagentOnly);
        await expect(lstat(path.join(claudeSkills, subagentOnly))).rejects.toThrow();
        await expect(
          lstat(path.join(target, ".claude", "agents", `${subagentOnly}.md`)),
        ).resolves.toBeTruthy();
      }
      expect(linked.sort()).toEqual(
        stored.filter((name) => !["threenative-builder", "threenative-verifier"].includes(name)),
      );
      for (const name of linked) {
        const link = path.join(claudeSkills, name);
        expect((await lstat(link)).isSymbolicLink(), `${name} is a second stored copy`).toBe(true);
        expect(await realpath(link)).toBe(
          await realpath(path.join(target, ".agents", "skills", name)),
        );
      }
      for (const dropped of ["capabilities.json", "AGENT-ROLES.md"]) {
        await expect(lstat(path.join(target, dropped)), dropped).rejects.toThrow();
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  // One stored copy per skill: `.claude/skills` is a symlink into `.agents/skills`, so breaking the
  // stored file breaks both host reads the scaffolder asserts on.
  it.each([
    "agent-files/.agents/skills/threenative-visuals/SKILL.md",
    "agent-files/.agents/skills/threenative-assets/SKILL.md",
  ])("should fail when %s names an absent dream-loop recipe", async (relativePath) => {
    const source = await readFile(
      path.resolve("packages/create-threenative", relativePath),
      "utf8",
    );
    await withBrokenTemplateFile(
      relativePath,
      source.replaceAll(
        `${REFERENCE_PREFIX}dream-loop.md`,
        `${REFERENCE_PREFIX}missing-dream-loop.md`,
      ),
      async (root) => {
        await expect(
          createProject(
            { install: false, target: "broken-dream-game", template: "starter" },
            path.dirname(root),
            root,
          ),
        ).rejects.toThrow(/RED observed: referenced recipe missing/u);
      },
    );
  });

  it("should preserve asset licensing and sculpt gates when target acquisition is used", async () => {
    const recipe = await readFile(
      path.resolve("packages/create-threenative/agent-docs/references/sculpt-from-a-reference.md"),
      "utf8",
    );
    expect(recipe).toContain(`${REFERENCE_PREFIX}dream-loop.md`);
    expect(recipe).toContain("CREDITS.md");
    const assets = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files",
        ".agents/skills",
        "threenative-assets/SKILL.md",
      ),
      "utf8",
    );
    expect(assets).toContain("sculpt_plan");
    expect(assets).toContain("sculpt_spec_gate");
    expect(assets).toContain("sculpt_compare");
    expect(assets).toContain("sculpt_pass_gate");
    expect(assets).toContain(`${REFERENCE_PREFIX}dream-loop.md`);
    expect(assets).toContain("CREDITS.md");
  });

  it.each(ALL_TEMPLATES)(
    "should overlay the canonical builder and verifier roles on the %s scaffold",
    async (template) => {
      const root = await makeTempDir(`threenative-agent-roles-${template}-`);
      try {
        const result = await createProject(
          { install: false, target: `${template}-game`, template },
          root,
        );
        const contents = await Promise.all(
          AGENT_ROLE_PATHS.map(async (relativePath) => {
            const content = await readFile(path.join(result.target, relativePath), "utf8");
            expect(content, relativePath).not.toContain("__PROJECT_NAME__");
            expect(content, relativePath).not.toContain("__PROJECT_ID__");
            return [relativePath, content] as const;
          }),
        );
        const files = new Map(contents);
        const builder = files.get(".threenative/agents/builder.md") ?? "";
        const verifier = files.get(".threenative/agents/verifier.md") ?? "";
        expect(builder).toContain("one bounded player-visible outcome");
        expect(builder).toContain("engine-owned or game-owned");
        expect(builder).toContain("production readiness");
        expect(verifier.toLowerCase()).toContain("read-only");
        expect(verifier).toContain("must not edit");
        expect(new Set(verifier.match(/`(?:PASS|REQUEST_CHANGES|NOT_OBSERVED)`/gu))).toEqual(
          new Set(["`PASS`", "`REQUEST_CHANGES`", "`NOT_OBSERVED`"]),
        );

        const adapterPaths = [
          [".claude/agents/threenative-builder.md", ".claude/agents/threenative-verifier.md"],
          [
            ".agents/skills/threenative-builder/SKILL.md",
            ".agents/skills/threenative-verifier/SKILL.md",
          ],
        ] as const;
        for (const [builderPath, verifierPath] of adapterPaths) {
          const builderAdapter = files.get(builderPath) ?? "";
          const verifierAdapter = files.get(verifierPath) ?? "";
          expect(builderAdapter).toContain(".threenative/agents/builder.md");
          expect(builderAdapter).toContain("AGENTS.md");
          expect(verifierAdapter).toContain(".threenative/agents/verifier.md");
          expect(verifierAdapter).toContain("AGENTS.md");
          expect(builderAdapter.length).toBeLessThan(500);
          expect(verifierAdapter.length).toBeLessThan(500);
        }

        const bugSkillBodies = await Promise.all(
          BUG_REPORT_SKILL_PATHS.map(async (relativePath) => {
            const content = await readFile(path.join(result.target, relativePath), "utf8");
            expect(content, relativePath).not.toContain("__PROJECT_NAME__");
            expect(content, relativePath).not.toContain("__PROJECT_ID__");
            return content;
          }),
        );
        for (const skill of bugSkillBodies) {
          expect(skill).toContain("gh auth status");
          expect(skill).toContain("gh issue create");
          expect(skill).toContain("ThreeNativeHQ/threenative");
        }
        // Both host adapters ship one recipe; a drift between them ships two contracts.
        expect(new Set(bugSkillBodies).size).toBe(1);
        const packageJson = JSON.parse(
          await readFile(path.join(result.target, "package.json"), "utf8"),
        ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
        const dependencyNames = [
          ...Object.keys(packageJson.dependencies ?? {}),
          ...Object.keys(packageJson.devDependencies ?? {}),
        ];
        expect(dependencyNames).not.toContain("claude");
        expect(dependencyNames).not.toContain("codex");
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it("keeps the starter's shipped assets mobile-shippable", async () => {
    // Decoder-free mobile cooking may emit raw ASTC, while Basis and Meshopt still need decoders.
    // Check the produced KTX2 headers rather than treating every KTX2 as Basis.
    const root = await makeTempDir("threenative-scaffold-mobile-");
    try {
      await mkdir(path.join(root, "assets"), { recursive: true });
      await cp(path.join(TEMPLATE_ROOT, "starter", "assets"), path.join(root, "assets"), {
        recursive: true,
      });
      // The web cook resolves three's Basis transcoder from the project, as a scaffold would.
      await mkdir(path.join(root, "node_modules"));
      await symlink(
        await realpath(path.resolve("packages/create-threenative/node_modules/three")),
        path.join(root, "node_modules", "three"),
        "dir",
      );
      // Gradients with ±3 levels of noise resist PNG compression without violating PRD-351's quality floor like pure noise.
      const noise = (x: number, y: number, shift: number): number => {
        let value = Math.imul(x + 1, 0x45d9f3b) ^ Math.imul(y + 1, 0x27d4eb2d);
        value ^= value >>> 16;
        return ((value >>> shift) % 7) - 3;
      };
      await writeFile(
        path.join(root, "assets", "web-codec-proof.png"),
        rgbaPng({
          blue: (x, y) => 48 + Math.floor((x + y) / 2) + noise(x, y, 16),
          green: (x, y) => 48 + y + noise(x, y, 8),
          height: 128,
          red: (x, y) => 48 + x + noise(x, y, 0),
          width: 128,
        }),
      );

      await compileAssets({
        cwd: root,
        platform: "android",
        runtimeDecoders: { ktx2: false, meshopt: false },
      });
      const android = JSON.parse(
        await readFile(path.join(root, "public", "assets.manifest.json"), "utf8"),
      ) as { entries: Record<string, { extensions?: string[]; output: string; format?: string }> };
      const mobileOutputs = Object.values(android.entries);
      expect(mobileOutputs.length).toBeGreaterThan(0);
      expect(
        mobileOutputs.some((entry) => /\.ktx2$/u.test(entry.output) && entry.format === "astc4x4"),
      ).toBe(true);
      for (const entry of mobileOutputs) {
        if (/\.ktx2$/u.test(entry.output)) {
          const raw = readKTX2(await readFile(path.join(root, "public", entry.output)));
          expect([157, 158]).toContain(raw.vkFormat);
          expect(raw.supercompressionScheme).toBe(0);
          expect(raw.globalData).toBeNull();
          const levels = Math.floor(Math.log2(Math.max(raw.pixelWidth, raw.pixelHeight))) + 1;
          expect(raw.levelCount).toBe(levels);
          expect(raw.levels).toHaveLength(levels);
          for (const [mip, level] of raw.levels.entries()) {
            const bytes =
              Math.ceil(Math.max(1, raw.pixelWidth >> mip) / 4) *
              Math.ceil(Math.max(1, raw.pixelHeight >> mip) / 4) *
              16;
            expect(level.levelData.byteLength).toBe(bytes);
            expect(level.uncompressedByteLength).toBe(bytes);
          }
          expect(entry.format).toBe("astc4x4");
        }
        expect(entry.extensions ?? []).not.toContain("EXT_meshopt_compression");
      }

      await rm(path.join(root, "public"), { force: true, recursive: true });
      await compileAssets({ cwd: root, platform: "web" });
      const web = JSON.parse(
        await readFile(path.join(root, "public", "assets.manifest.json"), "utf8"),
      ) as { entries: Record<string, { output: string }> };
      expect(web.entries["native-proof.png"]?.output).toMatch(/\.png$/u);
      expect(web.entries["web-codec-proof.png"]?.output).toMatch(/\.ktx2$/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("should generate the starter tree without catalog protocols", async () => {
    const root = await makeTempDir("threenative-scaffold-");
    try {
      const result = await createProject(
        { install: false, target: "my-game", template: "starter" },
        root,
      );
      expect(result.template).toBe("starter");
      const packageJson = await readFile(path.join(result.target, "package.json"), "utf8");
      expect(packageJson).not.toContain("catalog:");
      const packageManifest = JSON.parse(packageJson) as {
        pnpm?: { patchedDependencies?: Record<string, string> };
      };
      expect(packageManifest.pnpm?.patchedDependencies).toEqual({
        "three@0.187.0": "patches/three@0.187.0.patch",
        "vite@8.2.0": "patches/vite@8.2.0.patch",
        "@tailwindcss/node@4.3.3": "patches/@tailwindcss__node@4.3.3.patch",
      });
      // The tree hash reads a framework patch by name only, so the bytes are held here: each copy
      // is exactly the patch its package installs.
      const repoRoot = path.resolve(import.meta.dirname, "../../..");
      for (const [copy, source] of [
        ["three@0.187.0.patch", "packages/core/patches/three@0.187.0.patch"],
        ["vite@8.2.0.patch", "patches/vite@8.2.0.patch"],
        ["@tailwindcss__node@4.3.3.patch", "patches/@tailwindcss__node@4.3.3.patch"],
      ] as const) {
        expect(await readFile(path.join(result.target, "patches", copy))).toEqual(
          await readFile(path.join(repoRoot, source)),
        );
      }
      // The whole point of the cut (PRD-449): a new game proves itself with four scenarios, and
      // the engine's own guards live outside the template. The directories are the contract here;
      // the tree pin owns which files must exist.
      expect(
        (await readdir(path.join(result.target, "playtests"))).filter((name) =>
          name.endsWith(".playtest.json"),
        ),
      ).toEqual([
        "checkpoint-smoke.playtest.json",
        "movement.playtest.json",
        "play.playtest.json",
        "production-readiness.playtest.json",
        "restart-loading.playtest.json",
        "survives.playtest.json",
      ]);
      // A scaffolded project must land with audio every target can decode, WAV included, or its
      // first `--target android` build installs and shows nothing.
      const pickupAudio = await readFile(path.join(result.target, "assets/pickup.wav"));
      expect(pickupAudio.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(pickupAudio.subarray(8, 12).toString("ascii")).toBe("WAVE");
      const agents = await readFile(path.join(result.target, "AGENTS.md"), "utf8");
      expect(agents).toContain("my-game");
      expect(agents).not.toContain("__PROJECT_NAME__");
      await expect(readFile(path.join(result.target, "CLAUDE.md"), "utf8")).resolves.toContain(
        "Generated mirror of AGENTS.md",
      );
      await expect(
        readFile(path.join(result.target, "src/entities/Player.ts"), "utf8"),
      ).resolves.toContain("debug()");
      await expect(
        readFile(path.join(result.target, "src/scenes/Play.ts"), "utf8"),
      ).resolves.toMatch(/ctx\.entities\.add\(\s*"player"/u);
      const renderFiles = await Promise.all(
        ["lighting.ts", "postprocessing.ts", "materials.ts"].map((file) =>
          readFile(path.join(result.target, "src/render", file), "utf8"),
        ),
      );
      expect(
        renderFiles.join("\n").replaceAll('from "@threenative/core"', 'from "shared-core"'),
      ).not.toContain("@threenative/");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // The compile step owns public/'s generated outputs; the sources ship in assets/. With no
  // raw copy left in public/, any dev server or build must compile first — which is what
  // playtests/assets.playtest.json proves against a served game.
  it("should ship source assets and never scaffold an empty assets directory", async () => {
    const root = await makeTempDir("threenative-scaffold-assets-");
    try {
      const result = await createProject(
        { install: false, target: "my-game", template: "starter" },
        root,
      );
      await expect(
        readFile(path.join(result.target, "assets/native-proof.glb")),
      ).resolves.toBeTruthy();
      const gitignore = await readFile(path.join(result.target, ".gitignore"), "utf8");
      expect(gitignore).toContain("public/assets.manifest.json");
      for (const absent of ["assets/.gitkeep", "public/assets.manifest.json"]) {
        await expect(stat(path.join(result.target, absent))).rejects.toThrow();
      }
      // The packed CLI itself depends on @threenative/assets, so a local-pack install needs a
      // pnpm override per provided source, not just a rewritten direct pin.
      const sourced = await createProject(
        {
          install: false,
          packageSources: {
            "@threenative/assets": "/tmp/assets.tgz",
            "create-threenative": "/tmp/cli.tgz",
          },
          target: "sourced-game",
          template: "starter",
        },
        root,
      );
      const sourcedManifest = JSON.parse(
        await readFile(path.join(sourced.target, "package.json"), "utf8"),
      ) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        pnpm?: { overrides?: Record<string, string> };
      };
      expect(sourcedManifest.devDependencies?.["@threenative/assets"]).toBe("file:/tmp/assets.tgz");
      expect(sourcedManifest.dependencies?.["@threenative/assets"]).toBeUndefined();
      expect(sourcedManifest.pnpm?.overrides).toMatchObject({
        "@threenative/assets": "file:/tmp/assets.tgz",
        "create-threenative": "file:/tmp/cli.tgz",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("should generate loader-valid identifiers at the leading-digit boundary", async () => {
    const root = await makeTempDir("threenative-scaffold-identifiers-");
    try {
      for (const [target, expectedId] of [
        ["123-game", "com.threenative.game123game"],
        ["fox-game", "com.threenative.foxgame"],
      ] as const) {
        const result = await createProject({ install: false, target, template: "minimal" }, root);
        await expect(loadConfig(result.target)).resolves.toMatchObject({
          app: { id: expectedId },
          ui: { renderer: "native" },
        });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("should scaffold the minimal kit with a render layer and a game entry", async () => {
    const root = await makeTempDir("threenative-minimal-render-");
    try {
      const result = await createProject(
        { install: false, target: "minimal-look", template: "minimal" },
        root,
      );
      // Not a list of names and not a frozen count: the allowlist owns which kinds of file may
      // ship and the tree pin owns every byte, so this only holds the kit to having a look at all.
      expect(await readdir(path.join(result.target, "src/render"))).not.toHaveLength(0);
      await expect(readFile(path.join(result.target, "src/game.ts"), "utf8")).resolves.toContain(
        "export default game",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(ALL_TEMPLATES)(
    "should bind the game used by UI intents in the %s template",
    async (template) => {
      const source = await readFile(path.join(TEMPLATE_ROOT, template, "src/game.ts"), "utf8");
      if (!source.includes("game.ui.onIntent")) return;
      expect(source).toContain("const game = defineGame");
      expect(source).toContain("export default game");
    },
  );

  it("should not ship recast in a build that never imports the navigation entry", async () => {
    const root = await makeTempDir("threenative-minimal-bundle-");
    try {
      const result = await createProject(
        { install: false, target: "minimal-bundle", template: "minimal" },
        root,
      );
      // This build checks core's bundle, not an engine: it names the legacy engine so it needs no Wasm module.
      const configPath = path.join(result.target, "threenative.config.ts");
      await writeFile(
        configPath,
        (await readFile(configPath, "utf8")).replace(
          "const config: IThreeNativeConfig = {",
          'const config: IThreeNativeConfig = {\n  engine: "threejs",',
        ),
      );
      const scope = path.join(result.target, "node_modules", "@threenative");
      await mkdir(scope, { recursive: true });
      await symlink(path.resolve("packages/core"), path.join(scope, "core"), "dir");
      await symlink(path.resolve("packages/physics"), path.join(scope, "physics"), "dir");
      // The template vite.config.ts imports watchAssets from @threenative/assets in serve
      // mode; a build that resolves the config needs the package present to reject it.
      await symlink(path.resolve("packages/assets"), path.join(scope, "assets"), "dir");
      await symlink(
        path.resolve("packages/create-threenative"),
        path.join(result.target, "node_modules", "create-threenative"),
        "dir",
      );
      const pnpmPackages = await readdir(path.resolve("node_modules/.pnpm"));
      const vitePackage = pnpmPackages.find((entry) => entry.startsWith("vite@"));
      const threePackage = pnpmPackages.find((entry) => entry.startsWith("three@"));
      if (vitePackage === undefined || threePackage === undefined) {
        throw new Error("Bundle isolation requires the workspace Vite and Three.js packages.");
      }
      await symlink(
        path.resolve("node_modules/.pnpm", vitePackage, "node_modules/vite"),
        path.join(result.target, "node_modules", "vite"),
        "dir",
      );
      await symlink(
        path.resolve("node_modules/.pnpm", threePackage, "node_modules/three"),
        path.join(result.target, "node_modules", "three"),
        "dir",
      );
      try {
        const viteCli = path.resolve(
          "node_modules/.pnpm",
          vitePackage,
          "node_modules/vite/bin/vite.js",
        );
        await run(process.execPath, [viteCli, "build", result.target], { cwd: process.cwd() });
      } catch (error) {
        const output = error as { code?: string | number; stderr?: string; stdout?: string };
        throw new Error(
          `${error instanceof Error ? error.message : String(error)} code=${output.code ?? "unknown"}\n${output.stdout ?? ""}\n${output.stderr ?? ""}`,
        );
      }
      const distRoot = path.join(result.target, "dist");
      const entries = await readdir(distRoot, { recursive: true });
      const files = (
        await Promise.all(
          entries.map(async (entry) => {
            const relativePath = String(entry);
            return (await stat(path.join(distRoot, relativePath))).isFile()
              ? relativePath
              : undefined;
          }),
        )
      ).filter((entry): entry is string => entry !== undefined);
      const artifactNames = files.filter((file) => file.toLowerCase().includes("recast"));
      const contents = await Promise.all(
        files.map(async (file) => {
          const value = await readFile(path.join(result.target, "dist", file));
          return value.toString("utf8");
        }),
      );

      expect(artifactNames).toEqual([]);
      expect(contents.join("\n")).not.toMatch(/recast-navigation|@recast-navigation/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("should parse the no-install and template flags", () => {
    expect(parseArgs(["my-game", "--template", "minimal", "--no-install"])).toEqual({
      install: false,
      target: "my-game",
      template: "minimal",
    });
  });

  it("should reject an occupied or file target and create nested parents", async () => {
    const root = await makeTempDir("threenative-target-collisions-");
    try {
      await mkdir(path.join(root, "occupied"), { recursive: true });
      await writeFile(path.join(root, "occupied", "keep.txt"), "x");
      await expect(createProject({ install: false, target: "occupied" }, root)).rejects.toThrow(
        /already exists and is not empty/u,
      );

      await writeFile(path.join(root, "a-file"), "x");
      await expect(createProject({ install: false, target: "a-file" }, root)).rejects.toThrow(
        /already exists and is not empty/u,
      );

      const result = await createProject({ install: false, target: "nested/deep/game" }, root);
      expect(result.target.endsWith("nested/deep/game")).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("should fail closed on a malformed kit manifest with the exact named codes", async () => {
    const templates = path.join(await makeTempDir("threenative-kit-manifest-"), "templates");
    const valid = {
      blurb: "collect pickups",
      genre: "arcade",
      kit: true,
      name: "pickup",
      title: "Pickup Run",
    };
    const cases: ReadonlyArray<[string, string, RegExp]> = [
      ["noparse", "not json", /TN_KIT_MANIFEST_INVALID.*JSON could not be parsed/u],
      ["array", "[]", /root must be an object/u],
      [
        "name-mismatch",
        JSON.stringify({ ...valid, name: "other" }),
        /name 'other' must match directory 'name-mismatch'/u,
      ],
      [
        "not-kit",
        JSON.stringify({ ...valid, name: "not-kit", kit: "yes" }),
        /kit must be a boolean/u,
      ],
      [
        "no-blurb",
        JSON.stringify({ ...valid, name: "no-blurb", blurb: "" }),
        /blurb must be a non-empty string/u,
      ],
      [
        "no-genre",
        JSON.stringify({ ...valid, name: "no-genre", genre: 7 }),
        /genre must be a non-empty string/u,
      ],
      [
        "no-title",
        JSON.stringify({ ...valid, name: "no-title", title: "" }),
        /title must be a non-empty string/u,
      ],
    ];
    try {
      for (const [name, content, expected] of cases) {
        const directory = path.join(templates, name);
        await mkdir(directory, { recursive: true });
        await writeFile(path.join(directory, "kit.json"), content);
        try {
          expect(() => discoverKitManifests(templates)).toThrow(expected);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      }
      expect(discoverKitManifests(templates)).toEqual([]);
    } finally {
      await rm(templates, { recursive: true, force: true });
    }
  });

  it("should parse flags that precede the target directory", () => {
    expect(parseArgs(["--no-install", "my-game"])).toEqual({
      install: false,
      target: "my-game",
    });
    expect(parseArgs(["--template", "minimal", "--no-install", "my-game"])).toEqual({
      install: false,
      target: "my-game",
      template: "minimal",
    });
  });

  it("should parse equals-form flags", () => {
    expect(parseArgs(["--template=minimal", "my-game"])).toEqual({
      install: true,
      target: "my-game",
      template: "minimal",
    });
    expect(parseArgs(["--no-install", "--cli-package=/tmp/cli.tgz", "my-game"])).toEqual({
      install: false,
      packageSources: { "create-threenative": "/tmp/cli.tgz" },
      target: "my-game",
    });
  });

  it("should fail closed on unknown and dangling flags instead of ignoring them", () => {
    expect(() => parseArgs(["my-game", "--tempalte", "minimal"])).toThrow(
      "Unknown option '--tempalte'. Usage: pnpm create threenative my-game",
    );
    expect(() => parseArgs(["my-game", "--template"])).toThrow(
      "Option '--template' requires a value. Usage: pnpm create threenative my-game",
    );
    expect(() => parseArgs(["my-game", "other-game"])).toThrow(
      "Unexpected extra argument 'other-game'. Usage: pnpm create threenative my-game",
    );
  });

  it("should scaffold the platformer template with no catalog protocols", async () => {
    const root = await makeTempDir("threenative-platformer-");
    try {
      const result = await createProject(
        { install: false, target: "fox-run", template: "platformer" },
        root,
      );
      expect(result.template).toBe("platformer");
      const packageJson = await readFile(path.join(result.target, "package.json"), "utf8");
      expect(packageJson).not.toContain("catalog:");
      await expect(
        readFile(path.join(result.target, "src/entities/Fox.ts"), "utf8"),
      ).resolves.toContain("FOX_FEEL");
      await expect(
        readFile(path.join(result.target, "src/scenes/Play.ts"), "utf8"),
      ).resolves.toContain('ctx.entities.add("player"');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("should launch all three MCP servers through the core shims", async () => {
    const root = await makeTempDir("threenative-mcp-");
    try {
      const result = await createProject(
        { install: false, target: "my-game", template: "starter" },
        root,
      );
      const raw = await readFile(path.join(result.target, ".mcp.json"), "utf8");
      expect(raw).not.toContain("npx");
      const config = JSON.parse(raw) as {
        mcpServers: Record<string, { args: string[]; command: string }>;
      };
      const assetServer = config.mcpServers["threenative-assets"];
      expect(assetServer?.command).toBe("node");
      expect(assetServer?.args[0]).toBe(`${CORE_SHIM}/assets.mjs`);
      const sculptServer = config.mcpServers["threenative-sculpt"];
      expect(sculptServer?.command).toBe("node");
      expect(sculptServer?.args[0]).toBe(`${CORE_SHIM}/sculpt.mjs`);
      const engineServer = config.mcpServers["threenative-engine"];
      expect(engineServer?.command).toBe("node");
      expect(engineServer?.args[0]).toBe(`${CORE_SHIM}/engine.mjs`);
      const codex = await readFile(path.join(result.target, ".codex", "config.toml"), "utf8");
      expect(codex).toContain("[mcp_servers.threenative-engine]");
      expect(codex).toContain(`args = ["${CORE_SHIM}/engine.mjs"]`);
      const manifest = JSON.parse(
        await readFile(path.join(result.target, "package.json"), "utf8"),
      ) as { devDependencies?: Record<string, string> };
      expect(manifest.devDependencies?.[ASSET_MCP]).toBeUndefined();
      expect(manifest.devDependencies?.[SCULPT_MCP]).toBeUndefined();
      expect(manifest.devDependencies?.[ENGINE_MCP]).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("should pin no MCP server package in any template", async () => {
    const pins = await Promise.all(
      ALL_TEMPLATES.map(async (template) => {
        const manifest = JSON.parse(
          await readFile(path.join(TEMPLATE_ROOT, template, "package.json"), "utf8"),
        ) as { devDependencies?: Record<string, string> };
        return {
          asset: manifest.devDependencies?.[ASSET_MCP],
          engine: manifest.devDependencies?.[ENGINE_MCP],
          sculpt: manifest.devDependencies?.[SCULPT_MCP],
        };
      }),
    );
    expect(pins.every(({ asset, engine, sculpt }) => !asset && !engine && !sculpt)).toBe(true);
  });

  it("should ship no glTF CLI in any template", async () => {
    // The CLI brought 139 packages and 6.2 MB into every game, and no kit script calls it (PRD-942).
    // `pnpm dlx @gltf-transform/cli` covers the one-off conversion `finding-assets.md` names.
    const carrying = await Promise.all(
      ALL_TEMPLATES.map(async (template) => {
        const manifest = JSON.parse(
          await readFile(path.join(TEMPLATE_ROOT, template, "package.json"), "utf8"),
        ) as Partial<
          Record<
            "dependencies" | "devDependencies" | "optionalDependencies",
            Record<string, string>
          >
        >;
        const listed = (["dependencies", "devDependencies", "optionalDependencies"] as const).some(
          (field) => manifest[field]?.["@gltf-transform/cli"] !== undefined,
        );
        return listed ? template : undefined;
      }),
    );
    expect(carrying.filter((template) => template !== undefined)).toEqual([]);
  });

  it("collapses the duplicate lightningcss and rapier copies with a template override", async () => {
    // `@tailwindcss/node` pins lightningcss 1.32 beside Vite's 1.33, and `@types/three` declares a
    // runtime `@dimforge/rapier3d-compat` 0.12 beside physics' 0.19 — two copies of each, for types
    // and CSS only (PRD-942). npm reads the nested form, pnpm the `parent>child` selector.
    for (const template of ALL_TEMPLATES) {
      const manifest = JSON.parse(
        await readFile(path.join(TEMPLATE_ROOT, template, "package.json"), "utf8"),
      ) as {
        overrides?: Record<string, string | Record<string, string>>;
        pnpm?: { overrides?: Record<string, string> };
      };
      expect(manifest.overrides?.lightningcss, `${template} npm lightningcss`).toBe("1.33.0");
      expect(manifest.overrides?.["@types/three"], `${template} npm rapier`).toEqual({
        "@dimforge/rapier3d-compat": "0.19.3",
      });
      expect(manifest.pnpm?.overrides?.lightningcss, `${template} pnpm lightningcss`).toBe(
        "1.33.0",
      );
      expect(
        manifest.pnpm?.overrides?.["@types/three>@dimforge/rapier3d-compat"],
        `${template} pnpm rapier`,
      ).toBe("0.19.3");
    }
  });

  it("forces the broken sharp 0.34 line off every template's dependency tree", async () => {
    // `sharp <0.35.4` is covered by GHSA-rgj7-g3m4-5g8c, and its prebuilt does not load on modern
    // glibc, so an install then dies trying to build it from source. The kits no longer ship
    // `@gltf-transform/cli`, the main source of a `sharp ~0.34.5` tree, but a game that adds a
    // converter back must not reintroduce it. PRD-445's root override does not reach a consumer's
    // own project, so every template carries the pin for npm and pnpm.
    for (const template of ALL_TEMPLATES) {
      const manifest = JSON.parse(
        await readFile(path.join(TEMPLATE_ROOT, template, "package.json"), "utf8"),
      ) as { overrides?: Record<string, string>; pnpm?: { overrides?: Record<string, string> } };
      expect(manifest.overrides?.sharp, `${template} npm override`).toBe(">=0.35.4");
      expect(manifest.pnpm?.overrides?.sharp, `${template} pnpm override`).toBe(">=0.35.4");
    }
  });

  it("keeps Vite's optional devtools peer off the npm 10 crash (PRD-637)", async () => {
    // `vite@8.2.0+` lists `@vitejs/devtools@^0.4.0` as an optional peer, and 0.4.2+ peers back on
    // the devtools packages. npm 10 (the npm in Node 20 LTS) dies on that peer set with
    // `Cannot read properties of null (reading 'edgesOut')`, so a fresh scaffold could not install.
    // The pin names the last devtools release whose only peer is vite.
    for (const template of ALL_TEMPLATES) {
      const manifest = JSON.parse(
        await readFile(path.join(TEMPLATE_ROOT, template, "package.json"), "utf8"),
      ) as { devDependencies?: Record<string, string>; overrides?: Record<string, string> };
      if (manifest.devDependencies?.vite === undefined) continue;
      expect(manifest.overrides?.["@vitejs/devtools"], `${template} npm override`).toBe("0.4.1");
    }
  });

  it("should document only tools the pinned asset MCP actually serves", async () => {
    const surface = JSON.parse(
      await readFile(path.resolve("packages/create-threenative/asset-mcp-tools.json"), "utf8"),
    ) as { recommended: string[]; tools: string[]; version: string };
    const served = new Set(surface.tools);
    const coreManifest = JSON.parse(
      await readFile(path.resolve("packages/core/package.json"), "utf8"),
    ) as { dependencies?: Record<string, string> };
    expect(coreManifest.dependencies?.[ASSET_MCP]).toBe(surface.version);
    const namespaces = new Set(surface.tools.map((tool) => tool.split("_")[0]));
    for (const template of ALL_TEMPLATES) {
      const agents = await readFile(path.join(TEMPLATE_ROOT, template, "AGENTS.md"), "utf8");
      const assetSkill = await readFile(
        path.join(
          TEMPLATE_ROOT,
          "..",
          "agent-files",
          ".agents",
          "skills",
          "threenative-assets",
          "SKILL.md",
        ),
        "utf8",
      );
      const authoringText = `${agents}\n${assetSkill}`;
      const mentioned = [...authoringText.matchAll(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/gu)]
        .map((match) => match[1] as string)
        .filter((name) => namespaces.has(name.split("_")[0] as string));
      expect(
        mentioned.filter((name) => !served.has(name)),
        template,
      ).toEqual([]);
      for (const name of surface.recommended)
        expect(authoringText, `${template}/${name}`).toContain(name);
    }
  });

  it("should write every host MCP config because no template ships one", async () => {
    const root = await makeTempDir("threenative-mcp-generated-");
    try {
      const result = await createProject(
        { install: false, target: "my-game", template: "starter" },
        root,
      );
      for (const file of [
        ".mcp.json",
        ".codex/config.toml",
        ".cursor/mcp.json",
        ".vscode/mcp.json",
        ".gemini/settings.json",
        ".zed/settings.json",
        "opencode.json",
      ]) {
        await expect(stat(path.join(result.target, file)), file).resolves.toBeDefined();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("should complete a template .mcp.json that lists only some servers", async () => {
    const root = await makeTempDir("threenative-mcp-partial-");
    try {
      const partial = JSON.stringify({
        mcpServers: {
          "threenative-assets": { command: "node", args: [`${CORE_SHIM}/assets.mjs`] },
        },
      });
      await withBrokenTemplateFile("starter/.mcp.json", partial, async (templates) => {
        const result = await createProject(
          { install: false, target: "my-game", template: "starter" },
          root,
          templates,
        );
        const config = JSON.parse(
          await readFile(path.join(result.target, ".mcp.json"), "utf8"),
        ) as {
          mcpServers: Record<string, unknown>;
        };
        expect(Object.keys(config.mcpServers)).toEqual(
          expect.arrayContaining([
            "threenative-assets",
            "threenative-sculpt",
            "threenative-engine",
          ]),
        );
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("should throw when .mcp.json names a package the project does not depend on", async () => {
    const root = await makeTempDir("threenative-mcp-undeclared-");
    try {
      const broken = JSON.stringify({
        mcpServers: {
          "threenative-assets": {
            command: "node",
            args: [`${CORE_SHIM}/assets.mjs`],
          },
          "threenative-sculpt": {
            command: "node",
            args: ["./node_modules/not-a-dependency/dist/index.js"],
          },
          "threenative-engine": {
            command: "node",
            args: [`${CORE_SHIM}/engine.mjs`],
          },
          "threenative-animation": {
            command: "node",
            args: [`${CORE_SHIM}/animation.mjs`],
          },
          "threenative-terrain": {
            command: "node",
            args: [`${CORE_SHIM}/terrain.mjs`],
          },
          "threenative-devtools": {
            command: "node",
            args: [`${CORE_SHIM}/devtools.mjs`],
          },
        },
      });
      await withBrokenTemplateFile("starter/.mcp.json", broken, async (templates) => {
        await expect(
          createProject(
            { install: false, target: "my-game", template: "starter" },
            root,
            templates,
          ),
        ).rejects.toThrow(/not-a-dependency.*does not depend on/u);
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
    // Copies every template tree into a temp dir, which is thousands of files; the 5 s default
    // trips on a loaded machine and reports a timeout where there is no defect.
  }, 30_000);

  it("should throw when .mcp.json launches an unpinned remote package", async () => {
    const root = await makeTempDir("threenative-mcp-npx-");
    try {
      const broken = JSON.stringify({
        mcpServers: {
          "threenative-assets": {
            command: "node",
            args: [`${CORE_SHIM}/assets.mjs`],
          },
          "threenative-sculpt": { command: "npx", args: ["-y", SCULPT_MCP] },
          "threenative-engine": {
            command: "node",
            args: [`${CORE_SHIM}/engine.mjs`],
          },
          "threenative-animation": {
            command: "node",
            args: [`${CORE_SHIM}/animation.mjs`],
          },
          "threenative-terrain": {
            command: "node",
            args: [`${CORE_SHIM}/terrain.mjs`],
          },
          "threenative-devtools": {
            command: "node",
            args: [`${CORE_SHIM}/devtools.mjs`],
          },
        },
      });
      await withBrokenTemplateFile("starter/.mcp.json", broken, async (templates) => {
        await expect(
          createProject(
            { install: false, target: "my-game", template: "starter" },
            root,
            templates,
          ),
        ).rejects.toThrow(/must launch from '\.\/node_modules\/'/u);
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
    // Copies every template tree into a temp dir, which is thousands of files; the 5 s default
    // trips on a loaded machine and reports a timeout where there is no defect.
  }, 30_000);

  it("should accept a local playtest package for scaffold smoke tests", () => {
    expect(
      parseArgs(["my-game", "--no-install", "--playtest-package", "/tmp/playtest.tgz"]),
    ).toEqual({
      install: false,
      packageSources: { "@threenative/playtest": "/tmp/playtest.tgz" },
      target: "my-game",
    });
  });

  it("should accept a local package added to the workspace without a CLI map edit", () => {
    expect(
      parseArgs(["my-game", "--no-install", "--new-package-package", "/tmp/new-package.tgz"]),
    ).toEqual({
      install: false,
      packageSources: { "@threenative/new-package": "/tmp/new-package.tgz" },
      target: "my-game",
    });
  });

  it("should accept a local engine MCP package for offline scaffold tests", () => {
    expect(
      parseArgs(["my-game", "--no-install", "--engine-mcp-package", "/tmp/engine-mcp.tgz"]),
    ).toEqual({
      install: false,
      packageSources: { "threenative-engine-mcp": "/tmp/engine-mcp.tgz" },
      target: "my-game",
    });
  });

  it("should accept the short local runtime package override", () => {
    expect(parseArgs(["my-game", "--no-install", "--runtime-package", "/tmp/runtime.tgz"])).toEqual(
      {
        install: false,
        packageSources: { "@threenative/runtime-native": "/tmp/runtime.tgz" },
        target: "my-game",
      },
    );
  });
  it("maps scoped workspace packages with colliding names to distinct source flags", () => {
    expect(
      parseArgs([
        "my-game",
        "--no-install",
        "--threenative-cli-package",
        "/tmp/scoped-cli.tgz",
        "--threenative-engine-mcp-package",
        "/tmp/scoped-engine-mcp.tgz",
      ]),
    ).toEqual({
      install: false,
      packageSources: {
        "@threenative/cli": "/tmp/scoped-cli.tgz",
        "@threenative/engine-mcp": "/tmp/scoped-engine-mcp.tgz",
      },
      target: "my-game",
    });
  });

  it("should keep a local native runtime optional", async () => {
    const root = await makeTempDir("threenative-local-runtime-");
    try {
      const result = await createProject(
        {
          install: false,
          packageSources: { "@threenative/runtime-native": "/tmp/runtime.tgz" },
          target: "my-game",
        },
        root,
      );
      const manifest = JSON.parse(await readFile(path.join(result.target, "package.json"), "utf8"));
      expect(manifest.optionalDependencies["@threenative/runtime-native"]).toBe(
        "file:/tmp/runtime.tgz",
      );
      expect(manifest.dependencies["@threenative/runtime-native"]).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("authored temporal detail distribution", () => {
  it("retains global shared assets for a custom template root", () => {
    expect(canonicalRenderSourcePath("src/render/loading.ts", "/tmp/tn-absent-templates")).toBe(
      path.resolve("packages/create-threenative/template-assets/loading.ts"),
    );
  });
  it.each(["collectathon", "adventure", "kart"])(
    "copies the canonical detail stage with a closed local import graph into %s",
    async (template) => {
      const parent = await makeTempDir("tn-temporal-detail-");
      const target = path.join(parent, "game");
      try {
        await createProject({ target, template, install: false }, parent, TEMPLATE_ROOT);
        const relative = "src/render/temporalDetailStage.ts";
        const generated = await readFile(path.join(target, relative), "utf8");
        expect(generated).toBe(
          await readFile(path.join(TEMPLATE_ROOT, "starter", relative), "utf8"),
        );
        const post = await readFile(path.join(target, "src/render/postprocessing.ts"), "utf8");
        expect(post).toContain('from "./temporalDetailStage.js"');
        // The generated helper depends only on public Three/TSL plus an erased core type.
        for (const match of generated.matchAll(/from ["'](\.[^"']+)["']/g)) {
          const specifier = match[1];
          if (specifier === undefined) throw new Error("Missing local import specifier capture");
          expect(
            existsSync(path.resolve(target, "src/render", specifier.replace(/\.js$/, ".ts"))),
          ).toBe(true);
        }
      } finally {
        await rm(parent, { recursive: true, force: true });
      }
    },
  );
});
