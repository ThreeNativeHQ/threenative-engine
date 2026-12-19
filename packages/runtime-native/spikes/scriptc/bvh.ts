// three-mesh-bvh has no native GPU lowering yet; these facades keep imports typeable and fail
// with an honest diagnostic if a scene actually tries to build or trace a GPU BVH.
export const SAH = 1;

export class MeshBVH {
  constructor(_geometry: object, _options?: { [key: string]: number | boolean }) {
    throw new Error("TN_NATIVE_MESH_BVH_UNSUPPORTED");
  }
}

export const bvhNodeStruct = {};
export const rayStruct = {};

export function bvhIntersectFirstHit(..._args: unknown[]): unknown {
  throw new Error("TN_NATIVE_BVH_UNSUPPORTED");
}
