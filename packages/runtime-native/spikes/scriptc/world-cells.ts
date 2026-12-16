import { Group, Matrix4, type Object3D, Quaternion, Vector3 } from "three";
import { InstancedModel } from "./instanced-model.js";

export interface IWorldCellsFollow {
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
}
export interface IWorldCellsBudget {
  readonly residentCells?: number;
  readonly instances?: number;
  readonly bytes?: number;
}
interface IWorldRun {
  readonly asset: string;
  readonly offset: number;
  readonly count: number;
}
interface IWorldCell {
  readonly x: number;
  readonly z: number;
  readonly runs: readonly IWorldRun[];
}
interface IWorldAsset {
  readonly glb: string;
  readonly bounds?: unknown;
  readonly lods?: unknown;
  readonly maxDistance?: number;
}
interface IWorldManifest {
  readonly version: number;
  readonly cellSize: number;
  readonly cells: readonly IWorldCell[];
  readonly assets: { readonly [id: string]: IWorldAsset };
  readonly placements?: string;
  readonly terrain?: unknown;
  readonly extent?: unknown;
}
export interface IWorldCellsData {
  readonly manifest: IWorldManifest;
  readonly placements: ArrayBuffer;
}
export interface IWorldCellsLoadOptions {
  readonly url?: string;
  readonly follow?: IWorldCellsFollow;
  readonly ring?: number;
  readonly prefetchSeconds?: number;
  readonly terrain?: boolean;
  readonly surface?: unknown;
  readonly assets?: unknown;
  readonly shadows?: { readonly cast?: boolean; readonly receive?: boolean };
  readonly budgets?: IWorldCellsBudget;
  readonly loadModel?: (url: string) => Promise<Object3D>;
  readonly data?: IWorldCellsData;
}
export interface IWorldCellsStats {
  readonly residentCells: number;
  readonly residentBytes: number;
  readonly loadedCells: number;
  readonly residentKeys: readonly string[];
  readonly residentTiles: number;
  readonly residentColliders: number;
  readonly residentInstances: number;
  readonly residentMeshes: number;
}

/** Native static-cell path. Every packaged placement is built once at load; no streaming worker. */
export class WorldCells extends Group {
  readonly _keys: string[] = [];
  _cellCount = 0;
  _instanceCount = 0;
  _meshCount = 0;
  _bytes = 0;
  _released = false;

  static async load(options: IWorldCellsLoadOptions): Promise<WorldCells> {
    const world = new WorldCells();
    if (options === undefined || options === null || options.data === undefined)
      throw new Error("TN_NATIVE_WORLD_DATA_UNSUPPORTED: WorldCells.load requires inline data");
    const manifest = options.data.manifest;
    const placements = options.data.placements;
    if (manifest === undefined || placements === undefined)
      throw new Error("TN_NATIVE_WORLD_DATA_UNSUPPORTED");
    if (manifest.version !== 1) throw new Error(`TN_NATIVE_WORLD_VERSION ${manifest.version}`);
    const records = new Float32Array(placements);
    const byAsset = new Map<string, Matrix4[]>();
    world._cellCount = manifest.cells.length;
    world._bytes = placements.byteLength;
    for (const cell of manifest.cells) {
      for (const run of cell.runs) {
        let list = byAsset.get(run.asset);
        if (list === undefined) {
          list = [];
          byAsset.set(run.asset, list);
        }
        const base = run.offset * 8;
        for (let i = 0; i < run.count; i += 1) {
          const at = base + i * 8;
          if (at + 7 >= records.length) throw new Error(`TN_NATIVE_WORLD_RUN_RANGE ${run.asset}`);
          const position = new Vector3(
            records[at] as number,
            records[at + 1] as number,
            records[at + 2] as number,
          );
          const rotation = new Quaternion(
            records[at + 3] as number,
            records[at + 4] as number,
            records[at + 5] as number,
            records[at + 6] as number,
          );
          const scale = records[at + 7] as number;
          list.push(new Matrix4().compose(position, rotation, new Vector3(scale, scale, scale)));
        }
      }
    }
    const loadModel = options.loadModel;
    if (loadModel === undefined) throw new Error("TN_NATIVE_WORLD_MODEL_LOADER_MISSING");
    const castShadow = options.shadows?.cast ?? false;
    const receiveShadow = options.shadows?.receive ?? true;
    for (const [id, list] of byAsset) {
      const asset = manifest.assets[id];
      if (asset === undefined) throw new Error(`TN_NATIVE_WORLD_UNKNOWN_ASSET ${id}`);
      if (list.length === 0) continue;
      const source = await loadModel(asset.glb);
      const model = new InstancedModel({ source, cellSize: false, autoLod: false });
      for (const matrix of list) model.add(matrix);
      const meshes = model.build({
        castShadow,
        receiveShadow,
        parent: world,
        name: `WorldCells:${id}`,
      });
      world._keys.push(id);
      world._instanceCount += list.length;
      world._meshCount += meshes.length;
    }
    return world;
  }

  get released(): boolean {
    return this._released;
  }
  get processCadence(): "render" {
    return "render";
  }
  get processDuringStartup(): boolean {
    return true;
  }
  update(): void {}
  process(): void {}
  attachRenderer(_renderer: unknown): void {}
  detach(): void {}
  stats(): IWorldCellsStats {
    return {
      residentCells: this._cellCount,
      residentBytes: this._bytes,
      loadedCells: this._cellCount,
      residentKeys: this._keys.slice(),
      residentTiles: 0,
      residentColliders: 0,
      residentInstances: this._instanceCount,
      residentMeshes: this._meshCount,
    };
  }
  dispose(): void {
    this._released = true;
  }
}
