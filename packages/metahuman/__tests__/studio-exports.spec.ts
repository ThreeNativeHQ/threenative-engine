import { strFromU8, strToU8, unzipSync, unzlibSync, zipSync } from "fflate";
import {
  AnimationClip,
  Bone,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  VectorKeyframeTrack,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { describe, expect, it } from "vitest";
import { createAssetLoader, fetchAsset } from "../../core/src/assets.js";
import { mixamoNames } from "../src/rig/posing/retarget-data.js";
import { chunks } from "../src/rig/sparse.js";
import { sha256Hex } from "../src/sha256.js";
import {
  readHumanoitProject,
  studioAlembic,
  studioGlb,
  studioMeasurements,
  studioObj,
  studioUdimZip,
  studioVoiceZip,
  writeHumanoitProject,
} from "../src/studio/index.js";

const doc = { version: 3, preset: "custom" };
const bytes = (v: unknown) => strToU8(JSON.stringify(v));

function triangle() {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
  );
  geometry.setIndex([0, 1, 2]);
  geometry.computeVertexNormals();
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  return geometry;
}

function rigFixture() {
  const root = new Group();
  const names = Object.keys(mixamoNames);
  const bones = Array.from({ length: 1185 }, (_, i) => {
    const bone = new Bone();
    bone.name = names[i] ?? `joint_${i}`;
    return bone;
  });
  const hips = bones.find((bone) => bone.name === "pelvis") as Bone;
  root.add(hips);
  for (const bone of bones) if (bone !== hips) hips.add(bone);
  const geometry = triangle();
  geometry.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(12), 4));
  geometry.setAttribute(
    "skinWeight",
    new BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4),
  );
  const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial());
  mesh.name = "character";
  root.add(mesh);
  root.updateMatrixWorld(true);
  const skeleton = new Skeleton(bones);
  mesh.bind(skeleton);
  const animations = [
    new AnimationClip("move", 1, [
      new VectorKeyframeTrack("pelvis.position", [0, 1], [0, 0, 0, 1, 0, 0]),
    ]),
  ];
  return { root, hips, mesh, animations };
}

const assets = createAssetLoader({ streamMeshes: false, streamTextures: false });
const dataUrl = (data: Uint8Array) =>
  `data:application/octet-stream;base64,${Buffer.from(data).toString("base64")}`;
const reload = async (data: Uint8Array) =>
  new Uint8Array(await (await fetchAsset(assets, dataUrl(data))).arrayBuffer());

function pngPixels(png: Uint8Array): Uint8Array {
  const data = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const idat = 8 + (12 + data.getUint32(8));
  expect(strFromU8(png.subarray(idat + 4, idat + 8))).toBe("IDAT");
  return unzlibSync(png.subarray(idat + 8, idat + 8 + data.getUint32(idat)));
}

