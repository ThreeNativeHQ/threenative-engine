import type { ICtx } from "@threenative/core";
import type { HeightfieldCollar, TerrainTiles } from "@threenative/core/world";
import type { IPhysicsContext } from "@threenative/physics";
import {
  type IStreamedGroundFacts,
  addStreamedGround as addGround,
} from "@threenative/terrain/starter";
import type { Object3D } from "three";
import type { MeshStandardNodeMaterial } from "three/webgpu";
import type { WorldName } from "../render/biomes.js";
import { HORIZON_POWER, HORIZON_REACH, createWorldHeight } from "../render/ground/horizon.js";
import type { IBakedWorld, ITerrainStream } from "../render/ground/terrain.js";

export function addStreamedGround(
  ctx: ICtx<Record<string, unknown>, IPhysicsContext>,
  data: IBakedWorld,
  world: WorldName,
  surface: MeshStandardNodeMaterial,
  collar: HeightfieldCollar,
  split: ITerrainStream,
  follow: Object3D,
  report: (facts: IStreamedGroundFacts) => void,
): { dispose(): void; readonly ready: Promise<void>; readonly tiles: TerrainTiles } {
  return addGround({
    ctx,
    name: world,
    size: data.size,
    resolution: data.resolution,
    height: createWorldHeight(data, world),
    collar,
    curve: { power: HORIZON_POWER, reach: HORIZON_REACH },
    reach: HORIZON_REACH,
    stream: split,
    surface,
    follow,
    report,
  });
}
