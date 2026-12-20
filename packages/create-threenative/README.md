# create-threenative

Scaffold a ThreeNative game:

```sh
pnpm create threenative my-game
```

The default template is `starter`. 37 templates ship, and `pnpm create threenative --help`
lists every one with its title, blurb and `--genre` aliases. Name one with `--template`, or name a
genre with `--genre`:

```sh
pnpm create threenative my-game --template minimal
pnpm create threenative my-game --template tower-defense
pnpm create threenative my-game --genre mario     # platformer
pnpm create threenative my-game --genre zelda     # adventure
```

`--genre` matches a kit's `genre` or one of the words in its `kit.json` `aliases`. A word no kit
claims starts from `minimal`, because a genre word is authoring input and not an invitation to
guess the nearest preset. Two kits claiming one word fails with `TN_KIT_GENRE_AMBIGUOUS`.

Prerequisites are Node.js 20.19.0 or newer and pnpm 10 or newer. npm is also supported for the
same clean-room workflow:

```sh
npm create threenative@latest my-game -- --template starter
cd my-game
npm install
```

## Branding your game

The identity a player sees is yours, and it lives only in generated game files — never in a
package. Three surfaces carry it:

- `threenative.config.ts` — `app.name`, `app.icon` (and `app.icons` per platform), the desktop
  `window.title`, and `bootSplash` for the launch background. `app.id` is the reverse-DNS identity
  the installer and file manager show.
- `public/` — the images those fields point at. Replacing the scaffold's `public/icon.png` is what
  stops a packaged app shipping the engine's default icon.
- `src/render/` — `loading.ts` owns the in-game loading appearance; every file there is generated
  game source you can rewrite.

`threenative doctor --target desktop` reports which of those a desktop build actually resolves.

Once a desktop release container exists, inspect the brand it actually carries rather than the
config you meant to ship:
`node node_modules/@threenative/runtime-native/scripts/verify-starter-desktop.mjs --container <unpacked-directory> --config .threenative/build/config.json`.
It compares the launcher/file-manager name, the embedded icon bytes and the declared loading
sequence against that config, and refuses a container that still carries the engine's default icon
— which the scaffold's own `public/icon.png` is until you replace it.

The published package declares those Node and pnpm minimums. Its asset pipeline reaches `sharp`
through `@gltf-transform/functions` → `ndarray-pixels` → `sharp`; `@threenative/core` also brings
the asset MCP's `sharp` copy. On a machine whose system has an incompatible global libvips, let
sharp use its supported prebuilt binary instead of changing the project or bypassing install
scripts:

```sh
SHARP_IGNORE_GLOBAL_LIBVIPS=1 npm install
SHARP_IGNORE_GLOBAL_LIBVIPS=1 pnpm install
```

This is an environment repair, not a default flag. Do not use `--ignore-scripts`: core's
postinstall wires the project-scoped MCP configuration. The registry verification records the
Node-version warning from transitive packages and runs the dependency audit separately; neither is
hidden by the install recipe.

Inside a generated project, `npx threenative doctor --text` reports what would break a build:
missing or version-mismatched `@threenative` packages, a portable entry with no default game
export, no web entry, no scenario, no capability search for your agent. Naming the build you
intend — `--target web|desktop|android|ios`, optionally with `--mode debug|release` — makes that
build's prerequisites decide the verdict instead of warning beside "available". iOS builds and runs
in the simulator only, unsigned: no iOS hardware is qualified.

Tool discovery reports four separate facts, because three of them are routinely mistaken for the
fourth:

| Check | The fact it reports | What it does **not** claim |
| --- | --- | --- |
| `capability search` | each configured MCP server starts and advertises tools | that any application its tools drive is installed |
| `editor activation` | which project-scoped host configs carry the servers | that an editor loaded one — that is not observable from a CLI |
| `model conversion` | Blender is on this machine and the server is up | that a conversion has ever run |
| `model conversion` detail | what the bake manifest records as converted | anything, when no manifest exists |

Every repair below is one you can run in your own game. `doctor --fix` is the exception: it
rewrites this game's authoring layer — `AGENTS.md`, `CLAUDE.md`, the skills, the hooks and the MCP
configs — from the installed `create-threenative`, then checks again. A file this game edited is
kept and listed, and the run exits 1 with `TN_AUTHORING_LAYER_EDITED`; `--force` overwrites it. Git
is the undo, and `.threenative/agent-files.json` records what was written. An MCP config it cannot
parse is left untouched and named, so a config holding servers of your own survives.

Updating an existing game:

```sh
pnpm up --latest create-threenative @threenative/*
pnpm exec threenative doctor --fix
```

- **Your host is not listed.** Windsurf, Cline, Amp and the JetBrains assistants read a
  machine-wide config only. Installing a library into one game must never edit a file that governs
  every other project on your machine, so those are wired by hand, once, in that host's own
  settings.
- **Conversion is unavailable.** Install Blender with the command doctor prints. A project with no
  `.fbx`, `.blend`, `.obj` or `.dae` in it needs none, and stays green without it — the hard
  failure lives in the build, where the source is actually read.

## Community

Ask questions and share feedback on [Discord](https://discord.gg/mWxTQByxFR).
