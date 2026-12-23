import { type IAssetLoader, addInSlices } from "@threenative/core";
import {
  type Heightfield,
  type HeightfieldCollar,
  type IShadowRegion,
  type WorldCells,
  surfaceSampler,
} from "@threenative/core/world";
import { ScatterColliders } from "@threenative/physics";
import type { ISpawnGate, ISpawnWitness } from "@threenative/terrain/starter";
import type { IRevealProbe } from "@threenative/terrain/starter";
import {
  Float32BufferAttribute,
  Mesh,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Vector3,
} from "three";
import { posesFor } from "./render/benchmark.js";
import type { IBiome, IWorldBiome, WorldName } from "./render/biomes.js";
import { desertDebris } from "./render/ground/debris.js";
import { HORIZON_WALK_BAND } from "./render/ground/horizon.js";
import { meadowCover } from "./render/ground/scatter.js";
import { type IBakedWorld, OPEN_MEADOW } from "./render/ground/terrain.js";
import {
  FAR_FOREST,
  FAR_FOREST_WORLDS,
  collarSampler,
  farForestPlacements,
} from "./render/props/farForest.js";
import { loadPack, loadSkyLight } from "./render/props/pack.js";
import { loadPreparedProps } from "./render/props/prepared.js";
import { createPropSurfaces } from "./render/props/propMaterials.js";
import type { IPropPreparationProgress } from "./render/props/propProgress.js";
import type { IScatter } from "./render/props/propWorld.js";
import { streamProps } from "./render/props/propWorld.js";
import {
  type IPropInstance,
  type PropGroundQuery,
  buildPropVariants,
  flatPropMaterials,
  variantFor,
} from "./render/props/props.js";
import { SHADOW_REACH } from "./render/sky/sky.js";
import { preparePropTextures } from "./render/texturePreparation.js";
import type { TerrainCtx } from "./sceneState.js";

/** The whole set of placements one world scatters, with the canopy weight painted from them. */
export type Scatter = IScatter;
/** The built prop variants, keyed by `asset:variant`. */
export type Variants = ReturnType<typeof buildPropVariants>;
/** The streamed worlds the meadow builds, once they have landed. */
type StreamedProps = Awaited<ReturnType<typeof streamProps>>;
/** One streamed world's spawn join: data and draws, reported separately. */
export type IPropJoins = Map<WorldCells, { data: string; prewarm: string }>;

export interface IMeadowOptions {
  readonly ctx: TerrainCtx;
  /** The forest's own asset loader (`forestAssets`): art and baked files under the kit's root. */
  readonly assets: IAssetLoader;
  readonly world: WorldName;
  readonly data: IBakedWorld;
  /** The biome row's look values: what the props are, and how they sit on the ground. */
  readonly look: IBiome;
  /** The measured elevations of the world this meadow draws. */
  readonly biome: IWorldBiome;
  readonly field: Heightfield;
  /** The drawn terrain mesh. */
  readonly mesh: Mesh | undefined;
  readonly collar: HeightfieldCollar | undefined;
  readonly scatter: Scatter | undefined;
  /** What {@link loadMeadowArt} started in the scene's `load`. */
  readonly art: IMeadowArt;
  readonly fallbackParts: Variants | undefined;
  /** Where the player starts in this world: the point every stream measures its spawn cells around. */
  readonly spawn: Vector3;
  /** PRD-790: the streamed ground's first tiles, drawn behind the curtain. */
  readonly groundReady?: Promise<void> | undefined;
  readonly gate: ISpawnGate;
  readonly reveal: IRevealProbe;
  readonly loading: { readonly finish: () => void };
  /** True once the scene tore this world down. */
  readonly released: () => boolean;
  /** Marks the scene released: nothing in this meadow may revive it after that. */
  readonly release: () => void;
  readonly invalidateShadows: (region?: IShadowRegion) => void;
}

/** The meadow's models, materials and textures, on their way since the scene's `load`. */
export type IMeadowArt = ReturnType<typeof loadMeadowArt>;

