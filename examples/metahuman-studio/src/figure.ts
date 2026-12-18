/**
 * A studio sitter built in code: a smooth mannequin skinned to a few MetaHuman-named bones, so the
 * studio exporters see a real rig (posed GLB, animated GLB in the voice ZIP) without a binary asset.
 * Units are metres; the soles sit on y = 0 and the figure faces +z.
 */
import {
  Bone,
  type BufferGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  type Material,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

type BoneName =
  | "pelvis"
  | "spine_03"
  | "head"
  | "upperarm_l"
  | "upperarm_r"
  | "thigh_l"
  | "thigh_r";

/** Bone heads in the bind pose. */
const BONES: Record<BoneName, readonly [number, number, number]> = {
  pelvis: [0, 0.95, 0],
  spine_03: [0, 1.25, 0],
  head: [0, 1.52, 0],
  upperarm_l: [0.2, 1.42, 0],
  upperarm_r: [-0.2, 1.42, 0],
  thigh_l: [0.1, 0.9, 0],
  thigh_r: [-0.1, 0.9, 0],
};
const ORDER = Object.keys(BONES) as BoneName[];

interface IPart {
  geometry: BufferGeometry;
  bone: BoneName;
  shoe?: boolean;
}

function bound(geometry: BufferGeometry, bone: BoneName): IPart {
  const count = geometry.getAttribute("position").count;
  const index = ORDER.indexOf(bone);
  geometry.setAttribute(
    "skinIndex",
    new Uint16BufferAttribute(
      new Uint16Array(count * 4).map((_, i) => (i % 4 ? 0 : index)),
      4,
    ),
  );
  geometry.setAttribute(
    "skinWeight",
    new Float32BufferAttribute(
      new Float32Array(count * 4).map((_, i) => (i % 4 ? 0 : 1)),
      4,
    ),
  );
  return { geometry, bone };
}

function parts(): IPart[] {
  const list: IPart[] = [];
  const head = new SphereGeometry(0.1, 64, 48).scale(0.9, 1.16, 1).translate(0, 1.645, 0);
  list.push(bound(head, "head"));
  const nose = new ConeGeometry(0.017, 0.045, 24).rotateX(Math.PI / 2).translate(0, 1.64, 0.105);
  list.push(bound(nose, "head"));
  for (const side of [-1, 1]) {
    const brow = new CapsuleGeometry(0.007, 0.03, 8, 16)
      .rotateZ(Math.PI / 2)
      .translate(0.033 * side, 1.68, 0.088);
    list.push(bound(brow, "head"));
  }
  list.push(bound(new CylinderGeometry(0.048, 0.055, 0.16, 32).translate(0, 1.5, -0.01), "head"));
  const chest = new SphereGeometry(1, 64, 48).scale(0.18, 0.29, 0.115).translate(0, 1.19, 0);
  list.push(bound(chest, "spine_03"));
  const shoulders = new CapsuleGeometry(0.065, 0.3, 12, 32)
    .rotateZ(Math.PI / 2)
    .scale(1, 1, 0.8)
    .translate(0, 1.4, 0);
  list.push(bound(shoulders, "spine_03"));
  const hips = new SphereGeometry(0.165, 48, 32).scale(1, 0.72, 0.68).translate(0, 0.94, 0);
  list.push(bound(hips, "pelvis"));
  for (const side of [-1, 1]) {
    const lr = side > 0 ? "l" : "r";
    const arm = new CapsuleGeometry(0.043, 0.56, 12, 24)
      .rotateZ(0.09 * side)
      .translate(0.235 * side, 1.08, 0);
    list.push(bound(arm, `upperarm_${lr}`));
    const leg = new CylinderGeometry(0.078, 0.05, 0.82, 32, 6).translate(0.095 * side, 0.48, 0);
    list.push(bound(leg, `thigh_${lr}`));
    const knee = new SphereGeometry(0.06, 24, 16).translate(0.095 * side, 0.5, 0.005);
    list.push(bound(knee, `thigh_${lr}`));
    const shoe = new CapsuleGeometry(0.045, 0.17, 12, 24)
      .rotateX(Math.PI / 2)
      .scale(1.05, 0.8, 1)
      .translate(0.098 * side, 0.036, 0.045);
    list.push({ ...bound(shoe, `thigh_${lr}`), shoe: true });
  }
  return list;
}

export interface IFigure {
  readonly root: Group;
  /** Skin first, shoes second: one material each (the owned engine binds one material per mesh). */
  readonly meshes: readonly [SkinnedMesh, SkinnedMesh];
  readonly vertices: number;
}

export function buildFigure(skin: Material, shoe: Material): IFigure {
  const list = parts();
  const merge = (items: IPart[]) => mergeGeometries(items.map((part) => part.geometry));
  const body = merge(list.filter((part) => !part.shoe));
  const shoes = merge(list.filter((part) => part.shoe));
  for (const part of list) part.geometry.dispose();
  const root = new Group();
  root.name = "sitter";
  const bones = ORDER.map((name) => {
    const bone = new Bone();
    bone.name = name;
    bone.position.fromArray(BONES[name]);
    return bone;
  });
  // ponytail: flat bones under the root; nest them when the scene animates limbs.
  root.add(...bones);
  const skeleton = new Skeleton(bones);
  const meshes = [new SkinnedMesh(body, skin), new SkinnedMesh(shoes, shoe)] as const;
  meshes[0].name = "character";
  meshes[1].name = "shoes";
  for (const mesh of meshes) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  root.updateMatrixWorld(true);
  for (const mesh of meshes) mesh.bind(skeleton);
  const vertices = body.getAttribute("position").count + shoes.getAttribute("position").count;
  return { root, meshes, vertices };
}
