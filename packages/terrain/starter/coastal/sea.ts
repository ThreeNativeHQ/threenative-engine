import type { ICtx, SpectralOcean } from "@threenative/core";
import type { IPhysicsContext } from "@threenative/physics";
import type { Mesh } from "three";
import { createOcean, createWaterMesh, oceanLook } from "./render/water/ocean.js";
export { SEA, SURFACE } from "./render/water/ocean.js";
export const OCEAN_LOOK = oceanLook();

/**
 * What the surface reads from the bake: the heights on the world's grid, row-major by Z then X, in metres,
 * with the sea level and the world's size.
 */
export interface ICoastalSeaData {
  readonly heights: Float32Array;
  readonly resolution: number;
  readonly size: number;
  readonly waterLevel: number;
}

/** The sea in the scene. `dispose` removes the surface, releases the simulation and the surface's textures. */
export interface ICoastalSea {
  readonly mesh: Mesh;
  readonly ocean: SpectralOcean;
  dispose(): void;
}

/**
 * Adds the spectral simulation and its lit surface at the bake's sea level. The caller owns the handle.
 */
export function addCoastalSea(
  ctx: ICtx<Record<string, unknown>, IPhysicsContext>,
  data: ICoastalSeaData,
  physics?: Parameters<typeof createOcean>[0],
): ICoastalSea {
  const ocean = createOcean(physics);
  ctx.add(ocean);
  const mesh = createWaterMesh(ocean, data, { look: OCEAN_LOOK });
  ctx.add(mesh);
  return {
    mesh,
    ocean,
    dispose() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      ocean.detach();
      ocean.removeFromParent();
    },
  };
}
