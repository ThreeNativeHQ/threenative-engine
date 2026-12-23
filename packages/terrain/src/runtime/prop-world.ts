// The prop worlds: the containers the bake wrote, posed on the ground and handed to WorldCells.
//
// The mechanism is this file's: decode the bake's records, pose every one on the game's ground,
// build one asset table per bucket and hand the container to `WorldCells` for admission, residency,
// LOD and shadows. What differs between worlds is data, and it arrives as options: which variant a
// placement picks, how far it draws, which streamed world it joins, where its detail levels step and
// which asset family takes the terminal impostor. The far-tree look, the stand shade and the
// shadow policy stay the game's.
import { type IAssetLoader, addInSlices, createAssetLoader, fetchAsset } from "@threenative/core";
import {
  type IShadowRegion,
  type IWorldAsset,
  type IWorldCellsFollow,
  type IWorldPackage,
  WorldCells,
} from "@threenative/core/world";
import {
  Box3,
  type BufferGeometry,
  type Camera,
  Group,
  InstancedMesh,
  type Material,
  Mesh,
  Quaternion,
  Vector3,
} from "three";
import type { IPlacement } from "../core/types.js";
import {
  type IPropBucketEntry,
  type IPropBucketKind,
  type IPropBucketPackage,
  type IPropPackage,
  PROP_CELL_SIZE,
  compilePropBuckets,
  decodePropBucket,
  propAssetOf,
} from "../package/prop-package.js";
import {
  type IPropGroundRules,
  type IPropInstance,
  type IPropPoseOverride,
  type PropGroundQuery,
  preparePose,
  propKey,
  propRatio,
  withAuthoredPose,
} from "./prop-pose.js";
import {
  type IGroundedRecord,
  type IRecord,
  bakedIds,
  gateScales,
  impostorDistanceForScale,
  liveEntries,
  recordReader,
  recordsOf,
  statsOf,
  variantSeeds,
} from "./prop-prepare.js";

/** One part of a prop's prepared model: a geometry, its surface, and the level it draws at. */
export interface IPropPart {
  readonly geometry: BufferGeometry;
  /** The surface this part draws with, when it is not the role's. */
  readonly material?: Material;
  /** Which detail level this part is. `0` is the full one; a variant with only it never steps. */
  readonly level?: number;
  readonly role: string;
  readonly variant: number;
}

/** One streamed prop world: the containers it streams, the canopy it shades and the counts it reports. */
export interface IScatter {
  readonly package: IPropPackage;
  readonly canopy: Float32Array;
  readonly counts: Readonly<Record<string, number>>;
}

/** Consumer preparation only; the worlds still own admission, residency and prewarm. */
export interface IPropPreparationProgress {
  readonly phase: "grounding" | "models" | "world-load" | "complete";
  readonly bucket: string;
  readonly added: number;
  readonly total: number;
  readonly worlds: readonly WorldCells[];
  /** Live promise settlements, distinct from load completion and the last rendered counters. */
  readonly prewarmedWorlds: number;
}

/** The streamed world a placement joins: its name, its kind, and whether it casts shadows. */
export interface IPropBucketRow {
  readonly name: string;
  readonly kind: IPropBucketKind;
  readonly shadows: boolean;
}

