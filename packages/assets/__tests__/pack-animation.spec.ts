import { readFile } from "node:fs/promises";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { MeshoptEncoder } from "meshoptimizer";
import { describe, expect, it } from "vitest";
import { packedAnimationOf } from "../src/animation/extension.js";
import { packAnimations, packModelAnimations } from "../src/animation/pack.js";
import { createGltfReader, readGltfDocument } from "../src/gltf-io.js";
import { modelPass } from "../src/passes/model.js";

const MANNEQUIN = path.resolve(
  import.meta.dirname,
  "../../create-threenative/template-assets/assets/mannequin.glb",
);

interface ICooked {
  readonly buffer: Buffer;
  readonly entry: { readonly animationAcl?: { clips: number; packed: number; maxError: number } };
}

async function cook(source: Buffer, acl: boolean): Promise<ICooked> {
  return (await modelPass({ acl }).apply(source, "hero.glb")) as ICooked;
}

interface IView {
  readonly byteLength: number;
  readonly byteOffset?: number;
  readonly extensions?: { readonly EXT_meshopt_compression?: IView };
}

const keysOf = (animation: { samplers?: { input: number; output: number }[] }): number[] =>
  (animation.samplers ?? []).flatMap(({ input, output }) => [input, output]);

/** A GLB's JSON, and the stored bytes of one of its buffer views. */
function blocks(glb: Buffer) {
  const end = 20 + glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, end).toString("utf8"));
  const bytes = (index: number): string => {
    const view: IView = json.bufferViews[index];
    const { byteOffset = 0, byteLength } = view.extensions?.EXT_meshopt_compression ?? view;
    return glb.subarray(end + 8 + byteOffset, end + 8 + byteOffset + byteLength).toString("base64");
  };
  return { bytes, json };
}

const read = async (bytes: Buffer): Promise<Document> =>
  readGltfDocument(await createGltfReader(bytes), bytes);

interface IChannelSpec {
  readonly path: "rotation" | "scale" | "translation";
  readonly times: readonly number[];
  readonly value: (time: number) => readonly number[];
  readonly interpolation?: "LINEAR" | "STEP";
}

/** A named node with one clip that drives it. */
function clip(...channels: readonly IChannelSpec[]): Document {
  const document = new Document();
  const buffer = document.createBuffer();
  const node = document.createNode("bone");
  document.getRoot().setDefaultScene(document.createScene().addChild(node));
  const animation = document.createAnimation("move");
  for (const { path: target, times, value, interpolation = "LINEAR" } of channels) {
    const input = document.createAccessor().setArray(Float32Array.from(times)).setBuffer(buffer);
    const output = document
      .createAccessor()
      .setType(target === "rotation" ? "VEC4" : "VEC3")
      .setArray(Float32Array.from(times.flatMap(value)))
      .setBuffer(buffer);
    const sampler = document
      .createAnimationSampler()
      .setInput(input)
      .setOutput(output)
      .setInterpolation(interpolation);
    animation
      .addSampler(sampler)
      .addChannel(
        document
          .createAnimationChannel()
          .setTargetNode(node)
          .setTargetPath(target)
          .setSampler(sampler),
      );
  }
  return document;
}

const frames = (count: number, rate = 30): number[] =>
  Array.from({ length: count }, (_, key) => key / rate);
const sway = (time: number): number[] => [Math.sin(time * 3), Math.cos(time * 2), time];
const turn = (time: number): number[] => [0, Math.sin(time), 0, Math.cos(time)];

const only = (document: Document) => {
  const [animation] = document.getRoot().listAnimations();
  if (animation === undefined) throw new Error("no animation");
  return animation;
};

