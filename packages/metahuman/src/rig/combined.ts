import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Euler,
  Group,
  type Material,
  Matrix3,
  Matrix4,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from "three";
import { FACE_JOINT_COUNT } from "../dna/face-dna.js";
import { Reader } from "../dna/format.js";
import type { IDnaPartData, IDnaSkin } from "../dna/geometry.js";
import { BODY_BONE_COUNT, type IDnaDefinition, definitionNames } from "../dna/rig.js";
import { alignFaceBind } from "./alignment.js";
import type { IDecodedShape } from "./morphs.js";
import { multiWeightLayout } from "./multi.js";
import type { WeightInfluence } from "./reduce.js";
import { portableTangents, shapeNormals } from "./surface.js";
import { facialTransfer } from "./transfer.js";

export interface IRigMeshPart {
  readonly part: IDnaPartData;
  readonly material: Material;
  /** Relative position deltas in metres on the source welded part. */
  readonly morphs?: readonly IDecodedShape[];
  /** Optional projected body skin for the welded facial vertices along the neck. */
  readonly neckSkin?: IDnaSkin;
}

export interface ICombinedRigInput {
  readonly body: IDnaDefinition;
  readonly face: IDnaDefinition;
  readonly bodyParts: readonly IRigMeshPart[];
  readonly faceParts: readonly IRigMeshPart[];
  readonly faceToBody?: Matrix4;
}

export interface ICombinedRig {
  readonly root: Group;
  readonly skeleton: Skeleton;
  readonly meshes: readonly SkinnedMesh[];
  readonly faceMap: Uint16Array;
  /** Apply incremental facial local translations in cm, ZYX Euler angles in degrees and scale deltas. */
  applyExpression(channels: ArrayLike<number>): void;
  /** Fit selected welded facial part targets, in rig-local metres, to the current pose. */
  fitExpression(targets: ReadonlyMap<string, Float32Array>): void;
  resetExpression(): void;
}

const SHARED = 27;
const RAD = Math.PI / 180;
const identity = new Matrix4();

function makeBones(definition: IDnaDefinition, expected: number): Bone[] {
  const names = definitionNames(definition);
  if (
    names.length !== expected ||
    new Set(names).size !== expected ||
    definition.parents.length !== expected ||
    definition.translation.length !== 3 * expected ||
    definition.rotation.length !== 3 * expected ||
    !definition.translation.every(Number.isFinite) ||
    !definition.rotation.every(Number.isFinite)
  )
    throw new Error("Invalid DNA bind skeleton.");
  const bones: Bone[] = [];
  for (const [i, name] of names.entries()) {
    const bone = new Bone();
    bone.name = name;
    const j = 3 * i;
    bone.position.fromArray(definition.translation, j).multiplyScalar(0.01);
    bone.rotation.set(
      (definition.rotation[j] as number) * RAD,
      (definition.rotation[j + 1] as number) * RAD,
      (definition.rotation[j + 2] as number) * RAD,
      "ZYX",
    );
    if (i > 0) {
      const parent = bones[definition.parents[i] as number];
      if (parent === undefined) throw new Error(`Invalid DNA parent for ${name}.`);
      parent.add(bone);
    }
    bones.push(bone);
  }
  (bones[0] as Bone).updateMatrixWorld(true);
  return bones;
}

function skinRows(skin: IDnaSkin, count: number, map: ArrayLike<number>): WeightInfluence[][] {
  if (
    skin.offsets.length !== count + 1 ||
    skin.offsets[0] !== 0 ||
    skin.offsets[count] !== skin.weights.length ||
    skin.jointIds.length !== skin.weights.length
  ) {
    throw new Error("Invalid DNA skin buffers.");
  }
  return Array.from({ length: count }, (_, i) => {
    const start = skin.offsets[i] as number;
    const end = skin.offsets[i + 1] as number;
    if (end <= start || end > skin.weights.length) throw new Error("Invalid DNA skin offsets.");
    const row = new Map<number, number>();
    let sum = 0;
    for (let j = start; j < end; j++) {
      const id = map[skin.jointIds[j] as number];
      const weight = skin.weights[j] as number;
      if (id === undefined || !Number.isFinite(weight) || weight < 0)
        throw new Error("Invalid DNA skin influence.");
      if (weight !== 0) row.set(id, (row.get(id) ?? 0) + weight);
      sum += weight;
    }
    if (sum <= 0 || !Number.isFinite(sum)) throw new Error("Empty DNA skin influence row.");
    return [...row].map(([id, weight]) => [id, weight / sum]);
  });
}