export interface IPropWorldOptions {
  /** The baked package, one streamed world per bucket. May be empty when every placement is live. */
  readonly package?: IPropPackage;
  /**
   * Placements the caller holds live, compiled here through this package.
   *
   * A bake plants none: its records come from the package. The editor compiles the placements it is
   * editing, and a script that proves one pose compiles the one it built.
   */
  readonly placements?: readonly IPlacement[];
  /** Which baked buckets this run keeps; the query flags answer it. Every bucket by default. */
  readonly buckets?: (bucket: IPropBucketPackage) => boolean;
  readonly groundAt: PropGroundQuery;
  readonly groundRules: IPropGroundRules;
  readonly parts: ReadonlyMap<string, readonly IPropPart[]>;
  readonly materials: Readonly<Record<string, Material>>;
  /** The surface `WorldCells` samples where the container has no material of its own. */
  readonly surface: Material;
  readonly follow: IWorldCellsFollow;
  /** The world square the bake packaged; live placements use its bounds too. */
  readonly size: number;
  readonly horizonDistance?: number;
  readonly castShadows?: boolean;
  /** The biome row's `standShade`: the tint a gate asset takes where no sun shadow is drawn on it. */
  readonly standShade?: readonly [number, number, number];
  /** The sun's outer shadow window, metres; a local tree takes `standShade` past it. */
  readonly shadowReach?: number;
  readonly bundles?: boolean;
  readonly assets?: IAssetLoader;
  readonly whileCurrent: () => boolean;
  readonly invalidateShadows?: (region?: IShadowRegion) => void;
  readonly onProgress?: (progress: IPropPreparationProgress) => void;
  readonly onPublication?: (bounds: Box3) => void;
  // The data rows: what each world decides, handed in by the game.
  /** The variant a placement picks; the kit's seeded picker. */
  readonly variantOf: (placement: IPlacement) => number;
  /** The draw reach a live placement's variant gives it. */
  readonly reachOf: (placement: IPlacement, variantIndex: number) => number;
  /** The streamed world a placement joins. */
  readonly bucketOf: (placement: IPlacement, reach: number) => IPropBucketRow;
  /** The metres at which an asset steps to its mid and far prepared detail. */
  readonly lodOf: (asset: string) => readonly [number, number];
  /** The dither band's slack, as a share of the step. */
  readonly lodHysteresis: number;
  /** The far band's distance, the floor of a gate asset's terminal impostor. */
  readonly lodFar: number;
  /** Every asset a container may name, so the run report still counts a zero. */
  readonly assetNames: readonly string[];
  /** The asset family that takes a whole-asset terminal impostor. */
  readonly gateAsset: string;
  /** The terminal distance a gate asset in a far bucket keeps. */
  readonly gateFarDistance: number;
  /** The stand shade a gate asset wears where no shadow reaches it. */
  readonly shadeStand?: (
    source: Material,
    shade: readonly [number, number, number],
    shadowReach?: number,
  ) => Material;
  /** Whether a baked bucket's world casts shadows. */
  readonly shadowsOf: (bucket: IPropBucketPackage) => boolean;
}

/** One baked file under `world/`, from the first root the asset loader resolves that serves it. */
async function fetchBakedFile(
  assets: Pick<IAssetLoader, "resolve">,
  path: string,
  what = "world file",
): Promise<Response> {
  try {
    return await fetchAsset(assets, path);
  } catch (error) {
    throw new Error(`Missing baked ${what}: ${path}`, { cause: error });
  }
}

// One shaded copy per source material and bucket kind: every tree of a variant shares its crown.
const standMaterials = {
  far: new WeakMap<Material, Material>(),
  local: new WeakMap<Material, Material>(),
};
function standMaterial(
  options: IPropWorldOptions,
  source: Material,
  shadowReach: number | undefined,
): Material {
  const shade = options.standShade;
  if (!shade || !options.shadeStand) return source;
  const copies = standMaterials[shadowReach === undefined ? "far" : "local"];
  let shaded = copies.get(source);
  if (!shaded) {
    shaded = options.shadeStand(source, shade, shadowReach);
    copies.set(source, shaded);
  }
  return shaded;
}

/** The late half's own copy of a cutout surface, so its coverage can follow the half the warm-up saw. */
function lateCutout(source: Material, copies: Map<Material, Material>): Material {
  if (!(source.alphaTest > 0) || source.transparent || source.alphaHash || source.alphaToCoverage)
    return source;
  let copy = copies.get(source);
  if (!copy) {
    copy = source.clone();
    // NodeMaterial.copy skips the inherited alphaTest accessor.
    copy.alphaTest = source.alphaTest;
    copies.set(source, copy);
  }
  return copy;
}

/**
 * Keep WorldCells' changed caster bounds when forwarding to the existing shadow renderer.
 *
 * @requires npm i -D @threenative/terrain
 * @situation forward a streamed world's changed caster bounds to the game's shadow renderer
 * @example invalidatePropShadows(ctx.shadows, region);
 */
export function invalidatePropShadows(
  shadow: { invalidateRegion(region: IShadowRegion): void; invalidateAll(): void },
  region?: IShadowRegion,
): void {
  if (region === undefined) shadow.invalidateAll();
  else shadow.invalidateRegion(region);
}

/** One world's baked props: the containers it streams, the canopy it shades and the counts it reports. */
export interface IScatter {
  readonly package: IPropPackage;
  readonly canopy: Float32Array;
  readonly counts: Readonly<Record<string, number>>;
}

