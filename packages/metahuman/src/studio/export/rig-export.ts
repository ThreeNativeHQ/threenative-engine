import {
  type AnimationClip,
  type Bone,
  type Group,
  type Material,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  type Skeleton,
  SkinnedMesh,
} from "three";
import { GLTFExporter, type GLTFWriter } from "three/addons/exporters/GLTFExporter.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { reduceGameRig } from "../../rig/game.js";
import { type IGlbJson, compactGlb, writeGlb } from "../../rig/sparse.js";
import { epicNotice } from "./export-terms.js";
import { type IStudioAtlas, studioAtlasPng } from "./material-export.js";
import { posedSurface } from "./posed-surface.js";

export interface IStudioGlbInput {
  mode: "posed" | "animation" | "game";
  root: Object3D;
  /** Motion clips for the animation export. */
  animations?: readonly AnimationClip[];
  /** Baked atlas per source material, in the mesh's glTF UV layout. */
  atlases?: ReadonlyMap<Material, IStudioAtlas>;
  epic?: boolean;
}

interface IWriter extends GLTFWriter {
  json: IGlbJson & {
    images?: { mimeType: string; bufferView: number }[];
    textures?: { source: number }[];
  };
  buffers: ArrayBuffer[];
  byteOffset: number;
}

function bindScene(source: Object3D) {
  const root = clone(source);
  const meshes: SkinnedMesh[] = [];
  const skeletons = new Map<Bone, Skeleton>();
  root.traverse((node) => {
    if (node instanceof Mesh) node.morphTargetInfluences?.fill(0);
    if (!(node instanceof SkinnedMesh)) return;
    const first = node.skeleton.bones[0];
    if (!first || node.skeleton.bones.some((bone) => !bone))
      throw Error("Studio rig bones must belong to the export root.");
    const { boneInverses } = node.skeleton;
    const same = skeletons.get(first);
    if (same) {
      if (
        same.bones.length !== node.skeleton.bones.length ||
        same.bones.some(
          (bone, i) =>
            bone !== node.skeleton.bones[i] ||
            !same.boneInverses[i]?.equals(boneInverses[i] as (typeof boneInverses)[number]),
        )
      )
        throw Error("Conflicting studio bind palettes.");
      node.skeleton = same;
    } else skeletons.set(first, node.skeleton);
    meshes.push(node);
  });
  if (!meshes.length) throw Error("Studio animation export requires a skinned mesh.");
  for (const skeleton of skeletons.values()) skeleton.pose();
  root.updateMatrixWorld(true);
  return { root, meshes };
}

function bytesWithAtlases(
  writer: IWriter,
  material: Material,
  info: Record<string, unknown>,
  atlas: IStudioAtlas,
  cached: Map<Material, number[]>,
) {
  const json = writer.json;
  let indices = cached.get(material);
  if (!indices) {
    json.bufferViews ??= [];
    json.images ??= [];
    json.textures ??= [];
    const { bufferViews, images, textures } = json;
    indices = studioAtlasPng(atlas).map((png) => {
      const padded = new Uint8Array(Math.ceil(png.length / 4) * 4);
      padded.set(png);
      writer.buffers.push(padded.buffer);
      const bufferView =
        bufferViews.push({ buffer: 0, byteOffset: writer.byteOffset, byteLength: png.length }) - 1;
      writer.byteOffset += padded.length;
      const source = images.push({ bufferView, mimeType: "image/png" }) - 1;
      return textures.push({ source }) - 1;
    });
    cached.set(material, indices);
  }
  info.pbrMetallicRoughness = {
    ...(material.opacity < 1 && { baseColorFactor: [1, 1, 1, material.opacity] }),
    baseColorTexture: { index: indices[0] },
    metallicRoughnessTexture: { index: indices[1] },
  };
  info.normalTexture = { index: indices[2] };
}

/**
 * Writes a posed mesh, neutral animation rig or four-influence 52-joint game rig as a self-contained GLB.
 * @situation export a studio character and its optional baked atlas and motion
 * @requires npm i @threenative/metahuman
 * @example const bytes = await studioGlb({ mode: "animation", root: assembledRig.root, animations: [clip] });
 */
export async function studioGlb(input: IStudioGlbInput): Promise<Uint8Array> {
  const animations =
    input.mode === "animation" ? (input.animations ?? []).map((clip) => clip.clone()) : [];
  let root: Object3D;
  if (input.mode === "posed") {
    root = posedSurface(input.root);
  } else {
    const bind = bindScene(input.root);
    root = bind.root;
    if (input.mode === "game") {
      const skeleton = bind.meshes[0]?.skeleton as Skeleton;
      for (const mesh of bind.meshes) mesh.geometry = mesh.geometry.clone();
      reduceGameRig({
        root: root as Group,
        skeleton,
        meshes: bind.meshes,
        faceMap: new Uint16Array(),
        applyExpression() {},
        fitExpression() {},
        resetExpression() {},
      });
    }
  }

  const atlasByMaterial = new Map<Material, IStudioAtlas>();
  const replacements = new Map<Material, Material>();
  const materialFor = (source: Material) => {
    const atlas = input.atlases?.get(source);
    if (!atlas) return source;
    const existing = replacements.get(source);
    if (existing) return existing;
    const baked = new MeshStandardMaterial({
      name: source.name,
      side: source.side,
      transparent: source.transparent,
      alphaTest: source.alphaTest,
      opacity: source.opacity,
    });
    replacements.set(source, baked);
    atlasByMaterial.set(baked, atlas);
    return baked;
  };
  if (input.atlases?.size)
    root.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.material = Array.isArray(node.material)
        ? node.material.map(materialFor)
        : materialFor(node.material);
    });
  const cached = new Map<Material, number[]>();
  const exporter = new GLTFExporter();
  let bins: ArrayBuffer[] = [];
  exporter.register((untyped) => {
    const writer = untyped as IWriter;
    return {
      async writeMaterialAsync(material, info) {
        const atlas = atlasByMaterial.get(material);
        if (atlas) bytesWithAtlases(writer, material, info, atlas, cached);
      },
      afterParse() {
        // Three r187's JSON writer base64-encodes buffers with FileReader.
        // Keep its serialized accessors and use our existing GLB container on every host.
        bins = writer.buffers;
        writer.buffers = [];
        writer.json.buffers = undefined;
      },
    };
  });
  const result = await exporter.parseAsync(root, {
    trs: true,
    animations,
    ...(input.epic && { copyright: epicNotice }),
  });
  if (result instanceof ArrayBuffer || !bins.length) throw Error("Studio GLB has no mesh data.");
  const json = result as IGlbJson;
  const bin = new Uint8Array(bins.reduce((total, buffer) => total + buffer.byteLength, 0));
  let offset = 0;
  for (const buffer of bins) {
    bin.set(new Uint8Array(buffer), offset);
    offset += buffer.byteLength;
  }
  json.buffers = [{ byteLength: bin.length }];
  const bytes = writeGlb(json, bin);
  return input.mode === "posed" ? bytes : compactGlb(bytes);
}
