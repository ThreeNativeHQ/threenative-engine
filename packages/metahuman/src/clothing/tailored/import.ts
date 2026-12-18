import { Box3, LoadingManager, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { chunks, writeGlb } from "../../rig/sparse.js";
import { type IGarmentBody, bindGarment } from "./bind.js";

export interface IGarmentFitOptions {
  readonly clearance?: number;
  /** Optional target fit bounds in the neutral body frame, before binding. */
  readonly bounds?: Box3;
}

export async function importCustomGarmentGlb(
  body: IGarmentBody,
  input: Uint8Array,
  options: IGarmentFitOptions = {},
) {
  const { json, bin } = chunks(input);
  for (const list of [json.buffers, json.images]) {
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new Error("Invalid GLB resources");
    for (const entry of list as { uri?: unknown }[]) {
      if (
        entry.uri !== undefined &&
        (typeof entry.uri !== "string" || !entry.uri.startsWith("data:"))
      ) {
        throw new Error("Garment GLB resources must be embedded");
      }
    }
  }
  // A glTF scene is a forest. Reject cycles and shared children before the loader traverses it.
  const nodes = json.nodes ?? [];
  const parents = new Uint8Array(nodes.length);
  for (const { children = [] } of nodes) {
    for (const child of children) {
      if (!Number.isInteger(child) || child < 0 || child >= nodes.length || parents[child]) {
        throw new Error("Invalid garment GLB node hierarchy");
      }
      parents[child] = 1;
    }
  }
  const pending = Array.from(parents.keys()).filter((i) => !parents[i]);
  let visited = 0;
  while (pending.length) {
    const id = pending.pop() ?? 0;
    visited++;
    pending.push(...(nodes[id]?.children ?? []));
  }
  if (visited !== nodes.length) throw new Error("Cyclic garment GLB node hierarchy");

  // Conforming only consumes geometry, including vertex UVs. Skip image decoding in headless use.
  const meshes = json.meshes?.map((mesh) => ({
    ...mesh,
    primitives: mesh.primitives?.map((primitive) => ({ ...primitive, material: undefined })),
  }));
  const bytes = writeGlb(
    { ...json, meshes, materials: undefined, textures: undefined, images: undefined },
    bin,
  );
  const manager = new LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith("data:") || url.startsWith("blob:")) return url;
    throw new Error("Garment GLB resources must be embedded");
  });
  const { scene } = await new GLTFLoader(manager).parseAsync(bytes.buffer as ArrayBuffer, "");
  scene.updateMatrixWorld(true);
  const bounds = new Box3();
  const point = new Vector3();
  const pieces: {
    positions: Float32Array;
    triangles: Uint32Array;
    uv?: Float32Array;
    name: string;
  }[] = [];
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const source = node.geometry.getAttribute("position");
    if (!source?.count) return;
    if ("isInstancedMesh" in node)
      throw new Error("Garment GLB must contain expanded triangle meshes");
    const positions = new Float32Array(source.count * 3);
    for (let i = 0; i < source.count; i++) {
      node
        .getVertexPosition(i, point)
        .applyMatrix4(node.matrixWorld)
        .toArray(positions, i * 3);
      bounds.expandByPoint(point);
    }
    const index = node.geometry.index;
    const triangles = index
      ? Uint32Array.from(index.array)
      : Uint32Array.from({ length: source.count }, (_, i) => i);
    if (
      !triangles.length ||
      triangles.length % 3 ||
      triangles.some((index) => index >= source.count)
    ) {
      throw new Error("Invalid garment GLB topology");
    }
    if (node.matrixWorld.determinant() < 0) {
      for (let i = 0; i < triangles.length; i += 3) {
        const b = triangles[i + 1] ?? 0;
        triangles[i + 1] = triangles[i + 2] ?? 0;
        triangles[i + 2] = b;
      }
    }
    const sourceUv = node.geometry.getAttribute("uv");
    const uv = sourceUv?.count === source.count ? new Float32Array(2 * source.count) : undefined;
    if (uv && sourceUv) {
      for (let i = 0; i < source.count; i++) uv.set([sourceUv.getX(i), sourceUv.getY(i)], i * 2);
    }
    pieces.push({ positions, triangles, uv, name: node.name });
  });
  if (!pieces.length) throw new Error("Garment GLB has no triangle meshes");
  const fit = options.bounds;
  if (fit) {
    const size = bounds.getSize(new Vector3());
    const target = fit.getSize(new Vector3());
    if (
      fit.isEmpty() ||
      ![target.x, target.y, target.z].every((value) => Number.isFinite(value) && value > 0) ||
      size.x < 1e-6 ||
      size.y < 1e-6
    )
      throw new Error("Invalid upright garment fit bounds");
    const sourceCenter = bounds.getCenter(new Vector3());
    const targetCenter = fit.getCenter(new Vector3());
    const scale = new Vector3(
      target.x / size.x,
      target.y / size.y,
      size.z > 1e-6 ? target.z / size.z : target.x / size.x,
    );
    for (const { positions } of pieces) {
      for (let i = 0; i < positions.length; i += 3) {
        point
          .fromArray(positions, i)
          .sub(sourceCenter)
          .multiply(scale)
          .add(targetCenter)
          .toArray(positions, i);
      }
    }
  }
  return pieces.map((piece) => ({
    ...piece,
    ...bindGarment(body, piece.positions, options.clearance),
  }));
}