/**
 * Asks for every prop file at once, as soon as the world files are in. Asked for from the first
 * physics step instead, the link stood idle for 3 s of a 20 Mbit/s visit while the ground was built.
 */
export function loadMeadowArt(
  assets: IAssetLoader,
  world: WorldName,
  data: IBakedWorld,
  biome: IWorldBiome,
  scatter: Scatter,
  comparison: Parameters<typeof loadPack>[3],
) {
  const art = {
    pack: loadPack(assets, world, data, comparison, biome, scatter.canopy),
    prepared: loadPreparedProps(assets),
    surfaces: loadSkyLight(assets).then((sky) => createPropSurfaces(assets, data, biome, sky)),
  };
  // The build awaits these and reports a failure; until then a rejection is not unhandled.
  for (const part of Object.values(art)) part.catch(() => undefined);
  return art;
}

export interface IMeadow {
  /** Starts the build on the first physics step, once; undefined when there is nothing to build. */
  readonly start: () => Promise<void> | undefined;
  /** The streamed world, once it landed. */
  readonly props: StreamedProps | undefined;
  readonly colliders: ScatterColliders | undefined;
  /** One entry per streamed world's spawn join, for the frame report. */
  readonly joins: IPropJoins;
  readonly farForest: number;
  readonly preparedLodBaseSpread: number;
  readonly compressedTexturesPrepared: number;
  readonly preparedLevelsWithoutSolid: number;
  /** Where preparation stands, for the spawn failure report. */
  readonly witness: ISpawnWitness;
  /** Completed preparation work, so the loading screen cannot claim progress a stall did not make. */
  readonly progress: () => number;
  /** Advances the prop surface shaders by the scene's own clock. */
  readonly advance: (elapsed: number) => void;
}

/**
 * The meadow: every prop, rock and tree a world draws, and the water the bake carved into it.
 *
 * The build waits for the first physics step rather than `enter`, because both ways of asking the
 * world where the ground is need a world that has been stepped: the ray query walks the heightfield's
 * own triangles and the collider is not in the space until the solver runs. Asking in `enter`
 * returns "no ground here" for every prop on a perfectly solid hillside.
 */