function partGeometry(info: IRigMeshPart, transform: Matrix4) {
  const { part, morphs } = info;
  const uv = new Reader(part.uv);
  const uCount = uv.u32();
  if (uCount < 1 || uCount > 75000) throw new Error("Invalid DNA UV count.");
  const u = Float32Array.from({ length: uCount }, () => uv.float());
  uv.expect(uCount);
  const v = Float32Array.from({ length: uCount }, () => uv.float());
  uv.done();
  const layout = new Reader(part.topology);
  const count = layout.u32();
  if (
    count < 1 ||
    count > 80000 ||
    part.positions.length % 3 ||
    part.normals.length % 3 ||
    !part.positions.every(Number.isFinite) ||
    !part.normals.every(Number.isFinite)
  )
    throw new Error("Invalid DNA part layout.");
  const vertices = Uint32Array.from({ length: count }, () => layout.u32());
  layout.expect(count);
  const textures = Uint32Array.from({ length: count }, () => layout.u32());
  layout.expect(count);
  const directions = Uint32Array.from({ length: count }, () => layout.u32());
  const triangles: number[] = [];
  const welded: number[] = [];
  const polygonCount = layout.u32();
  if (polygonCount > 125000) throw new Error("Too many DNA part polygons.");
  for (let i = 0; i < polygonCount; i++) {
    const degree = layout.u32();
    if (degree !== 3 && degree !== 4) throw new Error("Invalid DNA polygon degree.");
    const polygon = Array.from({ length: degree }, () => layout.u32());
    if (polygon.some((id) => id >= count))
      throw new Error("DNA polygon index is outside the layout.");
    triangles.push(polygon[0] as number, polygon[1] as number, polygon[2] as number);
    if (degree === 4)
      triangles.push(polygon[0] as number, polygon[2] as number, polygon[3] as number);
  }
  layout.done();
  for (const index of triangles) welded.push(vertices[index] as number);
  const geometry = new BufferGeometry();
  const points = new Float32Array(part.positions.length);
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const texture = new Float32Array(count * 2);
  const temp = new Vector3();
  const matrix = new Matrix3().getNormalMatrix(transform);
  for (let i = 0; i < points.length; i += 3)
    temp
      .fromArray(part.positions, i)
      .multiplyScalar(0.01)
      .applyMatrix4(transform)
      .toArray(points, i);
  for (let i = 0; i < count; i++) {
    const id = vertices[i] as number;
    const t = textures[i] as number;
    const n = directions[i] as number;
    if (3 * id >= points.length || t >= uCount || 3 * n >= part.normals.length)
      throw new Error("DNA corner is outside the part.");
    temp.fromArray(points, 3 * id).toArray(position, 3 * i);
    temp
      .fromArray(part.normals, 3 * n)
      .applyNormalMatrix(matrix)
      .toArray(normal, 3 * i);
    texture.set([u[t] as number, v[t] as number], 2 * i);
  }
  geometry.setIndex(triangles);
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(texture, 2));
  if (morphs !== undefined && morphs.length > 0) {
    const linear = new Matrix3().setFromMatrix4(transform);
    geometry.morphTargetsRelative = true;
    geometry.morphAttributes.position = morphs.map(({ name, delta }) => {
      if (delta.length !== points.length || !delta.every(Number.isFinite))
        throw new Error("Invalid DNA part morph.");
      const buffer = new Float32Array(position.length);
      for (let i = 0; i < count; i++)
        temp
          .fromArray(delta, 3 * (vertices[i] as number))
          .applyMatrix3(linear)
          .toArray(buffer, 3 * i);
      const attribute = new BufferAttribute(buffer, 3);
      attribute.name = name;
      return attribute;
    });
    shapeNormals(geometry, points, welded, vertices);
  }
  portableTangents(geometry);
  return { geometry, points, vertices };
}

/**
 * Joins 342 body joints and 843 independent facial joints and binds decoded DNA mesh parts.
 * @situation assemble a 1,185-joint character from fitted body and head DNA for skeletal GLB export
 * @constraint provide the desired detail level's mesh parts with stable, unique names
 * @requires npm i @threenative/metahuman
 * @example const rig = joinRig({ body, face, bodyParts, faceParts }); scene.add(rig.root);
 */
