// Generated for you. The voxel grid as instanced boxes: one draw call per block kind, built from
// the cells that touch air or water, rebuilt when the grid changes.
import {
  BoxGeometry,
  EdgesGeometry,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
} from "three";
import { BLOCKS, type BlockKind } from "../world/items.js";
import {
  HALF,
  type ICell,
  KINDS,
  SIZE_X,
  SIZE_Y,
  SIZE_Z,
  type VoxelWorld,
} from "../world/voxels.js";
import { blockMaterial, poolMaterial } from "./materials.js";
import { palette } from "./palette.js";

const NEIGHBOURS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

export interface IVoxelMesh {
  readonly root: Group;
  /** Rebuild the instances if the grid changed since the last call. */
  sync(): void;
  /** Frame the cell the player is aiming at, and darken it by the crack stage (0 to 1). */
  aim(cell: ICell | undefined, crack: number): void;
  /** Blocks drawn, for the playtest bridge. */
  readonly drawn: () => number;
}

export function createVoxelMesh(world: VoxelWorld): IVoxelMesh {
  const root = new Group();
  root.name = "voxels";
  const geometry = new BoxGeometry(1, 1, 1);
  const water = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const meshes = new Map<BlockKind, InstancedMesh>();
  for (const kind of KINDS) {
    const material = kind === "pool" ? poolMaterial : blockMaterial(palette.tints.blocks[kind]);
    const mesh = new InstancedMesh(
      kind === "pool" ? water : geometry,
      material,
      SIZE_X * SIZE_Y * SIZE_Z,
    );
    mesh.name = `blocks-${kind}`;
    mesh.castShadow = kind !== "pool";
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    meshes.set(kind, mesh);
    root.add(mesh);
  }
  const frame = new LineSegments(
    new EdgesGeometry(new BoxGeometry(1.02, 1.02, 1.02)),
    new LineBasicMaterial({ color: palette.accent }),
  );
  frame.visible = false;
  const crackMaterial = new MeshBasicMaterial({ color: 0x000000, opacity: 0, transparent: true });
  const crackBox = new Mesh(new BoxGeometry(1.03, 1.03, 1.03), crackMaterial);
  crackBox.visible = false;
  root.add(frame, crackBox);
  const matrix = new Matrix4();
  let built = -1;
  let drawn = 0;

  const open = (i: number, j: number, k: number): boolean => {
    for (const [di, dj, dk] of NEIGHBOURS) {
      const ni = i + di;
      const nj = j + dj;
      const nk = k + dk;
      if (ni < 0 || ni >= SIZE_X || nk < 0 || nk >= SIZE_Z || nj < 0) continue;
      const other = world.get(ni, nj, nk);
      if (other === undefined || BLOCKS[other].fluid === true) return true;
    }
    return false;
  };

  return {
    aim(cell, crack) {
      frame.visible = cell !== undefined;
      crackBox.visible = cell !== undefined && crack > 0;
      if (cell === undefined) return;
      frame.position.set(cell.i - HALF + 0.5, cell.j + 0.5, cell.k - HALF + 0.5);
      crackBox.position.copy(frame.position);
      crackMaterial.opacity = Math.min(0.7, crack * 0.7);
    },
    drawn: () => drawn,
    root,
    sync() {
      if (built === world.version) return;
      built = world.version;
      const counts = new Map<BlockKind, number>();
      drawn = 0;
      for (let j = 0; j < SIZE_Y; j += 1)
        for (let k = 0; k < SIZE_Z; k += 1)
          for (let i = 0; i < SIZE_X; i += 1) {
            const kind = world.get(i, j, k);
            if (kind === undefined) continue;
            // One surface per column keeps transparent faces from drawing over each other.
            if (kind === "pool" ? world.get(i, j + 1, k) === "pool" : !open(i, j, k)) continue;
            const mesh = meshes.get(kind);
            if (mesh === undefined) continue;
            const index = counts.get(kind) ?? 0;
            counts.set(kind, index + 1);
            mesh.setMatrixAt(
              index,
              matrix.makeTranslation(
                i - HALF + 0.5,
                j + (kind === "pool" ? 1 : 0.5),
                k - HALF + 0.5,
              ),
            );
            drawn += 1;
          }
      for (const [kind, mesh] of meshes) {
        mesh.count = counts.get(kind) ?? 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