/**
 * Records per asset across the package's buckets: what the run report calls the scatter's counts.
 *
 * @requires npm i -D @threenative/terrain
 * @situation report how many records each asset drew, zero included
 * @example const counts = propCounts(pkg, ["spruce", "boulder"]);
 */
export function propCounts(
  pkg: IPropPackage,
  assetNames: readonly string[],
): Record<string, number> {
  // Every asset the starter knows starts at 0. A world that places none of one still reports its
  // count, because the run report reads a fixed key per asset and an absent key is `undefined`,
  // which the playtest bridge refuses as an observation that is not JSON-safe.
  const counts: Record<string, number> = {};
  for (const asset of assetNames) counts[asset] = 0;
  for (const cell of [
    ...pkg.buckets.flatMap((bucket) => bucket.cells),
    ...(pkg.later?.cells ?? []),
  ])
    for (const run of cell.runs) {
      const asset = propAssetOf(run.asset);
      counts[asset] = (counts[asset] ?? 0) + run.count;
    }
  return counts;
}

/** One bucket as the bake's manifest describes it: where its files are and what they hold. */
interface IPropBucketManifest {
  readonly bucket: string;
  readonly kind: IPropBucketPackage["kind"];
  readonly extent: IPropBucketPackage["extent"];
  readonly cells: IPropBucketPackage["cells"];
  readonly placements: string;
  readonly reach: string;
  readonly ids: string;
  readonly later?: boolean;
}

/**
 * The baked prop package of one world, fetched as the bake wrote it. The buckets the bake marked
 * `later` stay on the server until `later.load()` asks for them: no spawn view draws them.
 *
 * The files are the bake's output, not the game's: the manifest names one container, one reach array
 * and one placement-ID list per streamed world, and nothing here derives a placement.
 *
 * @requires npm i -D @threenative/terrain
 * @situation load the prop containers a bake wrote for one world
 * @example const props = await loadPropPackage(assets, "forest");
 */
export async function loadPropPackage(
  assets: Pick<IAssetLoader, "resolve">,
  world: string,
): Promise<IPropPackage> {
  const listing = (await (
    await fetchBakedFile(assets, `world/${world}.props.json`, "prop package")
  ).json()) as { version: 1; cellSize: number; buckets: IPropBucketManifest[] };
  if (listing.version !== 1)
    throw new Error(`Unsupported prop package: ${String(listing.version)}`);
  const load = (buckets: readonly IPropBucketManifest[]): Promise<IPropBucketPackage[]> =>
    Promise.all(
      buckets.map(async (bucket) => {
        const [records, reach, ids] = await Promise.all([
          fetchBakedFile(assets, `world/${bucket.placements}`, "prop records"),
          fetchBakedFile(assets, `world/${bucket.reach}`, "prop reach"),
          fetchBakedFile(assets, `world/${bucket.ids}`, "prop placement IDs"),
        ]);
        return {
          bucket: bucket.bucket,
          cells: bucket.cells,
          extent: bucket.extent,
          ids: (await ids.json()) as string[],
          kind: bucket.kind,
          ...(bucket.later ? { later: true } : {}),
          placements: new Uint8Array(await records.arrayBuffer()),
          reach: new Float32Array(await reach.arrayBuffer()),
        };
      }),
    );
  const later = listing.buckets.filter((bucket) => bucket.later);
  return {
    buckets: await load(listing.buckets.filter((bucket) => !bucket.later)),
    cellSize: listing.cellSize,
    ...(later.length === 0
      ? {}
      : { later: { cells: later.flatMap((bucket) => bucket.cells), load: () => load(later) } }),
  };
}

/**
 * The canopy weight the ground shader reads, painted from the placements the bake drew.
 *
 * @requires npm i -D @threenative/terrain
 * @situation load the canopy map a streamed world's ground shades with
 * @example const canopy = await loadCanopy(assets, "forest");
 */
export async function loadCanopy(
  assets: Pick<IAssetLoader, "resolve">,
  world: string,
): Promise<Float32Array> {
  const response = await fetchBakedFile(assets, `world/${world}.canopy.bin`, "canopy map");
  return new Float32Array(await response.arrayBuffer());
}

/**
 * The share of the sky each terrain vertex sees past the relief, as `skyVisibility` baked it.
 *
 * @requires npm i -D @threenative/terrain
 * @situation load the sky-visibility map a streamed world's ground shades with
 * @example const sky = await loadSky(assets, "forest");
 */