export function joinRig({
  body,
  face,
  bodyParts,
  faceParts,
  faceToBody,
}: ICombinedRigInput): ICombinedRig {
  const bones = makeBones(body, BODY_BONE_COUNT);
  const head = makeBones(face, FACE_JOINT_COUNT);
  const root = new Group();
  root.add(bones[0] as Bone);
  root.updateMatrixWorld(true);
  const bodyIds = new Map(bones.map((bone, i) => [bone.name, i]));
  const bodyHead = bodyIds.get("head");
  const faceHead = head.find((bone) => bone.name === "head");
  if (faceToBody === undefined && (bodyHead === undefined || faceHead === undefined))
    throw new Error("Missing shared DNA head frame.");
  const frame = faceToBody ?? alignFaceBind(bones[bodyHead as number] as Bone, faceHead as Bone);
  if (!frame.elements.every(Number.isFinite) || Math.abs(frame.determinant()) < 1e-12)
    throw new Error("Invalid face alignment.");
  const bodyMap = Uint16Array.from(bones, (_, i) => i);
  const faceMap = new Uint16Array(head.length);
  const bridges = new Map<number, Matrix3>();
  const rest = new Map<number, { position: Vector3; rotation: Quaternion; scale: Vector3 }>();
  const pending = head.map((source) => source.matrixWorld.clone());
  let shared = 0;
  for (const [i, source] of head.entries()) {
    const existing = bodyIds.get(source.name);
    if (existing !== undefined) {
      faceMap[i] = existing;
      shared++;
      continue;
    }
    if (i === 0 || !source.name.startsWith("FACIAL_"))
      throw new Error(`Invalid facial joint name: ${source.name}.`);
    const parentIndex = face.parents[i] as number;
    const parent = bones[faceMap[parentIndex] as number] as Bone;
    const joint = source.clone(false);
    if ((faceMap[parentIndex] as number) < BODY_BONE_COUNT) {
      parent.updateWorldMatrix(true, false);
      const relativeFrame = parent.matrixWorld.clone().invert().multiply(frame);
      const local = relativeFrame.clone().multiply(pending[i] as Matrix4);
      local.decompose(joint.position, joint.quaternion, joint.scale);
      bridges.set(
        i,
        new Matrix3().setFromMatrix4(relativeFrame.multiply(pending[parentIndex] as Matrix4)),
      );
    }
    parent.add(joint);
    faceMap[i] = bones.length;
    bones.push(joint);
    rest.set(i, {
      position: joint.position.clone(),
      rotation: joint.quaternion.clone(),
      scale: joint.scale.clone(),
    });
  }
  if (shared !== SHARED) throw new Error("Unexpected number of shared DNA head/body joints.");
  root.updateMatrixWorld(true);
  const skeleton = new Skeleton(bones);
  const parents = Int32Array.from(bones, (bone) => bones.indexOf(bone.parent as Bone));
  const meshes: SkinnedMesh[] = [];
  const usedNames = new Set<string>();
  const facial = new Map<
    string,
    { points: Float32Array; rows: readonly (readonly WeightInfluence[])[] }
  >();

  function bindParts(parts: readonly IRigMeshPart[], isFace: boolean): void {
    for (const info of parts) {
      const { name, skin } = info.part;
      if (name.length === 0 || usedNames.has(name))
        throw new Error(`Duplicate rig part name: ${name}.`);
      usedNames.add(name);
      const { geometry, points, vertices } = partGeometry(info, isFace ? frame : identity);
      const welded = points.length / 3;
      const full = skinRows(skin, welded, isFace ? faceMap : bodyMap);
      if (info.neckSkin !== undefined) skinRows(info.neckSkin, welded, bodyMap);
      const layout = multiWeightLayout({
        parents,
        bodyBoneCount: BODY_BONE_COUNT,
        skin: info.neckSkin ?? skin,
        full,
        anchorVertexCount: welded,
        headVertexCount: info.neckSkin === undefined ? 0 : welded,
      });
      layout.apply(geometry, vertices);
      const mesh = new SkinnedMesh(geometry, info.material);
      mesh.name = name;
      root.add(mesh);
      mesh.bind(skeleton, identity);
      meshes.push(mesh);
      if (isFace) facial.set(name, { points, rows: full.map((_, i) => layout.face(i)) });
    }
  }
  bindParts(bodyParts, false);
  bindParts(faceParts, true);
  function assertCombined(): void {
    if (skeleton.bones.length !== BODY_BONE_COUNT + FACE_JOINT_COUNT - SHARED)
      throw new Error("Expression fitting requires the combined rig.");
  }
  function resetExpression(): void {
    assertCombined();
    for (const [i, bind] of rest) {
      const bone = bones[faceMap[i] as number] as Bone;
      bone.position.copy(bind.position);
      bone.quaternion.copy(bind.rotation);
      bone.scale.copy(bind.scale);
    }
    root.updateMatrixWorld(true);
  }
  function applyExpression(channels: ArrayLike<number>): void {
    if (channels.length !== 9 * head.length || !Array.from(channels).every(Number.isFinite))
      throw new Error("Invalid facial expression channels.");
    resetExpression();
    const delta = new Vector3();
    const turn = new Euler(0, 0, 0, "ZYX");
    const rotation = new Quaternion();
    for (const [i, bind] of rest) {
      const bone = bones[faceMap[i] as number] as Bone;
      const j = 9 * i;
      delta.fromArray(channels, j).multiplyScalar(0.01);
      const bridge = bridges.get(i);
      if (bridge !== undefined) delta.applyMatrix3(bridge);
      bone.position.add(delta);
      bone.quaternion.multiply(
        rotation.setFromEuler(
          turn.set(
            (channels[j + 3] as number) * RAD,
            (channels[j + 4] as number) * RAD,
            (channels[j + 5] as number) * RAD,
          ),
        ),
      );
      bone.scale
        .copy(bind.scale)
        .multiply(
          delta.set(
            1 + (channels[j + 6] as number),
            1 + (channels[j + 7] as number),
            1 + (channels[j + 8] as number),
          ),
        );
    }
    root.updateMatrixWorld(true);
  }
  const systems = new Map<string, ReturnType<typeof facialTransfer>>();
  function fitExpression(targets: ReadonlyMap<string, Float32Array>): void {
    assertCombined();
    if (targets.size === 0) return;
    root.updateWorldMatrix(true, true);
    const fromWorld = root.matrixWorld.clone().invert();
    const matrices = bones.map((bone, i) =>
      fromWorld
        .clone()
        .multiply(bone.matrixWorld)
        .multiply(skeleton.boneInverses[i] as Matrix4),
    );
    const rows: (readonly WeightInfluence[])[] = [];
    const residual: number[] = [];
    const point = new Vector3();
    const sum = new Vector3();
    const names = [...targets.keys()].sort();
    for (const name of names) {
      const part = facial.get(name);
      const target = targets.get(name) as Float32Array;
      if (part === undefined || target.length !== part.points.length)
        throw new Error("Unknown facial target or incorrect vertex count.");
      for (const [i, row] of part.rows.entries()) {
        sum.set(0, 0, 0);
        for (const [id, w] of row)
          sum.addScaledVector(
            point.fromArray(part.points, 3 * i).applyMatrix4(matrices[id] as Matrix4),
            w,
          );
        point.fromArray(target, 3 * i).sub(sum);
        residual.push(point.x, point.y, point.z);
        rows.push(row);
      }
    }
    const key = JSON.stringify(names);
    let solve = systems.get(key);
    if (solve === undefined) {
      solve = facialTransfer(rows, BODY_BONE_COUNT, bones.length);
      if (systems.size >= 4) systems.clear();
      systems.set(key, solve);
    }
    const correction = solve(residual);
    const parentLinear = new Matrix3();
    const worldLinear = new Matrix3().setFromMatrix4(root.matrixWorld);
    for (let i = BODY_BONE_COUNT; i < bones.length; i++) {
      point.fromArray(correction, 3 * (i - BODY_BONE_COUNT));
      const parent = parents[i] as number;
      if (parent >= BODY_BONE_COUNT)
        point.sub(sum.fromArray(correction, 3 * (parent - BODY_BONE_COUNT)));
      const bone = bones[i] as Bone;
      parentLinear.setFromMatrix4((bones[parent] as Bone).matrixWorld).invert();
      bone.position.add(point.applyMatrix3(worldLinear).applyMatrix3(parentLinear));
    }
    root.updateMatrixWorld(true);
  }
  return { root, skeleton, meshes, faceMap, applyExpression, fitExpression, resetExpression };
}
