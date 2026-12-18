export interface IRayMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly triangles: Uint32Array;
}

export function bakeRayMaps(
  mesh: IRayMesh,
  options?: { backend?: "auto" | "cpu" | "cuda"; workers?: number; signal?: AbortSignal },
): Promise<{ ao: Buffer; skin: Buffer; backend: "cpu" | "cuda" }>;