describe("ACL animation packing", () => {
  it("packs the shipped mannequin inside half a millimetre, in a file that sends smaller", async () => {
    const source = await readFile(MANNEQUIN);
    const [plain, packed] = [await cook(source, false), await cook(source, true)];
    const { animationAcl } = packed.entry;
    expect(animationAcl?.packed).toBe(animationAcl?.clips);
    expect(animationAcl?.maxError).toBeLessThan(5e-4);
    expect(packed.buffer.length).toBeLessThan(plain.buffer.length * 0.75);
    const verified = await read(packed.buffer);
    const [before, after] = [await read(plain.buffer), verified].map((document) =>
      document.getRoot().listAnimations(),
    );
    expect(after?.map((animation) => animation.getName())).toEqual(
      before?.map((animation) => animation.getName()),
    );
    // No key is kept twice: a packed clip left no channel, sampler or key accessor behind.
    expect(after?.flatMap((animation) => animation.listSamplers())).toEqual([]);
    expect(after?.every((animation) => packedAnimationOf(animation) !== null)).toBe(true);
    const used = verified.getRoot().listExtensionsRequired();
    expect(used.map(({ extensionName }) => extensionName)).toContain("TN_animation_acl");
  }, 60_000);

  it("leaves a target without the decoder exactly as it was", async () => {
    const source = await readFile(MANNEQUIN);
    const absent = (await modelPass({}).apply(source, "hero.glb")) as ICooked;
    expect(absent.buffer.equals((await cook(source, false)).buffer)).toBe(true);
    expect(absent.buffer.includes("TN_animation_acl")).toBe(false);
    expect(modelPass({}).configuration).toEqual(modelPass({ acl: false }).configuration);
    expect(modelPass({}).configuration).not.toEqual(modelPass({ acl: true }).configuration);
  }, 60_000);

  it("keeps STEP keys and keys off the frame grid as channels beside the packed ones", async () => {
    const document = clip(
      { path: "translation", times: frames(60), value: sway },
      { interpolation: "STEP", path: "scale", times: frames(4, 2), value: () => [1, 2, 1] },
      { path: "rotation", times: [0, 0.0141, 0.5113, 1.0007], value: turn },
    );
    expect(await packAnimations(document)).toMatchObject({ clips: 1, packed: 1 });
    const animation = only(document);
    expect(animation.listChannels().map((channel) => channel.getTargetPath())).toEqual([
      "scale",
      "rotation",
    ]);
    const data = packedAnimationOf(animation)?.getData();
    expect(data?.[data.length - 1]).toBe(2);
  });

  it.each([
    ["one key", clip({ path: "translation", times: [0], value: sway })],
    ["sparse keys", clip({ path: "translation", times: [0, 20], value: sway })],
    [
      "a value that is not a number",
      clip({ path: "scale", times: frames(9), value: () => [1, Number.NaN, 1] }),
    ],
    [
      "a quaternion that is not a rotation",
      clip({ path: "rotation", times: frames(9), value: () => [0, 0, 0, 2] }),
    ],
    [
      "two channels on one property",
      clip(
        { path: "translation", times: frames(9), value: sway },
        { path: "translation", times: frames(9), value: sway },
      ),
    ],
  ])("does not touch a clip with %s", async (_, document) => {
    const before = await new NodeIO().writeBinary(document);
    expect(await packAnimations(document)).toBeUndefined();
    expect(Buffer.from(await new NodeIO().writeBinary(document)).equals(before)).toBe(true);
  });

  it("measures error in metres under a scaled armature", async () => {
    const document = clip({
      path: "translation",
      times: frames(60),
      value: (time) => sway(time).map((v) => v * 100),
    });
    const [scene] = document.getRoot().listScenes();
    const [bone] = document.getRoot().listNodes();
    if (scene === undefined || bone === undefined) throw new Error("no rig");
    scene.addChild(document.createNode("armature").setScale([0.01, 0.01, 0.01]).addChild(bone));
    const summary = await packAnimations(document);
    expect(summary?.packed).toBe(1);
    // Centimetre keys: were the aim in local units, the error would be a hundred times smaller.
    expect(summary?.maxError).toBeGreaterThan(1e-6);
    expect(summary?.maxError).toBeLessThan(5e-4);
  });
});