export function createMeadow(options: IMeadowOptions): IMeadow {
  const {
    art,
    assets,
    biome,
    collar,
    ctx,
    data,
    fallbackParts,
    field,
    gate,
    groundReady,
    invalidateShadows,
    loading,
    look,
    mesh,
    release,
    released,
    reveal,
    scatter,
    spawn,
    world,
  } = options;
  // The gate's deadline, joins and its two settlements, under the names this build has always used.
  const { deadlineAt, fail: failSpawn, land, settle } = gate;
  const textureUploads = new AbortController();
  let propsStage = "waiting-for-physics";
  let preparation: IPropPreparationProgress | undefined;
  let buildStartedAt: number | undefined;
  let phaseStartedAt: number | undefined;
  let lastProgressAt: number | undefined;
  let completedPropsWork = 0;
  let props: StreamedProps | undefined;
  let propColliders: ScatterColliders | undefined;
  let laterColliders: ScatterColliders | undefined;
  let building = false;
  let surfaces: { advance: (elapsed: number) => void } | undefined;
  let buildProps: (() => Promise<void>) | undefined;
  // What the prepared files measured on load. Published rather than thrown on, because a number in
  // the run report says which level is off the ground and a stack trace does not.
  let preparedLodBaseSpread = 0;
  let compressedTexturesPrepared = 0;
  let preparedLevelsWithoutSolid = 0;
  let farForestCount = 0;
  /** One status record per streamed world's spawn join, for the frame report. */
  const spawnJoins: IPropJoins = new Map();

  {
    if (!mesh || !collar || !scatter || scatter.canopy.length !== data.resolution ** 2)
      throw new Error(`World ${world} placements do not match the terrain`);
    if (!fallbackParts) throw new Error(`World ${world} prop variants were not loaded`);
    mesh.geometry.setAttribute("canopy", new Float32BufferAttribute(scatter.canopy, 1));
    const fallbackSaplingHeight = look.saplingHeight ?? undefined;
    let propParts = fallbackParts;
    const flat = flatPropMaterials();
    ctx.entities.add("props-lifetime", {
      dispose: () => {
        release();
        textureUploads.abort(new Error("Strata scene released during texture preparation."));
        settle(new Error("Strata spawn cancelled"));
        loading.finish();
        flat.dispose();
        // Whatever is still on its way is disposed when it lands.
        for (const part of Object.values(art))
          part.then(
            (loaded) => loaded.dispose(),
            () => undefined,
          );
        props?.dispose();
        propColliders?.dispose();
        laterColliders?.dispose();
        for (const parts of propParts.values()) for (const part of parts) part.geometry.dispose();
      },
    });
    // Ground contact is a ray query against the drawn terrain and the terrain's collider, never the
    // bilinear sampler: a spruce floating a centimetre above the visible surface reads as a mistake
    // at exactly the distance a player spends most of their time at.
    mesh.updateMatrixWorld(true);
    mesh.geometry.computeBoundingBox();
    const top = mesh.geometry.boundingBox?.max.y ?? 0;
    // The surroundings rise above the square's top, so their collider ray starts above both.
    const ridges = mesh.getObjectByName("temperate-distant-ridges");
    if (ridges instanceof Mesh) ridges.geometry.computeBoundingBox();
    const rayTop =
      Math.max(top, ridges instanceof Mesh ? (ridges.geometry.boundingBox?.max.y ?? top) : top) + 2;
    // The horizon disables picking. Outside the upright field only the collider and collar can answer.
    const groundSample = surfaceSampler(
      field,
      mesh.matrixWorld,
      (x, z) =>
        ctx.raycast({
          direction: new Vector3(0, -1, 0),
          origin: new Vector3(x, top + 2, z),
          targets: [mesh],
        })?.point.y ?? null,
    );
    // Past the walk band's collider the drawn collar is the ground (`farForest.ts`).
    const collarGround = collarSampler(collar);
    const groundAt: PropGroundQuery = (placement, at) => {
      const [x, , z] = at;
      const visual = groundSample(x, z);
      // The collider ray only where the drawn ground has no answer: it cost 1.2 s of the forest load
      // when it ran for every one of 502,713 placements and its result was then discarded.
      const physical =
        visual === null
          ? ctx.physics.directSpaceState.intersectRay({
              collisionMask: 8,
              from: { x, y: rayTop, z },
              to: { x, y: -100, z },
            })
          : null;
      let height = visual ?? physical?.position.y ?? collarGround.at(x, z) ?? null;
      if (
        height !== null &&
        look.stoneSinkShare !== null &&
        ["boulder", "riverrock", "scree", "mountain", "volcanic", "reveal"].includes(
          placement.asset,
        )
      ) {
        const stone = propParts
          .get(`${placement.asset}:${variantFor(placement, placement.asset)}`)
          ?.find((part) => part.role === "stone")?.geometry;
        stone?.computeBoundingBox();
        const box = stone?.boundingBox;
        if (box) {
          // GroundSnap's single lowest point left the downhill footprint hanging on thin stones.
          const reach =
            Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * placement.scale * 0.5;
          for (const [dx, dz] of [
            [-reach, 0],
            [reach, 0],
            [0, -reach],
            [0, reach],
          ]) {
            const footX = x + (dx ?? 0);
            const footZ = z + (dz ?? 0);
            const foot = groundSample(footX, footZ);
            if (foot !== null) height = Math.min(height, foot);
          }
          height -= (box.max.y - box.min.y) * placement.scale * look.stoneSinkShare;
        }
      }
      const [originX, originY, originZ] = placement.position;
      // Past the square there is no Heightfield: an authored y there is its own offset.
      const resident = Math.abs(originX) <= data.size / 2 && Math.abs(originZ) <= data.size / 2;
      return {
        height,
        offset: resident ? originY - field.heightAt(originX, originZ) : originY,
      };
    };
    // The prepared art is on its way since `load` ({@link loadMeadowArt}), and the variants it fills are
    // not built again: a game with the licensed Landscape Pro models has the pack's own pines, shrubs and
    // photoscanned stone, a game without them has the procedural spruce, the procedural boulder and
    // the starter's own clumps, and neither waits on the other. Both loaders run together and fail
    // soft per file, so one missing species costs that species and nothing else. One load, because
    // `afterPhysics` runs every frame.
    buildProps = async (): Promise<void> => {
      // The capsule mesh named "player" (the body has no transform), looked up once, else the eye.
      let actor: Object3D | undefined;
      const followed = (): Vector3 => {
        actor ??= ctx.scene.getObjectByName("player");
        return actor?.position ?? ctx.camera.position;
      };
      buildStartedAt = performance.now();
      propsStage = "assets";
      const [prepared, pack] = await Promise.all([art.prepared, art.pack]);
      if (released()) return;
      preparedLodBaseSpread = prepared.lodBaseSpread;
      preparedLevelsWithoutSolid = prepared.levelsWithoutSolid;
      const parts = new Map([...prepared.parts, ...pack.parts]);
      // A look whose stones use both scans fills the otherwise primitive slot with the second.
      const dryStone = prepared.parts.get("boulder:1");
      if (look.stoneScans > 1 && dryStone && !pack.parts.has("boulder:0"))
        parts.set("boulder:0", dryStone);
      propParts = buildPropVariants(parts, fallbackSaplingHeight);
      propsStage = "surfaces";
      const built = await art.surfaces;
      surfaces = built;
      if (released()) return;
      propsStage = "textures";
      let preparedTextures = 0;
      await preparePropTextures(
        ctx.renderer,
        [
          ...[...propParts.values()].flatMap((parts) =>
            parts.flatMap((part) => (part.material ? [part.material] : [])),
          ),
          ...Object.values(built.materials),
        ],
        textureUploads.signal,
        (completed) => {
          completedPropsWork += completed - preparedTextures;
          preparedTextures = completed;
        },
        (completed) => {
          compressedTexturesPrepared = completed;
        },
      );
      if (released()) return;
      propsStage = "streaming";
      // A fixed view standing on the surroundings gets the meadow the bake cannot place there.
      const vista = OPEN_MEADOW ? posesFor(world, data.size).vista : undefined;
      // Spruce across the valley past the square; `?farForest=on` plants them.
      const vistaEye = posesFor(world, data.size).vista?.at;
      const far =
        FAR_FOREST_WORLDS.includes(world) && FAR_FOREST && ridges instanceof Mesh
          ? farForestPlacements({
              size: data.size,
              resolution: data.resolution,
              collar,
              world,
              treeline: biome.heightBands.treeline,
              rivers: data.rivers,
              lakes: data.lakes,
              clear: vistaEye ? [[vistaEye[0], vistaEye[1], 55]] : [],
              seaLevel: data.waterLevel,
            })
          : [];
      farForestCount = far.length;
      props = await streamProps({
        // The bake's containers, and only the view cover the game plants at load: the meadow the
        // camera stands in and the collar past the square, both compiled through the package.
        package: scatter.package,
        placements: [
          ...(vista
            ? meadowCover(
                { x: vista.at[0], z: vista.at[1] },
                { x: vista.look[0], z: vista.look[1] },
                data.size / 2,
                HORIZON_WALK_BAND - 12,
              ).filter(({ position: [x, , z] }) => {
                // A cooked coast's sea covers the ground past the square: no meadow under it.
                if (data.waterLevel === null) return true;
                const ground = groundSample(x, z) ?? collarGround.at(x, z);
                return ground === null || ground > data.waterLevel + 0.35;
              })
            : []),
          ...far,
          // The talus under the buttes and the stones and dead wood on the flats.
          ...desertDebris(data),
        ],
        groundAt,
        parts: propParts,
        materials: built.materials,
        assets,
        // The player, not the orbiting eye: turning the camera in place must not swap tree LODs.
        // A fixed view streams around its own eye, as UE grass follows the rendered view
        // (UE 5.8.3: Engine/Source/Runtime/Landscape/Private/LandscapeSubsystem.cpp:641);
        // `?meadow=off` keeps the player.
        follow: {
          get position() {
            return OPEN_MEADOW && ctx.state.getState().view !== "player"
              ? ctx.camera.position
              : followed();
          },
        },
        size: data.size,
        standShade: look.standShade,
        shadowReach: SHADOW_REACH,
        horizonDistance:
          ctx.camera instanceof PerspectiveCamera || ctx.camera instanceof OrthographicCamera
            ? ctx.camera.far
            : 5000,
        whileCurrent: () => !released(),
        onProgress: (progress) => {
          const progressedAt = performance.now();
          const previousPreparation = preparation;
          if (
            previousPreparation === undefined ||
            previousPreparation.phase !== progress.phase ||
            previousPreparation.bucket !== progress.bucket
          )
            phaseStartedAt = progressedAt;
          lastProgressAt = progressedAt;
          const previous =
            preparation?.phase === progress.phase && preparation.bucket === progress.bucket
              ? preparation.added
              : 0;
          completedPropsWork += Math.max(0, progress.added - previous);
          preparation = progress;
        },
        onPublication: (bounds) => reveal.publishedBatch(bounds),
        invalidateShadows: (region) => invalidateShadows(region),
      });
      if (!props) return;
      const streamed = props;
      if (released()) {
        streamed.dispose();
        return;
      }
      // ctx.add registers render-cadence processing. Never manually update these worlds.
      for (const stream of streamed.worlds) ctx.add(stream);
      // Rocks and trunks are solid: the stone or bark part each placement is grounded by, with a body
      // near the player. Leaves, needles, grass and flowers have no such part and stay open.
      // Layer 16 holds prop bodies alone, for the overlap measure.
      const solidOf = ({ placement, pose }: IPropInstance) => {
        const solid = propParts
          .get(`${placement.asset}:${variantFor(placement, placement.asset)}`)
          ?.find((part) => part.role === "bark" || part.role === "stone");
        return solid ? [{ geometry: solid.geometry, matrix: pose }] : [];
      };
      const collide = (instances: ReturnType<typeof solidOf>) =>
        new ScatterColliders({
          physics: ctx.physics,
          follow: {
            get position() {
              return followed();
            },
          },
          collisionLayer: 4 | 16,
          instances,
        });
      propColliders = collide([...streamed.byId.values()].flatMap(solidOf));
      // Prewarm borrows actual world draws only after registration. Grounding and package preparation
      // have no attached stream to prewarm and keep the opaque curtain's draw gate.
      ctx.canvasLayer.keepWorldRendering = true;
      propsStage = "attached";
      // Armed once, after the streams attach: the fixed spawn data join plus each draw join, bounded
      // by the deadline taken at scene entry. `WorldCells.whenSpawnReady` owns the data authority and
      // each streamed world's `prewarmed` owns the draw.
      const remaining = deadlineAt - performance.now();
      if (remaining <= 0) {
        failSpawn("Strata spawn admission exceeded 120000 ms");
      } else {
        const joins = streamed.worlds.map((stream) => {
          const status = { data: "pending", prewarm: "pending" };
          spawnJoins.set(stream, status);
          const ready = stream.whenSpawnReady(spawn, 60, remaining);
          // Observe settlement without replacing the promises the spawn join awaits.
          void ready.then(
            () => {
              status.data = "resolved";
            },
            () => {
              status.data = "rejected";
            },
          );
          void stream.prewarmed.then(
            () => {
              status.prewarm = "resolved";
            },
            () => {
              status.prewarm = "rejected";
            },
          );
          return { ready, stream };
        });
        // Every streamed world joins its draw gate: the engine settles it for a world that holds no
        // cell here and so has nothing to prewarm, which is the meadow a fixed view plants streams
        // in when the view reaches it.
        void Promise.all([
          Promise.all(joins.map((join) => join.ready)),
          ...joins.map((join) => join.stream.prewarmed),
          groundReady,
        ]).then(
          ([regions]) => {
            land({
              loadedCells: regions.reduce((sum, region) => sum + region.loadedCells, 0),
              requiredCells: regions.reduce((sum, region) => sum + region.requiredCells, 0),
            });
          },
          (reason) => failSpawn(reason),
        );
        // The scatter no spawn view draws is prepared behind the curtain, once the spawn's own cells
        // stand: there it takes a second of idle time, and a slow machine that did it one slice per
        // visible frame left the ground bare for 40 s. It joins the scene after the reveal, drawn
        // first and solid second.
        void Promise.all([
          Promise.all(joins.map((join) => join.ready)).then(() => streamed.streamLater()),
          ctx.startup.whenReady(),
        ])
          .then(async ([later]) => {
            if (released()) return;
            // The renderer softened the cutout edges it warmed up; the late half of a meadow matches.
            if (ctx.renderer.alphaAntialiasing?.().applied)
              for (const cutout of later.cutouts) cutout.alphaToCoverage = true;
            for (const stream of later.worlds) ctx.add(stream);
            const solids: ReturnType<typeof solidOf> = [];
            await addInSlices(later.instances, (instance) => solids.push(...solidOf(instance)));
            if (!released()) laterColliders = collide(solids);
          })
          .catch((error) => console.warn(`TN_LATER_PROPS_FAILED: ${String(error)}`));
      }

      ctx.entities.add("props", {
        object: streamed.worlds[0],
        debug: () => ({
          reveal: reveal.readout(),
          streaming: props?.stats(),
          colliders: propColliders?.stats(),
          boulders: scatter.counts.boulder,
          bushes: scatter.counts.bush,
          ferns: scatter.counts.fern,
          draws: props?.meshes.length ?? 0,
          grass: scatter.counts.grass,
          poppies: scatter.counts.poppy,
          saplings: scatter.counts.sapling,
          scrub: scatter.counts.scrub,
          spruces: scatter.counts.spruce,
          totalInstances: props?.meshes.reduce((sum, draw) => sum + draw.count, 0) ?? 0,
          triangles:
            props?.meshes.reduce(
              (sum, draw) => sum + (draw.count * (draw.geometry.index?.count ?? 0)) / 3,
              0,
            ) ?? 0,
        }),
      });
    };
  }

  return {
    /** The build starts once, from the first physics step, and returns its own work. */
    start: (): Promise<void> | undefined => {
      if (buildProps === undefined || props !== undefined || building) return undefined;
      building = true;
      return buildProps();
    },
    advance: (elapsed: number): void => {
      surfaces?.advance(elapsed);
    },
    progress: () =>
      completedPropsWork +
      (preparation?.prewarmedWorlds ?? 0) +
      (props?.worlds.reduce((sum, stream) => {
        const stats = stream.stats();
        return sum + stats.admissionCompletedUnits + stats.prewarmMinted;
      }, 0) ?? 0),
    get colliders(): ScatterColliders | undefined {
      return propColliders;
    },
    get compressedTexturesPrepared(): number {
      return compressedTexturesPrepared;
    },
    get farForest(): number {
      return farForestCount;
    },
    joins: spawnJoins,
    get preparedLevelsWithoutSolid(): number {
      return preparedLevelsWithoutSolid;
    },
    get preparedLodBaseSpread(): number {
      return preparedLodBaseSpread;
    },
    get props(): StreamedProps | undefined {
      return props;
    },
    get witness(): ISpawnWitness {
      return {
        added: preparation?.added ?? null,
        bucket: preparation?.bucket ?? null,
        buildStartedAt,
        lastProgressAt,
        phase: preparation?.phase,
        phaseStartedAt,
        stage: propsStage,
        total: preparation?.total ?? null,
      };
    },
  };
}
