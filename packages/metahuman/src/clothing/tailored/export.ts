import { BufferAttribute, BufferGeometry, Color, type Matrix4 } from "three";
import { type IGlbJson, type IGlbNode, writeGlb } from "../../rig/sparse.js";
import type { IGarmentPart } from "./bake.js";
import { type IGarmentBody, bindGarment } from "./bind.js";

export interface IGarmentBone {
  readonly name: string;
  readonly parent: number;
  /** Local neutral matrix, column-major, in metres. */
  readonly matrix: Matrix4;
}

export function garmentBinder(
  body: IGarmentBody,
  parts: readonly IGarmentPart[],
  bones: readonly IGarmentBone[],
) {
  if (!parts.length || !bones.length)
    throw new Error("Garment export needs mesh parts and a skeleton");
  const nodes: IGlbNode[] = [{ mesh: 0, skin: 0 }];
  const roots = [0];
  const worlds: Matrix4[] = [];
  const inverse = new Float32Array(16 * bones.length);
  for (const [i, bone] of bones.entries()) {
    const { name, parent, matrix } = bone;
    if (
      !name ||
      !Number.isInteger(parent) ||
      parent < -1 ||
      parent >= i ||
      !matrix.elements.every(Number.isFinite) ||
      Math.abs(matrix.determinant()) < 1e-12
    ) {
      throw new Error("Invalid garment skeleton");
    }
    nodes.push({ name, matrix: matrix.toArray() });
    const world = matrix.clone();
    if (parent < 0) roots.push(i + 1);
    else {
      const ancestor = worlds[parent];
      if (!ancestor) throw new Error("Invalid garment bone parent");
      world.premultiply(ancestor);
      const parentNode = nodes[parent + 1];
      if (parentNode) {
        parentNode.children ??= [];
        parentNode.children.push(i + 1);
      }
    }
    worlds.push(world);
    world
      .clone()
      .invert()
      .toArray(inverse, i * 16);
  }

  const accessors: NonNullable<IGlbJson["accessors"]> = [];
  const bufferViews: NonNullable<IGlbJson["bufferViews"]> = [];
  const buffers: Uint8Array[] = [];
  let length = 0;
  function append(
    data: Float32Array | Uint16Array | Uint32Array,
    size: number,
    type: string,
    bounds = false,
  ) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const componentType =
      data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5125;
    const bufferView =
      bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length }) - 1;
    buffers.push(bytes);
    length += Math.ceil(bytes.length / 4) * 4;
    const accessor = { bufferView, componentType, count: data.length / size, type };
    if (!bounds) return accessors.push(accessor) - 1;
    const min = Array.from({ length: size }, () => Number.POSITIVE_INFINITY);
    const max = Array.from({ length: size }, () => Number.NEGATIVE_INFINITY);
    data.forEach((value, index) => {
      const axis = index % size;
      min[axis] = Math.min(min[axis] ?? value, value);
      max[axis] = Math.max(max[axis] ?? value, value);
    });
    return accessors.push({ ...accessor, min, max }) - 1;
  }

  const combined = new Float32Array(parts.reduce((size, part) => size + part.positions.length, 0));
  let offset = 0;
  for (const part of parts) {
    if (
      !part.positions.length ||
      part.positions.length % 3 ||
      !/^#[0-9a-f]{6}$/i.test(part.material.color) ||
      [part.material.roughness, part.material.metalness, part.material.opacity].some(
        (value) => !Number.isFinite(value) || value < 0 || value > 1,
      )
    ) {
      throw new Error("Invalid garment export geometry or finish");
    }
    combined.set(part.positions, offset);
    offset += part.positions.length;
  }
  const binding = bindGarment(body, combined);
  if (binding.joints.some((joint, i) => joint >= bones.length && (binding.weights[i] ?? 0) > 0)) {
    throw new Error("Garment weights refer to a missing export bone");
  }
  offset = 0;
  const primitives = parts.map((part, material) => {
    const { positions, triangles } = part;
    if (
      !triangles.length ||
      triangles.length % 3 ||
      triangles.some((id) => id >= positions.length / 3)
    ) {
      throw new Error("Invalid garment export triangles");
    }
    const start = (offset / 3) * 4;
    offset += positions.length;
    const end = (offset / 3) * 4;
    const geometry = new BufferGeometry()
      .setAttribute("position", new BufferAttribute(positions, 3))
      .setIndex(new BufferAttribute(triangles, 1));
    geometry.computeVertexNormals();
    const normals = new Float32Array(geometry.getAttribute("normal").array);
    geometry.dispose();
    return {
      targets: undefined,
      attributes: {
        POSITION: append(positions, 3, "VEC3", true),
        NORMAL: append(normals, 3, "VEC3"),
        JOINTS_0: append(binding.joints.subarray(start, end), 4, "VEC4"),
        WEIGHTS_0: append(binding.weights.subarray(start, end), 4, "VEC4"),
      },
      indices: append(triangles, 1, "SCALAR"),
      material,
    };
  });
  const inverseBindMatrices = append(inverse, 16, "MAT4");
  const json: IGlbJson = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: roots }],
    nodes,
    meshes: [{ primitives }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
    skins: [{ joints: bones.map((_, i) => i + 1), inverseBindMatrices }],
    materials: parts.map(({ slot, material }) => {
      const { color, opacity, metalness, roughness } = material;
      return {
        name: slot,
        alphaMode: opacity < 1 ? "BLEND" : "OPAQUE",
        pbrMetallicRoughness: {
          baseColorFactor: [...new Color(color).toArray(), opacity],
          metallicFactor: metalness,
          roughnessFactor: roughness,
        },
      };
    }),
  };
  const bin = new Uint8Array(length);
  for (const [i, bytes] of buffers.entries()) bin.set(bytes, bufferViews[i]?.byteOffset ?? 0);
  return writeGlb(json, bin);
}