describe("packModelAnimations", () => {
  it("packs a finished file's clips and changes nothing else in it", async () => {
    const source = await readFile(MANNEQUIN);
    const packed = await packModelAnimations(source);
    expect(packed.length).toBeLessThan(source.length);
    const [before, after] = [await read(source), await read(packed)].map((document) => {
      const root = document.getRoot();
      return {
        images: root
          .listTextures()
          .map((texture) => Buffer.from(texture.getImage() ?? []).toString("base64")),
        nodes: root.listNodes().map((node) => [node.getName(), node.getMatrix()]),
        meshes: root
          .listMeshes()
          .map((mesh) =>
            mesh
              .listPrimitives()
              .map((primitive) => [
                Array.from(primitive.getIndices()?.getArray() ?? []),
                ...primitive
                  .listAttributes()
                  .map((attribute) => Array.from(attribute.getArray() ?? [])),
              ]),
          ),
      };
    });
    expect(after).toEqual(before);
    const clips = (await read(packed)).getRoot().listAnimations();
    expect(clips.every((animation) => packedAnimationOf(animation) !== null)).toBe(true);
  });

  it("keeps the bytes and the place of every block that is not a key", async () => {
    // What a game's own tools leave: meshopt blocks in an order and at a level this package does not write.
    await MeshoptEncoder.ready;
    const document = await read(await readFile(MANNEQUIN));
    // Not the first one, so its sampler moves to another place in the list.
    const step = document
      .getRoot()
      .listAnimations()[0]
      ?.listChannels()
      .find((channel, at) => at > 0 && channel.getTargetPath() === "translation");
    step?.getSampler()?.setInterpolation("STEP");
    document
      .createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
    const source = Buffer.from(
      await new NodeIO()
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({ "meshopt.encoder": MeshoptEncoder })
        .writeBinary(document),
    );
    const packed = await packModelAnimations(source);
    expect(packed.length).toBeLessThan(source.length);
    const [before, after] = [source, packed].map(blocks);
    const keys = new Set(before?.json.animations.flatMap(keysOf));
    const left = new Set(after?.json.animations.flatMap(keysOf));
    expect(left.size).toBe(2);
    let compared = 0;
    for (const [at, accessor] of (before?.json.accessors ?? []).entries()) {
      if (keys.has(at) && !left.has(at)) continue;
      expect(after?.json.accessors[at]).toEqual(accessor);
      expect(after?.bytes(accessor.bufferView)).toEqual(before?.bytes(accessor.bufferView));
      compared += 1;
    }
    expect(compared).toBeGreaterThan(5);
    for (const field of ["nodes", "meshes", "skins", "materials", "scenes"] as const)
      expect(after?.json[field]).toEqual(before?.json[field]);
    const clips = (await read(packed)).getRoot().listAnimations();
    expect(clips.every((animation) => packedAnimationOf(animation) !== null)).toBe(true);
    expect(clips[0]?.listChannels()).toHaveLength(1);
    expect(await packModelAnimations(packed)).toBe(packed);
  });

  it("keeps a chunk it does not know", async () => {
    const source = await readFile(MANNEQUIN);
    const extra = Buffer.from("\x04\0\0\0NOTEkeep", "latin1");
    const noted = Buffer.concat([source, extra]);
    noted.writeUInt32LE(noted.length, 8);
    const packed = await packModelAnimations(noted);
    expect(packed.length).toBeLessThan(noted.length);
    expect(packed.readUInt32LE(8)).toBe(packed.length);
    expect(packed.subarray(-extra.length)).toEqual(extra);
  });

  it("refuses by name a file whose bytes are not in its binary chunk", async () => {
    const source = await readFile(MANNEQUIN);
    const { json } = blocks(source);
    const end = 20 + source.readUInt32LE(12);
    json.buffers[0].uri = `data:application/octet-stream;base64,${source.subarray(end + 8).toString("base64")}`;
    const text = Buffer.from(JSON.stringify(json));
    const head = Buffer.concat([text, Buffer.alloc(-text.length & 3, " ")]);
    const embedded = Buffer.concat([source.subarray(0, 20), head]);
    embedded.writeUInt32LE(embedded.length, 8);
    embedded.writeUInt32LE(head.length, 12);
    await expect(packModelAnimations(embedded)).rejects.toThrow("TN_ASSETS_ANIMATION_GLB");
    await expect(packModelAnimations(text)).rejects.toThrow("TN_ASSETS_ANIMATION_GLB");
    await expect(packModelAnimations(source.subarray(0, -12))).rejects.toThrow(
      "TN_ASSETS_ANIMATION_GLB",
    );
  });

  it("returns the file it was given when there is nothing to gain", async () => {
    const still = new Document();
    still.createBuffer();
    still.getRoot().setDefaultScene(still.createScene().addChild(still.createNode("rock")));
    const source = Buffer.from(await new NodeIO().writeBinary(still));
    expect(await packModelAnimations(source)).toBe(source);
  });
});