export async function loadSky(
  assets: Pick<IAssetLoader, "resolve">,
  world: string,
): Promise<Float32Array> {
  const response = await fetchBakedFile(assets, `world/${world}.sky.bin`, "sky visibility map");
  return Float32Array.from(new Uint8Array(await response.arrayBuffer()), (byte) => byte / 255);
}

/** A placement's drawn parts, and the one that stands on the ground: a trunk or a stone, else the first. */
function standingParts(options: IPropWorldOptions, placement: IPlacement) {
  const variant = `${placement.asset}:${options.variantOf(placement)}`;
  const chosen = options.parts.get(variant);
  const foot = chosen?.find((part) => part.role === "bark" || part.role === "stone") ?? chosen?.[0];
  if (!chosen || !foot) throw new Error(`Prop asset '${variant}' has no parts`);
  return { chosen, foot };
}

/**
 * Load the prop worlds, pose every record on the ground, and hand each bucket to `WorldCells`.
 *
 * The passes are short and yield between slices, because the whole point of streaming is that the
 * first frame does not wait for 200 000 records: the records are decoded and grounded in slices, and
 * each bucket loads as its own world.
 *
 * @requires npm i -D @threenative/terrain
 * @situation stream a world's baked prop containers and its live placements through WorldCells
 * @constraint the variant, reach, bucket, LOD and gate rows are the game's; the package only applies
 * @example const props = await streamProps({ package: propPackage, groundAt, parts, materials, surface,
 *   follow, size, whileCurrent, variantOf, reachOf, bucketOf, lodOf, ...options });
 */
