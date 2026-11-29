import { Scene, type SceneFrame, afterPhysics, getPlatform, isMobile } from "@threenative/core";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import type { IPhysicsContext } from "@threenative/physics";
import { type PerspectiveCamera, Vector2, Vector3 } from "three";
import type { GameCtx, IMannequin } from "../entities/Fighter.js";
import { DEATH_SECONDS, MAX_BREATH, MAX_HEALTH, Player } from "../entities/Player.js";
import { Prowler } from "../entities/Prowler.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { createFollowCamera } from "../render/camera.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import { createVoxelMesh } from "../render/voxelMesh.js";
import type { GameState } from "../state.js";
import { Clock, START_TIME, isNight, sunlight } from "../systems/clock.js";
import { CraftMenu } from "../systems/craft.js";
import { Interaction } from "../systems/interaction.js";
import { MAIN_SLOTS, Pack } from "../systems/inventory.js";
import { type ItemName, PUNCH_DAMAGE, PUNCH_INTERVAL, TOOLS } from "../world/items.js";
import { GROUND, HALF, SIZE_X, SIZE_Z, VoxelWorld, buildTerrain } from "../world/voxels.js";
import { type IStationEnv, STATIONS, UNDER_PLAYTEST } from "./stations.js";

/** How long a HUD message stays up, seconds. */
const MESSAGE_TIME = 2.5;
/** The run starts here: the middle of the plain. */
const SPAWN = new Vector3(0.5, GROUND, 0.5);
/**
 * Hostile spawns while it is night: the cap, the spacing and the distance from the player are
 * `kit tuning`, because no card grounds a spawn rule (see `entities/Prowler.ts`).
 */
const MAX_PROWLERS = 3;
const SPAWN_FIRST = 1;
const SPAWN_EVERY = 3;
const SPAWN_MIN = 9;
const SPAWN_MAX = 14;
/** A fallen prowler stays this long, then goes. */
const LINGER = 1.5;
/** A punch reaches 4 nodes like a dig (luanti `dig-progress-and-reach`, tool.cpp:497) and lands inside this half angle (kit tuning). */
const PUNCH_REACH = 4;
const PUNCH_HALF_ANGLE = Math.PI / 4;
const PITCH_STEP = Math.PI / 12;

function round(value: number, scale = 100): number {
  return Math.round(value * scale) / scale;
}

const _eye = new Vector3();
const _dir = new Vector3();
const _move = new Vector2();

/** The pack as a flat string: `name:count` per slot, a tool as `name:1:wear`. */
function packString(pack: Pack): string {
  return pack.slots
    .map((stack) =>
      stack === undefined
        ? ""
        : TOOLS[stack.name] === undefined
          ? `${stack.name}:${stack.count}`
          : `${stack.name}:1:${stack.wear}`,
    )
    .join(",");
}

export class Play extends Scene<GameState, IPhysicsContext> {
  static override readonly initialState: GameState = {
    paused: false,
    uiReady: false,
    phase: "playing",
    health: MAX_HEALTH,
    maxHealth: MAX_HEALTH,
    breath: MAX_BREATH,
    air: "ground",
    dead: 0,
    deaths: 0,
    hurtBy: "",
    fallDamage: 0,
    pack: "",
    slot: 0,
    held: "",
    packSlots: 0,
    aim: "",
    digProgress: 0,
    digTime: 0,
    digs: 0,
    placed: 0,
    refusal: "",
    craftOpen: 0,
    grid: ",,,,,,,,",
    gridCursor: 0,
    craftResult: "",
    crafted: 0,
    clock: START_TIME,
    day: 1,
    night: 0,
    sunlight: 1,
    hostiles: 0,
    spawned: 0,
    kills: 0,
    hitsTaken: 0,
    prompt: "",
    message: "",
    playerX: SPAWN.x,
    playerY: GROUND,
    playerZ: SPAWN.z,
    runTime: 0,
  };

