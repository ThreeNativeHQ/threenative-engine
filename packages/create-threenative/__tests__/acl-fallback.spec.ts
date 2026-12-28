import { readFile } from "node:fs/promises";
import path from "node:path";
import { modelPass } from "@threenative/assets";
import { AnimationMixer, type Object3D, Vector3 } from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { registerAclAnimation } from "../../three-native/src/addons/acl-animation.js";

const MANNEQUIN = path.resolve(import.meta.dirname, "../template-assets/assets/mannequin.glb");

async function cook(acl: boolean): Promise<Buffer> {
  const options = { acl, textures: "none", virtual: "none" } as const;
  const cooked = await modelPass(options).apply(await readFile(MANNEQUIN), "mannequin.glb");
  return Buffer.isBuffer(cooked) ? cooked : cooked.buffer;
}

function parse(bytes: Buffer): Promise<GLTF> {
  const loader = registerAclAnimation(new GLTFLoader()).setMeshoptDecoder(MeshoptDecoder);
  return loader.parseAsync(Uint8Array.from(bytes).buffer, "");
}

function positions(root: Object3D): Vector3[] {
  root.updateMatrixWorld(true);
  const out: Vector3[] = [];
  root.traverse((node) => out.push(node.getWorldPosition(new Vector3())));
  return out;
}

describe("packed clips on upstream three", () => {
  it("play as the ordinary cook does, in three's own mixer", async () => {
    const [plain, packed] = await Promise.all([cook(false).then(parse), cook(true).then(parse)]);
    expect(packed.animations.map(({ name, duration }) => [name, duration])).toEqual(
      plain.animations.map(({ name, duration }) => [name, duration]),
    );
    let worst = 0;
    for (const [index, clip] of plain.animations.entries()) {
      expect(new Set(packed.animations[index]?.tracks.map(({ name }) => name))).toEqual(
        new Set(clip.tracks.map(({ name }) => name)),
      );
      const mixers = [plain, packed].map(({ scene, animations }) => {
        const mixer = new AnimationMixer(scene);
        const played = animations[index];
        if (played === undefined) throw new Error("clip lost");
        mixer.clipAction(played).play();
        return mixer;
      });
      for (let step = 0; step < 12; step += 1) {
        for (const mixer of mixers) mixer.setTime((clip.duration * step) / 11.3);
        const [a, b] = [positions(plain.scene), positions(packed.scene)];
        for (const [at, point] of a.entries())
          worst = Math.max(worst, point.distanceTo(b[at] ?? new Vector3(1e9)));
      }
      for (const mixer of mixers) mixer.stopAllAction();
    }
    expect(worst).toBeGreaterThan(0);
    expect(worst).toBeLessThan(5e-4);
  }, 60_000);

  it("refuse a damaged clip by name", async () => {
    const bytes = await cook(true);
    const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8"));
    const view = json.bufferViews[json.animations[0].extensions.TN_animation_acl.bufferView];
    const at = 20 + bytes.readUInt32LE(12) + 8 + (view.byteOffset ?? 0) + 200;
    bytes[at] = (bytes[at] ?? 0) ^ 0x10;
    await expect(parse(bytes)).rejects.toThrow("TN_animation_acl: the packed clip is damaged.");
  }, 60_000);
});