export async function streamProps(options: IPropWorldOptions) {
  if (!options.whileCurrent()) return undefined;
  let compileSlices = 0;
  const worlds: WorldCells[] = [];
  const cutouts = new Map<Material, Material>();
  const warmed = new Set<WorldCells>();
  let phase: IPropPreparationProgress["phase"] = "grounding";
  let currentBucket = "";
  function progress(added: number, total: number): void {
    options.onProgress?.({
      bucket: currentBucket,
      phase,
      added,
      total,
      worlds,
      get prewarmedWorlds() {
        return warmed.size;
      },
    });
  }
  function startPhase(next: IPropPreparationProgress["phase"], bucket = "", total = 0): void {
    phase = next;
    currentBucket = bucket;
    progress(0, total);
  }
  async function compile<T>(items: Iterable<T>, visit: (item: T) => void): Promise<boolean> {
    const report = await addInSlices(items, visit, {
      while: options.whileCurrent,
      onProgress: ({ added, total }) => progress(added, total),
    });
    compileSlices += report.slices;
    // Separate short dependent passes too: their combined work must not become one host task.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return !report.stopped && options.whileCurrent();
  }
  // The containers the run streams: the baked buckets it keeps, then the caller's live placements
  // compiled through the package. A live placement the bake already wrote is dropped, so a bake
  // that gains the far field needs no change here. The bake wins on a placement, not on a
  // container: the meadow a view plants off the square streams beside the bake's own `local:false`
  // container, which holds the square's scatter and nothing of that meadow.
  const keep = (bucket: IPropBucketPackage): boolean => options.buckets?.(bucket) ?? true;
  const plans = [...(options.package?.buckets ?? [])].filter(keep);
  const decoded = plans.map(recordsOf);
  let live: Array<{ plan: IPropBucketPackage; records: IRecord[] }> = [];
  const placements = options.placements ?? [];
  if (placements.length > 0) {
    const baked = bakedIds(plans);
    const seeds = variantSeeds(decoded.flat(), options, options.package?.later?.cells);
    const entries = liveEntries(
      placements.filter((placement) => !baked.has(placement.id)),
      seeds,
      options,
    );
    const compiled = compilePropBuckets(
      entries.map((entry) => ({ ...entry, placement: withAuthoredPose(entry.placement) })),
      {
        cellSize: options.package?.cellSize ?? PROP_CELL_SIZE,
        bounds: {
          minX: -options.size / 2,
          minZ: -options.size / 2,
          sizeX: options.size,
          sizeZ: options.size,
        },
      },
    );
    // The container's records carry one uniform scale, so the source placement is what the pose
    // reads: an edited placement draws the shape its own transform names.
    const source = new Map(entries.map((entry) => [entry.placement.id, entry.placement]));
    live = compiled.buckets.map((plan) => ({
      plan,
      records: recordsOf(plan).map((record) => ({
        ...record,
        placement: source.get(record.placement.id) ?? record.placement,
      })),
    }));
  }
  const byId = new Map<string, IPropInstance>();
  const cellSize = options.package?.cellSize ?? PROP_CELL_SIZE;
  const assets = options.assets ?? createAssetLoader();
  // Grounds a set of buckets and loads each as its own world. False once the scene is gone.
  async function stage(
    buckets: readonly { plan: IPropBucketPackage; records: readonly IRecord[] }[],
  ): Promise<boolean> {
    const before = worlds.length;
    // Only this call's worlds: a later bucket that fails must not take the player's forest with it.
    const abandon = (): false => {
      for (const world of worlds.splice(before)) world.dispose();
      return false;
    };
    const total = buckets.reduce((sum, bucket) => sum + bucket.records.length, 0);

    // Pack each pose in record order before reusing the decomposition scratch.
    const grouped = new Map(
      buckets.map(
        ({ plan, records }) =>
          [
            plan,
            {
              list: [] as IGroundedRecord[],
              placements: new Float32Array(records.length * 8),
            },
          ] as const,
      ),
    );
    const position = new Vector3();
    const quaternion = new Quaternion();
    const scale = new Vector3();
    const shapes = new Map<string, { parts: readonly IPropPart[]; ratio: Vector3 }>();
    startPhase("grounding", "", total);
    const report = await addInSlices(
      buckets.flatMap((bucket) =>
        bucket.records.map((record) => ({ bucket: bucket.plan, record })),
      ),
      ({ bucket, record }) => {
        const { chosen, foot } = standingParts(options, record.placement);
        // A record's own pose is the authored one, which the bake stored; a live placement the editor
        // edited carries its transform, and the pose steps that burial owns run on the authored one.
        const pose = preparePose(
          foot.geometry,
          options.materials[foot.role] ?? options.surface,
          record.placement,
          record.placement.transform,
          options.groundAt,
          options.groundRules,
          { quaternion: record.quaternion },
        );
        pose.matrix.decompose(position, quaternion, scale);
        const scalar = scale.x === 0 ? 1 : scale.x;
        // The container names one model per shape; the variant's own parts are what draw it.
        const key = record.key;
        if (!shapes.has(key))
          shapes.set(key, { parts: chosen, ratio: new Vector3().fromArray(propRatio(key)) });
        const group = grouped.get(bucket);
        if (!group) throw new Error(`Prop bucket '${bucket.bucket}' was not planned`);
        const offset = group.list.length * 8;
        position.toArray(group.placements, offset);
        quaternion.toArray(group.placements, offset + 3);
        group.placements[offset + 7] = scalar;
        group.list.push({
          key,
          placement: record.placement,
          reach: record.reach,
          y: position.y,
          scale: scalar,
        });
        byId.set(record.placement.id, {
          ...pose,
          pose: pose.matrix,
          placement: record.placement,
          geometry: foot.geometry,
          material: foot.material ?? options.materials[foot.role] ?? options.surface,
        });
      },
      {
        while: options.whileCurrent,
        onProgress: ({ added, total: count }) => progress(added, count),
      },
    );
    if (report.stopped || !options.whileCurrent()) return false;
    const minGateScaleByVariant = gateScales(
      [...grouped.values()].flatMap(({ list }) => list),
      options,
    );

    try {
      for (const [plan, { list, placements }] of grouped) {
        if (!options.whileCurrent()) return abandon();
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        let maxReach = 0;
        startPhase("models", plan.bucket, list.length);
        const definitions: Record<string, IWorldAsset> = {};
        const models = new Map<string, Group>();
        if (
          !(await compile(list, (record) => {
            minY = Math.min(minY, record.y);
            maxY = Math.max(maxY, record.y);
            maxReach = Math.max(maxReach, record.reach);
            if (definitions[record.key]) return;
            const shape = shapes.get(record.key);
            if (!shape) throw new Error(`Missing shape '${record.key}'`);
            const levels = [...new Set(shape.parts.map((part) => part.level ?? 0))].sort(
              (a, b) => a - b,
            );
            // A far gate tree stands 55 m or more from any eye (`clear` around the vista): it draws
            // its coarsest cooked level until the impostor. Its full chain put 14 M triangles in the vista.
            const isFar = plan.kind === "far";
            const gate = record.key.startsWith(`${options.gateAsset}:`);
            const far = isFar && gate;
            const lods = (far ? [] : levels.slice(1)).map((level, i) => ({
              glb: `${record.key}/${level}.glb`,
              distance: options.lodOf(record.placement.asset)[i === 0 ? 0 : 1],
            }));
            const bounds = new Box3();
            for (const level of levels) {
              const group = new Group();
              for (const part of shape.parts.filter((part) => (part.level ?? 0) === level)) {
                const source = part.material ?? options.materials[part.role] ?? options.surface;
                const own = plan.later ? lateCutout(source, cutouts) : source;
                const mesh = new Mesh(
                  part.geometry,
                  options.standShade && gate
                    ? standMaterial(options, own, isFar ? undefined : options.shadowReach)
                    : own,
                );
                mesh.scale.copy(shape.ratio);
                group.add(mesh);
              }
              group.updateMatrixWorld(true);
              bounds.union(new Box3().setFromObject(group)); // engine-override: measure generated LOD bounds for the streamed manifest
              models.set(`${record.key}/${level}.glb`, group);
            }
            definitions[record.key] = {
              glb: `${record.key}/${far ? levels.at(-1) : 0}.glb`,
              ...(gate
                ? {
                    // The package rejects a terminal gate at or inside the last authored step.
                    impostorDistance: isFar
                      ? Math.max(
                          options.gateFarDistance,
                          (lods.at(-1)?.distance ?? 0) * (1 + Number.EPSILON),
                        )
                      : impostorDistanceForScale(
                          minGateScaleByVariant.get(
                            `${record.placement.asset}:${options.variantOf(record.placement)}`,
                          ) ?? record.scale,
                          lods.at(-1)?.distance ?? 0,
                          options.lodFar,
                        ),
                  }
                : {}),
              bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
              lods,
            };
          }))
        )
          return abandon();
        const manifest: IWorldPackage = {
          version: 1,
          extent: plan.extent,
          cellSize,
          assets: definitions,
          cells: [...plan.cells],
          placements: "placements.bin",
          terrain: {
            heightmap: "unused.u16",
            columns: plan.extent.sizeX / cellSize + 1,
            rows: plan.extent.sizeZ / cellSize + 1,
            spacing: cellSize,
            heightMin: minY,
            heightMax: maxY,
          },
        };
        const farInstances = list.reduce(
          (count, record) =>
            count + (definitions[record.key]?.impostorDistance === undefined ? 0 : 1),
          0,
        );
        // Two CPU-admitted levels need at most 16 bytes of published-range bounds per root.
        const rangeRoots = options.lodHysteresis > 0 ? list.length : 0;
        const ring = Number.isFinite(maxReach)
          ? Math.ceil(maxReach / manifest.cellSize) + 1
          : Math.ceil(
              (options.horizonDistance ?? Math.hypot(plan.extent.sizeX, plan.extent.sizeZ)) /
                manifest.cellSize,
            ) + 1;
        startPhase("world-load", plan.bucket, list.length);
        const world = await WorldCells.load({
          url: "world.json",
          assets,
          surface: options.surface,
          follow: options.follow,
          ring,
          // Models are already decoded; the reach ring includes a cell of admission headroom.
          // Predictive centring can otherwise evict visible placements after camera jumps.
          prefetchSeconds: 0,
          terrain: false,
          data: { manifest, placements: placements.buffer as ArrayBuffer },
          placementReach: plan.reach,
          gpuScene: false,
          bundles: options.bundles,
          onPublication: options.onPublication,
          // A whole-asset impostor is only authored for the gate asset. Other buckets retain their
          // authored scatter LODs without asking WorldCells to build a terminal atlas.
          impostors: farInstances > 0,
          adaptiveLod: false,
          preserveAuthoredParts: true,
          lodHysteresis: options.lodHysteresis,
          // A tree standing in a dithered distance band crawled under 4x MSAA as the player walked;
          // UE's temporal swap finishes each tree's change in half a second instead.
          lodTransition: "temporal",
          transparentScatter: "blend",
          admissionBudgetMs: 2 / Math.max(1, grouped.size),
          budgets: {
            residentCells: Math.max(1, plan.cells.length),
            instances: Math.max(1, list.length + farInstances),
            bytes: Math.max(
              32,
              placements.byteLength + rangeRoots * 16 + farInstances * (16 * 4 + 4),
            ),
          },
          shadows: {
            cast: options.shadowsOf(plan) && options.castShadows !== false,
            castLevels: 3,
            // Shadows keep the mid tree at every distance under the far band: a cached shadow page
            // redraws once a second and showed every near/mid swap since in one batch.
            minLevel: 1,
            receive: true,
            smallCasterMetres: 0.0001,
            invalidate: options.invalidateShadows,
          },
          loadModel: async (path) => {
            const model = models.get(path);
            if (!model) throw new Error(`Missing streamed model '${path}'`);
            return model;
          },
        });
        world.name = `strata-props:${plan.bucket}`;
        worlds.push(world);
        void world.prewarmed.then(() => warmed.add(world));
      }
      phase = "complete";
      currentBucket = "";
      progress(total, total);
    } catch (error) {
      abandon();
      throw error;
    }
    return true;
  }
  if (
    !(await stage([
      ...plans.map((plan, index) => ({ plan, records: decoded[index] as IRecord[] })),
      ...live,
    ]))
  )
    return undefined;
  let laterStarted = false;
  /**
   * Fetches, grounds and loads the buckets the spawn view cannot draw. Call it once, when the spawn
   * cells stand; behind the curtain its slices take idle time, in play the frame loop paces them.
   *
   * `cutouts` are the late worlds' own alpha-tested surfaces. A renderer puts the cutouts it warms up
   * on the coverage mask, and these arrive after it: where `renderer.alphaAntialiasing().applied`,
   * set their `alphaToCoverage` before the worlds join, or the two halves of one meadow differ. Resolves with the new worlds and what stands in them.
   */
  async function streamLater(): Promise<{
    readonly worlds: readonly WorldCells[];
    readonly instances: readonly IPropInstance[];
    readonly cutouts: readonly Material[];
  }> {
    const nothing = { cutouts: [], instances: [], worlds: [] };
    if (laterStarted || options.package?.later === undefined) return nothing;
    laterStarted = true;
    const before = worlds.length;
    const staged: { plan: IPropBucketPackage; records: IRecord[] }[] = [];
    for (const plan of (await options.package.later.load()).filter(keep)) {
      const read = recordReader(plan);
      const records: IRecord[] = [];
      if (!(await compile(plan.ids.keys(), (index) => records.push(read(index))))) return nothing;
      staged.push({ plan, records });
    }
    if (!(await stage(staged))) return nothing;
    return {
      cutouts: [...cutouts.values()],
      instances: staged.flatMap(({ records }) =>
        records.map(({ placement }) => byId.get(placement.id) as IPropInstance),
      ),
      worlds: worlds.slice(before),
    };
  }
  function stats() {
    return statsOf(worlds);
  }
  return {
    worlds,
    byId,
    stats,
    compileSlices,
    streamLater,
    readinessAt(camera: Camera) {
      const regions = worlds.map((world) => world.readinessAt(camera));
      const required = regions.reduce((n, r) => n + r.requiredCells, 0);
      const loaded = regions.reduce((n, r) => n + r.loadedCells, 0);
      return {
        required,
        loaded,
        failures: regions.reduce((n, r) => n + r.failures, 0),
        ready:
          warmed.size === worlds.length &&
          regions.every((r) => r.ready) &&
          worlds.every((world) => {
            const state = world.stats();
            return state.impostor.pending === 0 && state.pendingPrewarm === 0;
          }),
      };
    },
    get ready() {
      const s = stats();
      return (
        warmed.size === worlds.length &&
        s.loadsInFlight === 0 &&
        s.loadsQueued === 0 &&
        s.admissionBacklog === 0 &&
        s.pendingPrewarm === 0 &&
        s.impostor.pending === 0 &&
        s.failures === 0
      );
    },
    get meshes() {
      const meshes: InstancedMesh[] = [];
      for (const world of worlds)
        world.traverse((node) => {
          if (node instanceof InstancedMesh && node.layers.isEnabled(0) && node.visible)
            meshes.push(node);
        });
      return meshes;
    },
    dispose() {
      for (const world of worlds) world.dispose();
      for (const cutout of cutouts.values()) cutout.dispose();
      byId.clear();
    },
  };
}
