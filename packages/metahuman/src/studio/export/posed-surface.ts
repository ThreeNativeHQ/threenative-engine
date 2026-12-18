import {
  BufferAttribute,
  Group,
  Matrix3,
  Matrix4,
  Mesh,
  type Object3D,
  SkinnedMesh,
  Vector3,
} from "three";

export function posedSurface(root: Object3D): Group {
  root.updateWorldMatrix(true, true);
  const group = new Group();
  const vertex = new Vector3();
  const normal = new Vector3();
  const delta = new Vector3();
  const sample = new Vector3();
  const posed = new Vector3();
  const posedNormal = new Vector3();
  const transform = new Matrix4();
  const directions = new Matrix3();
  root.traverseVisible((object) => {
    if (!(object instanceof Mesh)) return;
    const source = object.geometry;
    const position = source.getAttribute("position");
    if (!position?.count) throw Error("Studio export requires mesh positions.");
    const normals = source.getAttribute("normal");
    const geometry = source.clone();
    const positions = new BufferAttribute(new Float32Array(position.count * 3), 3);
    const outputNormals = new BufferAttribute(new Float32Array(position.count * 3), 3);
    const sets = [];
    let palette: Matrix4[] = [];
    if (object instanceof SkinnedMesh) {
      const { bindMatrix, bindMode, skeleton } = object;
      const inverse = (bindMode === "attached" ? object.matrixWorld : bindMatrix).clone().invert();
      palette = skeleton.bones.map((bone, i) => {
        bone.updateWorldMatrix(true, false);
        return inverse
          .clone()
          .multiply(bone.matrixWorld)
          .multiply(skeleton.boneInverses[i] as Matrix4)
          .multiply(bindMatrix);
      });
      sets.push([source.getAttribute("skinIndex"), source.getAttribute("skinWeight")] as const);
      for (
        let set = 1;
        source.hasAttribute(`joints_${set}`) || source.hasAttribute(`weights_${set}`);
        set++
      )
        sets.push([
          source.getAttribute(`joints_${set}`),
          source.getAttribute(`weights_${set}`),
        ] as const);
      if (
        sets.some(
          ([joints, weights]) =>
            joints?.itemSize !== 4 ||
            weights?.itemSize !== 4 ||
            joints.count !== position.count ||
            weights.count !== position.count,
        )
      )
        throw Error("Invalid studio skin attributes.");
    }
    for (let i = 0; i < position.count; i++) {
      Mesh.prototype.getVertexPosition.call(object, i, vertex);
      if (normals) {
        normal.fromBufferAttribute(normals, i);
        for (const [index, morph] of (source.morphAttributes.normal ?? []).entries()) {
          const weight = object.morphTargetInfluences?.[index] ?? 0;
          sample.fromBufferAttribute(morph, i);
          if (!source.morphTargetsRelative) sample.sub(delta.fromBufferAttribute(normals, i));
          normal.addScaledVector(sample, weight);
        }
      }
      if (sets.length) {
        posed.set(0, 0, 0);
        posedNormal.set(0, 0, 0);
        for (const [joints, weights] of sets) {
          for (let component = 0; component < 4; component++) {
            const weight = weights.getComponent(i, component);
            if (weight === 0) continue;
            const matrix = palette[joints.getComponent(i, component)];
            if (!matrix || !Number.isFinite(weight) || weight < 0)
              throw Error("Invalid studio skin influence.");
            posed.addScaledVector(sample.copy(vertex).applyMatrix4(matrix), weight);
            if (normals)
              posedNormal.addScaledVector(
                sample.copy(normal).applyMatrix3(directions.setFromMatrix4(matrix)),
                weight,
              );
          }
        }
        vertex.copy(posed);
        normal.copy(posedNormal).normalize();
      }
      if (!Number.isFinite(vertex.x) || !Number.isFinite(vertex.y) || !Number.isFinite(vertex.z))
        throw Error("Non-finite studio mesh position.");
      positions.setXYZ(i, vertex.x, vertex.y, vertex.z);
      if (normals) outputNormals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    geometry.morphAttributes = {};
    geometry.deleteAttribute("skinIndex").deleteAttribute("skinWeight").deleteAttribute("tangent");
    for (const name of Object.keys(geometry.attributes))
      if (/^(joints|weights)_\d+$/.test(name)) geometry.deleteAttribute(name);
    geometry.setAttribute("position", positions);
    if (normals) geometry.setAttribute("normal", outputNormals);
    geometry.applyMatrix4(transform.copy(object.matrixWorld));
    const count = geometry.index?.count ?? position.count;
    if (count % 3 !== 0) throw Error("Studio export requires triangles.");
    if (transform.determinant() < 0) {
      const index = geometry.index;
      geometry.setIndex(
        Array.from({ length: count }, (_, i) => {
          const swapped = i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i;
          return index ? index.getX(swapped) : swapped;
        }),
      );
    }
    if (!normals) geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, object.material);
    mesh.name = object.name;
    group.add(mesh);
  });
  if (!group.children.length) throw Error("No visible studio mesh to export.");
  group.updateMatrixWorld(true);
  return group;
}
