import { type Bone, BufferAttribute, type BufferGeometry, Matrix4, Vector3 } from "three";
import { fitBodyWeights } from "./body-fit.js";
import type { ICombinedRig } from "./combined.js";
import { mixamoNames } from "./posing/retarget-data.js";

export type GameMotionSamples = (joint: Bone, position: Vector3) => ArrayLike<number>;

function reduceGeometry(
  geometry: BufferGeometry,
  palette: readonly number[],
  kept: readonly Bone[],
  motion?: GameMotionSamples,
): () => void {
  const position = geometry.getAttribute("position");
  const sets = [
    { joints: geometry.getAttribute("skinIndex"), weights: geometry.getAttribute("skinWeight") },
  ];
  const extra: string[] = [];
  for (
    let i = 1;
    geometry.hasAttribute(`joints_${i}`) || geometry.hasAttribute(`weights_${i}`);
    i++
  ) {
    const j = `joints_${i}`;
    const w = `weights_${i}`;
    sets.push({ joints: geometry.getAttribute(j), weights: geometry.getAttribute(w) });
    extra.push(j, w);
  }
  for (const { joints, weights } of sets) {
    if (
      joints?.itemSize !== 4 ||
      weights?.itemSize !== 4 ||
      joints.count !== position.count ||
      weights.count !== position.count
    )
      throw new Error("Invalid game skin attributes.");
  }
  const indices = new Uint16Array(position.count * 4);
  const weights = new Float32Array(position.count * 4);
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const row = new Map<number, number>();
    for (const set of sets) {
      for (let component = 0; component < 4; component++) {
        const weight = set.weights.getComponent(i, component);
        if (weight === 0) continue;
        const joint = palette[set.joints.getComponent(i, component)];
        if (joint === undefined || !(weight > 0 && Number.isFinite(weight)))
          throw new Error("Invalid game skin influence.");
        row.set(joint, (row.get(joint) ?? 0) + weight);
      }
    }
    point.fromBufferAttribute(position, i);
    const reduced = fitBodyWeights(
      [...row],
      motion === undefined ? undefined : (j) => motion(kept[j] as Bone, point),
    );
    for (const [index, [joint, weight]] of reduced.entries()) {
      indices[4 * i + index] = joint;
      weights[4 * i + index] = weight;
    }
  }
  return () => {
    for (const name of extra) geometry.deleteAttribute(name);
    geometry.setAttribute("skinIndex", new BufferAttribute(indices, 4));
    geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
  };
}

/**
 * Converts a combined bind-pose export scene to a 52-joint Mixamo skeleton with four weights.
 * @situation export a game skeleton with fitted bind transforms and facial blendshapes
 * @constraint mutates the temporary export rig; call from its neutral bind pose
 * @requires npm i @threenative/metahuman
 * @example rig.resetExpression(); reduceGameRig(rig); exporter.parse(rig.root, onDone, onError, { binary: true });
 */
export function reduceGameRig(rig: ICombinedRig, motion?: GameMotionSamples): ICombinedRig {
  const { skeleton, root } = rig;
  const bones = skeleton.bones;
  root.updateWorldMatrix(true, true);
  const inverseRoot = root.matrixWorld.clone().invert();
  const current = new Matrix4();
  const identity = new Matrix4();
  for (const [i, bone] of bones.entries()) {
    current
      .multiplyMatrices(inverseRoot, bone.matrixWorld)
      .multiply(skeleton.boneInverses[i] as Matrix4);
    if (
      current.elements.some(
        (value, j) =>
          !Number.isFinite(value) || Math.abs(value - (identity.elements[j] as number)) > 1e-5,
      )
    ) {
      throw new Error("Game rig reduction requires the neutral bind pose.");
    }
  }
  const kept = bones.filter((bone) => Object.hasOwn(mixamoNames, bone.name));
  if (kept.length !== 52 || new Set(kept.map((bone) => bone.name)).size !== 52)
    throw new Error("Missing or duplicate joint in game skeleton.");
  const indices = new Map(kept.map((bone, i) => [bone, i]));
  const hips = kept.find((bone) => bone.name === "pelvis") as Bone;
  const ancestor = (bone: Bone) => {
    let parent = bone.parent;
    while (parent !== null && (parent as Bone).isBone && !indices.has(parent as Bone))
      parent = parent.parent;
    return parent;
  };
  const palette = bones.map(
    (bone) =>
      indices.get(bone) ?? indices.get(ancestor(bone) as Bone) ?? (indices.get(hips) as number),
  );
  const updates = new Map<BufferGeometry, () => void>();
  for (const mesh of rig.meshes) {
    if (mesh.skeleton !== skeleton) throw new Error("Unexpected second rig skeleton.");
    if (!updates.has(mesh.geometry))
      updates.set(mesh.geometry, reduceGeometry(mesh.geometry, palette, kept, motion));
  }
  const inverses = kept.map((bone) => skeleton.boneInverses[bones.indexOf(bone)] as Matrix4);
  for (const apply of updates.values()) apply();
  for (const bone of kept) {
    const parent = ancestor(bone) ?? root;
    if (bone.parent !== parent) parent.attach(bone);
    bone.name = `mixamorig${mixamoNames[bone.name]}`;
  }
  for (const [i, bone] of bones.entries()) {
    if (indices.has(bone)) continue;
    for (const child of [...bone.children])
      if (!(child as Bone).isBone) (kept[palette[i] as number] as Bone).attach(child);
  }
  for (const bone of bones) if (!indices.has(bone)) bone.removeFromParent();
  skeleton.dispose();
  skeleton.bones = kept;
  skeleton.boneInverses = inverses;
  skeleton.init();
  root.updateMatrixWorld(true);
  return rig;
}