function wavFixture() {
  const wave = new Uint8Array(46);
  const view = new DataView(wave.buffer);
  wave.set(strToU8("RIFF"), 0);
  view.setUint32(4, 38, true);
  wave.set(strToU8("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  wave.set(strToU8("data"), 36);
  view.setUint32(40, 2, true);
  view.setInt16(44, 123, true);
  return wave;
}

describe("Humanoit v3 projects", () => {
  it("reads upstream ZIP entries and round-trips hashed attachments and libraries", async () => {
    const attachment = Uint8Array.of(10, 20, 30);
    const id = await sha256Hex(attachment);
    const faces = bytes([{ name: "synthetic" }]);
    const project = { ...doc, attachments: { reference: { id, name: "ref.png" } } };
    const upstream = zipSync({
      "project.json": bytes({ ...project, faceLibraryHash: await sha256Hex(faces) }),
      "faces.json": faces,
      [`assets/${id}`]: attachment,
    });
    const input = await readHumanoitProject(upstream);
    expect(input.project).toMatchObject(project);
    expect(input.project.faceLibrary).toEqual([{ name: "synthetic" }]);
    expect(input.assets.get(id)).toEqual(attachment);
    expect(
      await readHumanoitProject(
        await writeHumanoitProject({
          ...input,
          project: { ...input.project, optionalField: undefined },
        }),
      ),
    ).toEqual(input);
    const tampered = unzipSync(upstream);
    tampered[`assets/${id}`] = Uint8Array.of(1);
    await expect(readHumanoitProject(zipSync(tampered))).rejects.toThrow(/hash/i);
  });

  it("rejects prototype keys in nested records and ZIP filenames", async () => {
    const polluted = strToU8(
      '{"version":3,"preset":"custom","look":[{"__proto__":{"polluted":true}}]}',
    );
    await expect(readHumanoitProject(zipSync({ "project.json": polluted }))).rejects.toThrow(
      /unsafe/i,
    );
    const zip = zipSync({ prototype: bytes({}), "project.json": bytes(doc) });
    const view = new DataView(zip.buffer);
    zip.set(strToU8("__proto__"), 30);
    zip.set(strToU8("__proto__"), view.getUint32(zip.length - 6, true) + 46);
    await expect(readHumanoitProject(zip)).rejects.toThrow(/entry/i);
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("rejects excessive inflation, size and forged lengths before returning data", async () => {
    const bomb = zipSync({ "project.json": new Uint8Array(100_000) }, { level: 9 });
    await expect(readHumanoitProject(bomb)).rejects.toThrow(/200/);
    const view = new DataView(bomb.buffer);
    const central = view.getUint32(bomb.length - 6, true);
    view.setUint32(central + 24, 2_700_001, true);
    view.setUint32(22, 2_700_001, true);
    await expect(readHumanoitProject(bomb)).rejects.toThrow(/size/i);
    view.setUint32(central + 24, 40, true);
    view.setUint32(22, 40, true);
    await expect(readHumanoitProject(bomb)).rejects.toThrow(/size/i);
  });

  it("rejects more than 256 entries before decoding project contents", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 256 }, (_, i) => [
        `assets/${i.toString(16).padStart(64, "0")}`,
        Uint8Array.of(0),
      ]),
    );
    files["project.json"] = bytes(doc);
    await expect(readHumanoitProject(zipSync(files))).rejects.toThrow(/entry count/i);
  });
});