  #mannequin: IMannequin | undefined;
  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    // One rig for everyone: the player and the prowler are the combat mannequin (Quaternius'
    // Universal Animation Library, CC0), dressed apart by a material swap.
    this.#mannequin = await ctx.assets.model<IMannequin>("mannequin-combat.glb");
    primeCloudTextures(await ctx.assets.memo("clouds", () => cloudTextures()));
    setupSky(ctx.scene, ctx.renderer.softwareAdapter !== undefined);
    this.#environmentSample = await sampleEnvironment(ctx.renderer.raw, ctx.scene, {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    });
  }

  override enter(ctx: GameCtx): SceneFrame<GameState, IPhysicsContext> {
    const mannequin = this.#mannequin;
    if (mannequin === undefined)
      throw new Error("Play.enter ran before load() loaded mannequin-combat.glb.");
    const camera = ctx.camera as PerspectiveCamera;
    setupSky(ctx.scene, ctx.renderer.softwareAdapter !== undefined);
    const lighting = setupLighting(
      ctx.scene,
      ctx.renderer.raw as Parameters<typeof setupLighting>[1],
      isMobile(),
    );
    const materialEnvironment = {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    };
    let materialTier: QualityTier = "low";
    this.#post = setupPost(ctx.renderer, ctx.scene, camera, {
      onTierChanged: (tier) => {
        materialTier = tier;
        this.#materialLighting?.setEnabled(materialLightingEnabled(tier, materialEnvironment));
      },
      godraysLight: lighting.key,
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
      gpuClass: ctx.renderer.gpuClass?.class,
    });
    const loading = createLoadingScreen(ctx);
    ctx.add(camera);
    const cameraRig = createFollowCamera(camera);
    ctx.viewport.resize();

    // The world: blocks as cells, drawn as one instanced mesh per kind.
    const world = new VoxelWorld();
    buildTerrain(world);
    const voxels = createVoxelMesh(world);
    ctx.add(voxels.root);
    voxels.sync();

    const pack = new Pack();
    const craft = new CraftMenu();
    const clock = new Clock();
    const interaction = new Interaction(world, pack, HALF);
    const player = ctx.entities.add("player", new Player(ctx, mannequin, SPAWN));
    const prowlers = new Map<string, Prowler>();
    let prowlerId = 0;
    let slot = 0;
    let spawned = 0;
    let kills = 0;
    let hitsTaken = 0;
    let deaths = 0;
    let won = false;
    let message = "";
    let messageTimer = 0;
    let runTime = 0;
    let spawnTimer = SPAWN_FIRST;
    let punchTimer = 0;
    let rng = 1999;
    const random = (): number => {
      rng = (rng * 16807) % 2147483647;
      return rng / 2147483647;
    };
    const say = (text: string): void => {
      message = text;
      messageTimer = MESSAGE_TIME;
    };

    const spawnProwler = (at: Vector3): Prowler => {
      prowlerId += 1;
      const prowler = ctx.entities.add(`prowler-${prowlerId}`, new Prowler(ctx, mannequin, at));
      prowlers.set(`prowler-${prowlerId}`, prowler);
      spawned += 1;
      emitPlaytestEvent({ entity: "prowler", name: "spawn" });
      return prowler;
    };
    /** A free column on the plain, 9 to 14 m from the player, standing on the top block. */
    const spawnSpot = (): Vector3 | undefined => {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const angle = random() * Math.PI * 2;
        const range = SPAWN_MIN + random() * (SPAWN_MAX - SPAWN_MIN);
        const x = player.body.x + Math.cos(angle) * range;
        const z = player.body.z + Math.sin(angle) * range;
        const i = Math.floor(x + HALF);
        const k = Math.floor(z + HALF);
        if (i < 1 || i >= SIZE_X - 1 || k < 1 || k >= SIZE_Z - 1) continue;
        if (world.kindAt(x, world.topY(i, k) - 0.5, z) === "pool") continue;
        return new Vector3(x, world.topY(i, k), z);
      }
      return undefined;
    };

    cameraRig.snap(_eye.set(SPAWN.x, SPAWN.y, SPAWN.z));
    const feet = new Vector3();
    afterPhysics(ctx, (dt) => {
      cameraRig.follow(feet.set(player.body.x, player.body.y, player.body.z), dt);
    });

    this.#materialLighting = ctx.entities.add(
      "material-lighting",
      createMaterialLighting(ctx.scene, ctx.camera, lighting.key, {
        ...materialEnvironment,
        enabled: materialLightingEnabled(materialTier, materialEnvironment),
      }),
    );
    if (this.#environmentSample !== undefined) {
      const sample = this.#environmentSample;
      this.#materialLighting.setEnvironmentMeasurement(
        sample.measurement,
        sample.source,
        sample.intensity,
        sample,
      );
    }
    // The day-night clock scales the light, not the sun's place: the sun, the sky light and the
    // sky itself dim together to the night ratio (daynightratio.h:18), so a bake never reruns.
    const baseSun = lighting.key.intensity;
    const baseEnvironment = ctx.scene.environmentIntensity;
    const baseBackground = ctx.scene.backgroundIntensity;

    const station: IStationEnv = {
      clock,
      pack,
      pauseSpawns: (seconds) => {
        spawnTimer = seconds;
      },
      player,
      say,
      setSlot: (value) => {
        slot = value;
      },
      spawnProwler,
      world,
    };
    const frame: Partial<GameState> = {};

    return (frameCtx, dt) => {
      loading.update();
      const input = frameCtx.input;
      if (input.justPressed("restart")) {
        void frameCtx.goto("play");
        return;
      }
      runTime += dt;
      for (const [name, run] of UNDER_PLAYTEST ? Object.entries(STATIONS) : []) {
        if (!input.justPressed(name) || player.dead) continue;
        run(station);
        emitPlaytestEvent({ entity: "player", name });
      }

      // Pack selection and aim.
      if (input.justPressed("slotNext")) slot = (slot + 1) % MAIN_SLOTS;
      if (input.justPressed("slotPrev")) slot = (slot + MAIN_SLOTS - 1) % MAIN_SLOTS;
      if (input.justPressed("lookUp"))
        player.pitch = Math.min((60 * Math.PI) / 180, player.pitch + PITCH_STEP);
      if (input.justPressed("lookDown"))
        player.pitch = Math.max(-Math.PI / 2, player.pitch - PITCH_STEP);

      // The craft menu: the body stands still, the cursor walks the grid.
      if (input.justPressed("craftMenu") && !player.dead) {
        if (craft.open) craft.close(pack);
        else craft.open = true;
      }
      if (player.dead && craft.open) craft.close(pack);
      if (craft.open) {
        if (input.justPressed("cursorLeft")) craft.move(-1, 0);
        if (input.justPressed("cursorRight")) craft.move(1, 0);
        if (input.justPressed("cursorUp")) craft.move(0, -1);
        if (input.justPressed("cursorDown")) craft.move(0, 1);
        if (input.justPressed("interact")) craft.toggle(pack, slot);
        if (input.justPressed("craftTake")) {
          const result = craft.result();
          if (craft.craft(pack)) {
            player.play("craft", { fade: 0.08, hold: 0.6, fit: true });
            say(`Made ${result?.count ?? 0} ${result?.output ?? ""}`);
            emitPlaytestEvent({ entity: "player", name: "craft", item: result?.output ?? "" });
          } else if (result !== undefined) say("Pack full");
        }
      }

      // Dig, place, punch.
      const digHeld = input.pressed("dig") && !craft.open && !player.dead;
      const placeHeld = input.pressed("place") && !craft.open && !player.dead;
      player.eye(_eye);
      player.aim(_dir);
      // A prowler in front and within reach takes the dig key as a punch.
      let punchTarget: Prowler | undefined;
      let nearest = PUNCH_REACH;
      for (const prowler of prowlers.values()) {
        if (prowler.down) continue;
        const dx = prowler.body.x - player.body.x;
        const dz = prowler.body.z - player.body.z;
        const range = Math.hypot(dx, dz);
        const heading = Math.atan2(dx, dz) - player.figure.rotation.y;
        const turn = Math.abs(Math.atan2(Math.sin(heading), Math.cos(heading)));
        if (range <= nearest && turn <= PUNCH_HALF_ANGLE) {
          nearest = range;
          punchTarget = prowler;
        }
      }
      punchTimer = Math.max(0, punchTimer - dt);
      let punching = false;
      if (digHeld && punchTarget !== undefined) {
        punching = true;
        if (punchTimer === 0) {
          // Hand punch: 1 hit point a full punch, every 0.9 s (hand-dig-times, tools.lua:11,18).
          punchTimer = PUNCH_INTERVAL;
          player.play("punch", { fade: 0.06, hold: 0.5, fit: true });
          if (punchTarget.takeHit(PUNCH_DAMAGE)) {
            kills += 1;
            say("Prowler down");
            emitPlaytestEvent({ entity: "prowler", name: "down" });
          } else emitPlaytestEvent({ entity: "prowler", name: "punched" });
        }
      }
      interaction.update(
        dt,
        { dx: _dir.x, dy: _dir.y, dz: _dir.z, ox: _eye.x, oy: _eye.y, oz: _eye.z },
        { dig: digHeld && !punching, place: placeHeld, slot },
        player.body,
        {
          broke: (tool: ItemName) => say(`${tool} broke`),
          dug: (kind) => {
            player.play("dig", { fade: 0.06, hold: 0.5, fit: true });
            emitPlaytestEvent({ entity: "player", name: "dug", kind });
          },
          placed: (kind) => {
            player.play("place", { fade: 0.06, hold: 0.4, fit: true });
            emitPlaytestEvent({ entity: "player", name: "placed", kind });
          },
        },
      );
      if (
        digHeld &&
        interaction.target !== undefined &&
        !punching &&
        player.busy === false &&
        Number.isFinite(interaction.digTime)
      )
        player.play("dig", { fade: 0.1, hold: 0.6, fit: true });
      if (interaction.refusal === "no tool") say("Cannot dig that with this tool");
      if (interaction.refusal === "pack full") say("Pack full");
      if (!won && pack.count("ore") > 0) {
        won = true;
        say("Ore found");
        emitPlaytestEvent({ entity: "player", name: "won" });
      }

      // The body.
      const moveVector = _move.copy(input.vector("move"));
      const wasAlive = !player.dead;
      player.update(dt, world, {
        frozen: craft.open || digHeld || placeHeld,
        jumpHeld: input.pressed("jump"),
        jumpPressed: input.justPressed("jump"),
        move: moveVector,
      });
      // The clock, and the night's hostiles.
      clock.advance(dt);
      const night = isNight(clock.time);
      const light = sunlight(clock.time);
      lighting.key.intensity = baseSun * light;
      frameCtx.scene.environmentIntensity = baseEnvironment * light;
      frameCtx.scene.backgroundIntensity = baseBackground * light;
      if (night) {
        spawnTimer -= dt;
        const alive = [...prowlers.values()].filter((prowler) => !prowler.down).length;
        if (spawnTimer <= 0 && !player.dead) {
          spawnTimer = SPAWN_EVERY;
          const at = alive < MAX_PROWLERS ? spawnSpot() : undefined;
          if (at !== undefined) spawnProwler(at);
        }
      } else spawnTimer = SPAWN_FIRST;
      const target = {
        dead: player.dead,
        x: player.body.x,
        y: player.body.y,
        z: player.body.z,
      };
      for (const [name, prowler] of prowlers) {
        if (!night) prowler.dawn();
        if (frameCtx.startup.compileSettled)
          prowler.update(dt, world, target, (damage) => {
            if (player.hurt(damage, "prowler")) {
              hitsTaken += 1;
              emitPlaytestEvent({ entity: "player", name: "hit", amount: damage });
            }
          });
        if (prowler.down && prowler.downTimer >= LINGER) {
          prowlers.delete(name);
          frameCtx.entities.remove(name);
        }
      }

      if (wasAlive && player.dead) {
        deaths += 1;
        say("Dead");
        emitPlaytestEvent({ entity: "player", name: "death", by: player.hurtBy });
      }
      if (player.dead && player.deathTimer >= DEATH_SECONDS) {
        player.respawn(SPAWN);
        emitPlaytestEvent({ entity: "player", name: "respawn" });
      }

      voxels.sync();
      voxels.aim(craft.open || player.dead ? undefined : interaction.target, interaction.crack);

      messageTimer = Math.max(0, messageTimer - dt);
      if (messageTimer === 0) message = "";
      const held = pack.slots[slot];
      const result = craft.result();
      frame.phase = won ? "won" : "playing";
      frame.health = player.health;
      frame.breath = player.breath;
      frame.air = player.air;
      frame.dead = player.dead ? 1 : 0;
      frame.deaths = deaths;
      frame.hurtBy = player.hurtBy;
      frame.fallDamage = player.fallDamage;
      frame.pack = packString(pack);
      frame.slot = slot;
      frame.held = held?.name ?? "";
      frame.packSlots = pack.used();
      frame.aim = interaction.target?.kind ?? "";
      frame.digProgress = round(interaction.crack);
      frame.digTime = Number.isFinite(interaction.digTime) ? round(interaction.digTime) : 0;
      frame.digs = interaction.digs;
      frame.placed = interaction.placed;
      frame.refusal = interaction.refusal;
      frame.craftOpen = craft.open ? 1 : 0;
      frame.grid = craft.grid.join(",");
      frame.gridCursor = craft.cursor;
      frame.craftResult = result === undefined ? "" : `${result.output}:${result.count}`;
      frame.crafted = craft.crafted;
      frame.clock = Math.round(clock.time);
      frame.day = clock.day;
      frame.night = night ? 1 : 0;
      frame.sunlight = round(light, 1000);
      frame.hostiles = [...prowlers.values()].filter((prowler) => !prowler.down).length;
      frame.spawned = spawned;
      frame.kills = kills;
      frame.hitsTaken = hitsTaken;
      frame.prompt = promptFor(interaction, craft.open, player.dead);
      frame.message = message;
      frame.playerX = round(player.body.x);
      frame.playerY = round(player.body.y);
      frame.playerZ = round(player.body.z);
      frame.runTime = round(runTime, 10);
      frameCtx.state.set(frame);
    };
  }

  override exit(): void {
    this.#materialLighting?.dispose();
    this.#materialLighting = undefined;
    this.#post?.dispose();
    this.#post = undefined;
    this.#environmentSample = undefined;
  }
}

/** The key hint for the block under the aim. */
function promptFor(interaction: Interaction, craftOpen: boolean, dead: boolean): string {
  if (dead || craftOpen || interaction.target === undefined) return "";
  const seconds = interaction.digTime;
  return Number.isFinite(seconds)
    ? `F  DIG ${interaction.target.kind.toUpperCase()}  ${seconds.toFixed(1)} s`
    : `${interaction.target.kind.toUpperCase()}  NEEDS A TOOL`;
}
