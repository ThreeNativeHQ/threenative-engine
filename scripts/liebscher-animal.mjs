// Browser-side adapter for the pinned animaJS farm packs. Sample the donor's own pose solver.
import * as T from "three";
import {
  animalSpecies,
  makeAnimalMotion,
  makeInsectGroup,
  makeSurface,
} from "/animaJS/src/index.js";
import { loadAnimalWorld } from "/animaJS/src/loader.js";
const packs = new Map();
export async function animal(key) {
  const { pack, activity = "walk" } = animalSpecies[key];
  if (!packs.has(pack))
    packs.set(pack, await loadAnimalWorld(`/animaJS/assets/animals-${pack}.glb`));
  const model = packs.get(pack).get(key);
  const rig = makeInsectGroup(new T.Group(), model, 1);
  const sample = makeAnimalMotion({
    model,
    ground: makeSurface(),
    water: makeSurface(),
    activity,
    path: (t, v) => v.set(t * model.span * 0.65, 0),
  });
  const group = new T.Group();
  const times = Array.from({ length: 49 }, (_, i) => i / 24);
  const targets = animationTargets(rig, group, sample, key);
  const matrix = new T.Matrix4();
  const tracks = [];
  for (const [i, target] of targets.entries()) {
    target.node.name ||= `joint_${i}`;
    target.frames = [];
  }
  for (const seconds of times) {
    const pose = sample({ seconds });
    rig.reset();
    rig.place(pose);
    rig.finish();
    for (const target of targets) {
      target.read(matrix);
      matrix.elements[12] -= pose.position.x;
      matrix.elements[14] -= pose.position.z;
      const frame = new T.Object3D();
      matrix.decompose(frame.position, frame.quaternion, frame.scale);
      target.frames.push(frame);
    }
  }
  for (const { node, frames } of targets) {
    for (const property of ["position", "quaternion", "scale"]) {
      node[property].copy(frames[0][property]);
      const Track = property === "quaternion" ? T.QuaternionKeyframeTrack : T.VectorKeyframeTrack;
      const values = frames.flatMap((frame) => frame[property].toArray());
      if (!values.every(Number.isFinite)) throw Error(key);
      tracks.push(new Track(`${node.name}.${property}`, times, values));
    }
  }
  const clip = new T.AnimationClip(activity, 2, tracks).optimize();
  return { group, animations: [clip], dispose: () => rig.dispose() };
}

function animationTargets(rig, group, sample, key) {
  const targets = [];
  // Detached skins supply local deformation matrices. Rigid bird parts use instance matrices.
  const body = rig.parts[0].mesh;
  if (body.isSkinnedMesh) {
    const skin = new T.SkinnedMesh(body.geometry, body.material);
    const bones = body.skeleton.bones.map(() => new T.Bone());
    group.add(skin, ...bones);
    skin.bind(new T.Skeleton(bones), new T.Matrix4());
    for (const [i, bone] of bones.entries())
      targets.push({
        node: bone,
        read: (m) => m.multiplyMatrices(body.matrix, body.skeleton.bones[i].matrixWorld),
      });
  } else {
    rig.reset();
    rig.place(sample({ seconds: 0 }));
    rig.finish();
    for (const { mesh, part } of rig.parts)
      for (let index = 0; index < mesh.count; index++) {
        const node = new T.Mesh(mesh.geometry, mesh.material);
        node.name = `${part}_${index}`;
        group.add(node);
        targets.push({
          node,
          read: (m) => {
            if (mesh.count <= index) throw Error(`${key} ${part} ${mesh.count}`);
            mesh.getMatrixAt(index, m);
          },
        });
      }
  }
  return targets;
}