describe("Studio exports", () => {
  it("reloads posed, neutral animation and reduced game GLBs through ctx.assets", async () => {
    const { root, hips, mesh, animations } = rigFixture();
    hips.position.x = 2;
    const posed = await studioGlb({ mode: "posed", root, epic: true });
    const posedModel = await assets.model<GLTF>(dataUrl(posed));
    expect(posedModel.scene.getObjectByName("character")).toBeInstanceOf(Mesh);
    const posedMesh = posedModel.scene.getObjectByName("character") as Mesh;
    expect(posedMesh.geometry.getAttribute("position").getX(0)).toBeCloseTo(2);
    expect(chunks(posed).json.asset).toMatchObject({
      copyright: expect.stringContaining("Epic Games"),
    });
    const animation = await studioGlb({ mode: "animation", root, animations });
    const animated = await assets.model<GLTF>(dataUrl(animation));
    expect(
      (animated.scene.getObjectByName("character") as SkinnedMesh).skeleton.bones,
    ).toHaveLength(1185);
    expect(animated.scene.getObjectByName("pelvis")?.position.x).toBe(0);
    expect(animated.animations[0]?.tracks[0]?.values[3]).toBe(1);
    const game = await studioGlb({ mode: "game", root });
    const gameModel = await assets.model<GLTF>(dataUrl(game));
    expect(
      (gameModel.scene.getObjectByName("character") as SkinnedMesh).skeleton.bones,
    ).toHaveLength(52);
    expect(gameModel.scene.getObjectByName("mixamorigHips")).toBeDefined();
    expect(hips.position.x).toBe(2);
    expect(mesh.skeleton.bones).toHaveLength(1185);
    expect(await studioGlb({ mode: "game", root })).toEqual(game);
  });

  it("embeds baked atlas pixels in the posed GLB without a canvas", async () => {
    const color = Uint8Array.of(16, 0, 255, 255, 0, 255, 0, 255);
    const atlas = {
      width: 1,
      height: 2,
      baseColor: color,
      normal: color,
      roughnessMetalness: color,
    };
    const mesh = new Mesh(
      triangle(),
      new MeshStandardMaterial({ color: 0x000000, opacity: 0.4, transparent: true }),
    );
    const output = await studioGlb({
      mode: "posed",
      root: mesh,
      atlases: new Map([[mesh.material, atlas]]),
    });
    const { json, bin } = chunks(output);
    expect(json.materials).toMatchObject([
      {
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 0.4],
          baseColorTexture: { index: 0 },
          metallicRoughnessTexture: { index: 1 },
        },
        normalTexture: { index: 2 },
      },
    ]);
    const [first] = json.images as { bufferView: number; mimeType: string }[];
    expect(first?.mimeType).toBe("image/png");
    const view = json.bufferViews?.[first?.bufferView as number];
    expect(view?.byteLength).toBeGreaterThan(0);
    const at = view?.byteOffset as number;
    expect(pngPixels(bin.subarray(at, at + (view?.byteLength as number)))).toEqual(
      Uint8Array.of(0, 0, 255, 0, 0, 71, 0, 255),
    );
    expect(mesh.material.color.getHex()).toBe(0);
  });

  it("reloads posed OBJ and round-trips quoted measurement fields", async () => {
    const { root, hips } = rigFixture();
    hips.position.y = 1.25;
    const obj = new OBJLoader().parse(strFromU8(await reload(strToU8(studioObj(root)))));
    expect((obj.children[0] as Mesh).geometry.getAttribute("position").getY(0)).toBeCloseTo(1.25);
    const csv = studioMeasurements([
      { group: "Body", label: 'Chest, "high"', unit: "cm", value: 98.5 },
    ]);
    expect(strFromU8(await reload(strToU8(csv)))).toContain(
      '"Body","Chest, ""high""","cm","","","98.5","","",""\r\n',
    );
  });

  it("round-trips UDIM atlas PNGs and an animated GLB with its original voice track", async () => {
    const pixel = Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 255);
    const atlas = {
      width: 1,
      height: 2,
      baseColor: pixel,
      normal: pixel,
      roughnessMetalness: pixel,
    };
    const tiles = unzipSync(await reload(studioUdimZip({ face: atlas, body: atlas })));
    const descriptor = JSON.parse(strFromU8(tiles["materials.json"] as Uint8Array));
    expect(descriptor.tiles.map((tile: { id: number }) => tile.id)).toEqual([1001, 1002]);
    expect(tiles["Face/BaseColor.1001.png"]?.subarray(0, 8)).toEqual(
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    );
    expect(pngPixels(tiles["Body/Roughness.1002.png"] as Uint8Array)).toEqual(
      Uint8Array.of(0, 2, 0, 5),
    );
    const { root, animations } = rigFixture();
    const wave = wavFixture();
    const voice = await studioVoiceZip(
      "take",
      { root, animations },
      { extension: "wav", bytes: wave },
    );
    expect(voice.name).toBe("take-voice.zip");
    const entries = unzipSync(await reload(voice.bytes));
    expect(entries["take.wav"]).toEqual(wave);
    expect(
      (await assets.model<GLTF>(dataUrl(entries["take.glb"] as Uint8Array))).animations[0]?.name,
    ).toBe("move");
  });

  it("round-trips a posed Alembic polygon mesh", async () => {
    const mesh = new Mesh(triangle());
    mesh.name = "sample";
    const abc = await reload(studioAlembic(mesh));
    const view = new DataView(abc.buffer);
    expect(strFromU8(abc.subarray(0, 5))).toBe("Ogawa");
    const group = (at: number) =>
      Array.from({ length: Number(view.getBigUint64(at, true)) }, (_, i) =>
        view.getBigUint64(at + 8 * (i + 1), true),
      );
    const data = (pointer: bigint) => {
      const at = Number(pointer & ((1n << 63n) - 1n));
      return abc.subarray(at + 8, at + 8 + Number(view.getBigUint64(at, true)));
    };
    const archive = group(Number(view.getBigUint64(8, true)));
    const top = group(Number(archive[2]));
    expect(new TextDecoder().decode(data(top[2] as bigint))).toContain("AbcGeom_PolyMesh_v1");
    const meshGroup = group(Number(top[1]));
    const props = group(Number(meshGroup[0]));
    const schema = group(Number(props[0]));
    const positions = data(group(Number(schema[1]))[0] as bigint).subarray(16);
    const indices = data(group(Number(schema[2]))[0] as bigint).subarray(16);
    expect(new Int32Array(indices.slice().buffer)).toEqual(Int32Array.of(0, 2, 1));
    expect(Float32Array.from(new Float32Array(positions.slice().buffer), (v) => v || 0)).toEqual(
      new Float32Array([0, 0, 0, 0, -100, 0, 0, 0, 100]),
    );
  });
});
