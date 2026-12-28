import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { cookNativeEngineAssets } from "../scripts/bundle-native-engine.mjs";
import { packageEngineDesktop } from "../scripts/package-engine-desktop.mjs";

const SWIM = join(import.meta.dirname, "../../terrain/starter-assets/mannequin-swim.glb");

/**
 * PRD-1048: the engine player decodes ACL itself, so its cook asks for packed clips. The cook opens each one with
 * the engine's own `PackedClip::create`, and `native_engine_animation_packed_gltf` loads the same extension.
 */
test("the engine player's cook packs a rigged model's clips", async () => {
  const project = await makeTempDir("threenative-native-pack-acl-");
  await mkdir(join(project, "assets"));
  await copyFile(SWIM, join(project, "assets", "swim.glb"));
  const pack = await cookNativeEngineAssets({ project, outfile: join(project, "out", "game.js") });
  assert.ok(pack, "the cook wrote no pack");
  const manifest = JSON.parse(await readFile(join(project, "public", "assets.manifest.json"), "utf8"));
  const [entry] = Object.values(manifest.entries ?? manifest.assets ?? manifest);
  assert.ok(entry.extensions.includes("TN_animation_acl"), JSON.stringify(entry));
  const cooked = await readFile(join(project, "public", entry.output));
  assert.ok(cooked.includes("TN_animation_acl"));
});

test("a desktop package packs clips only for a player that can read them", async () => {
  const root = await makeTempDir("threenative-native-acl-player-");
  const project = join(root, "project");
  await mkdir(join(project, "assets"), { recursive: true });
  await copyFile(SWIM, join(project, "assets", "swim.glb"));
  const packed = async (name, bytes) => {
    const player = join(root, name);
    await writeFile(player, bytes);
    const output = join(root, `${name}-out`);
    await packageEngineDesktop(
      { project, entry: join(project, "game.ts"), player, output },
      { bundle: async () => ({ engineCommit: "a".repeat(40) }) },
    );
    return (await readFile(join(output, "native", "assets.tnpk"))).includes("TN_animation_acl");
  };
  assert.equal(await packed("old", "EXT_meshopt_compression"), false);
  assert.equal(await packed("new", "EXT_meshopt_compression\0TN_animation_acl"), true);
  // Back to the old one: the cook cache of the new player must not reach it.
  assert.equal(await packed("old-again", "EXT_meshopt_compression"), false);
});
