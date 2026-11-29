import {
  Scene,
  type SceneFrame,
  afterPhysics,
  getPlatform,
  isMobile,
  isTouchscreenAvailable,
} from "@threenative/core";
import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import type { IPhysicsContext } from "@threenative/physics";
import { type Group, Mesh, type PerspectiveCamera, Vector3 } from "three";
import type { GameCtx, IMannequin } from "../entities/Fighter.js";
import { Monster } from "../entities/Monster.js";
import { ATTACK_SECONDS, Player, STEP_SECONDS, TAKE_SECONDS } from "../entities/Player.js";
import {
  type IFloor,
  type ITile,
  type ItemKind,
  MIN_SPAWN_DISTANCE,
  MONSTER_CAP,
  SPAN,
  SPAWN_TIMER_BASE,
  SPAWN_TIMER_ROLL,
  SPAWN_TRIES,
  createRng,
  distances,
  generateFloor,
  index,
  manhattan,
  sameTile,
  stepToward,
  tileToWorld,
  walkable,
} from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { createFollowCamera } from "../render/camera.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import { createItem, createStairs } from "../render/props.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import { createWorld } from "../render/world.js";
import type { GameState, TurnGate } from "../state.js";

/**
 * The numbers below that cite `azure-dreams` come from its reference cards in the reverse-engineering
 * MCP (thingstuffs/azure-dreams-decomp, PS1). The reference counts frames; this kit converts at 60
 * per second where it names a delay. A number with no citation is this kit's own: the cards give
 * the damage formula and the turn rules, not the stat tables.
 */

/** Player stats: this kit's. Damage is the card's formula. */
const PLAYER_HP = 30;
const PLAYER_ATTACK = 10;
const PLAYER_DEFENSE = 4;
const BLADE_BONUS = 2;
const HERB_HEAL = 15;
const MONSTER_HP = 12;
const MONSTER_DEFENSE = 2;
/** A monster's attack grows with the floor: 12 plus 2 a floor. */
const monsterAttack = (floor: number): number => 12 + 2 * floor;
/** Damage is half the gap between attack and defense, never below one. change.c:461 */
const damage = (attack: number, defense: number): number =>
  Math.max(1, Math.floor((attack - defense) / 2));

/** A monster that is this many path tiles away or closer is chasing. This kit's. */
const AWARE_TILES = 6;
/**
 * Regeneration: each turn adds max HP to a counter; each time it is above 256 one HP heals and 256
 * leaves it. update_player_and_actor_turns.c:296-301 (threshold 0x101, step 0x100).
 */
const REGEN_THRESHOLD = 0x101;
const REGEN_STEP = 0x100;
/** Taking the stairs: the exit sequence runs 0x3D = 61 frames. update_floor_exit_transition.c:96 */
const EXIT_SECONDS = 61 / 60;
/** A defeat plays 0x80 = 128 frames, then returns to the start. advance_actor_death_transition.c:33 */
const DEFEAT_SECONDS = 128 / 60;
/** Pushing into a blocked tile holds the input 0x15 = 21 frames. try_move_player.c:138 */
const BUMP_SECONDS = 21 / 60;
const WAIT_SECONDS = 0.2;
/** A HUD message stays up this long, seconds. */
const MESSAGE_TIME = 2.5;
const RUN_SEED = 2003;

/**
 * Playtest-only keys answer only when a playtest runner launched the page (the runner sets this
 * global before any game code runs). A player pressing them in a real build gets nothing.
 */
const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;
const STATION_NAMES = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `station${n}`);

interface IFloorItem {
  tile: ITile;
  readonly kind: ItemKind;
  readonly mesh: Group;
}

interface IExit {
  tile: ITile;
  readonly mesh: Group;
}

const _feet = new Vector3();

export class Play extends Scene<GameState, IPhysicsContext> {
  static override readonly initialState: GameState = {
    paused: false,
    uiReady: false,
    gate: "player",
    turn: 0,
    floor: 1,
    bestFloor: 1,
    runs: 0,
    descents: 0,
    layout: 0,
    hall: 0,
    rooms: 0,
    hp: PLAYER_HP,
    maxHp: PLAYER_HP,
    attack: PLAYER_ATTACK,
    regen: 0,
    herbs: 0,
    blades: 0,
    charms: 0,
    carried: 0,
    itemsOnFloor: 0,
    monsters: 0,
    awake: 0,
    monsterSteps: 0,
    monsterStrikes: 0,
    nearest: -1,
    nearestHp: 0,
    kills: 0,
    steps: 0,
    bumps: 0,
    spawnTimer: SPAWN_TIMER_BASE,
    lastSpawnDistance: 0,
    tileX: 0,
    tileY: 0,
    dead: 0,
    message: "",
    runTime: 0,
  };

  #mannequin: IMannequin | undefined;
  #clearRun: (() => void) | undefined;
  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    // One rig for everyone: the player and the monsters are the combat mannequin (Quaternius'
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
    const touchControls =
      isMobile() && isTouchscreenAvailable()
        ? ctx.entities.add("touch-controls", new TouchControls(camera))
        : undefined;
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

    const player = ctx.entities.add("player", new Player(ctx, mannequin));
    player.maxHp = player.hp = PLAYER_HP;

    // ---- The run. Everything a death throws away lives in these variables. ----
    let runs = 0;
    let runSeed = RUN_SEED;
    let rolls = createRng(runSeed);
    let floor: IFloor = generateFloor(1, runSeed);
    let bestFloor = 1;
    let descents = 0;
    let kills = 0;
    let herbs = 0;
    let blades = 0;
    let charms = 0;
    let regen = 0;
    let spawnTimer = SPAWN_TIMER_BASE;
    let lastSpawnDistance = 0;
    let turn = 0;
    let steps = 0;
    let bumps = 0;
    let monsterSteps = 0;
    let monsterStrikes = 0;
    let runTime = 0;

    let world: Group | undefined;
    let items: IFloorItem[] = [];
    let exits: IExit[] = [];
    let monsters: Monster[] = [];
    let corpses: Monster[] = [];

    // ---- The turn gate. ----
    let gate: TurnGate = "player";
    let timer = 0;
    let then: () => void = () => {};
    let message = "";
    let messageTimer = 0;
    let dirty = true;
    let nearest = -1;
    let nearestHp = 0;
    let awake = 0;
    const say = (text: string): void => {
      message = text;
      messageTimer = MESSAGE_TIME;
    };
    const attackStat = (): number => PLAYER_ATTACK + blades * BLADE_BONUS;
    const monsterAt = (x: number, y: number): Monster | undefined =>
      monsters.find((m) => !m.dead && m.tile.x === x && m.tile.y === y);
    const itemAt = (tile: ITile): IFloorItem | undefined =>
      items.find((item) => sameTile(item.tile, tile));
    const exitAt = (tile: ITile): IExit | undefined => exits.find((e) => sameTile(e.tile, tile));
    const place = (obj: { readonly mesh: Group }, tile: ITile): void => {
      const at = tileToWorld(tile);
      obj.mesh.position.set(at.x, 0, at.z);
    };

    /** Hold the floor for `seconds` of the player's action, then run `next`. */
    const act = (seconds: number, next: () => void): void => {
      gate = "acting";
      timer = seconds;
      then = next;
    };

    const removeProp = (group: Group): void => {
      group.removeFromParent();
      group.traverse((object) => {
        if (object instanceof Mesh) object.geometry.dispose();
      });
    };
    const clearFloor = (): void => {
      if (world !== undefined) removeProp(world);
      for (const item of items) removeProp(item.mesh);
      for (const exit of exits) removeProp(exit.mesh);
      for (const monster of [...monsters, ...corpses]) monster.dispose();
    };
    this.#clearRun = clearFloor;

    const loadFloor = (number: number): void => {
      clearFloor();
      floor = generateFloor(number, runSeed);
      bestFloor = Math.max(bestFloor, number);
      world = createWorld(floor);
      ctx.add(world);
      items = floor.items.map((entry) => {
        const mesh = createItem(entry.kind);
        const item = { kind: entry.kind, mesh, tile: entry.tile };
        place(item, entry.tile);
        ctx.add(mesh);
        return item;
      });
      exits = floor.exits.map((tile) => {
        const mesh = createStairs();
        const exit = { mesh, tile };
        place(exit, tile);
        ctx.add(mesh);
        return exit;
      });
      monsters = [];
      corpses = [];
      for (const tile of floor.monsters) addMonster(tile);
      player.place(floor.spawn);
      cameraRig.snap(_feet.set(player.mesh.position.x, 0, player.mesh.position.z));
      dirty = true;
    };
    const addMonster = (tile: ITile): Monster => {
      const monster = new Monster(ctx, mannequin, MONSTER_HP);
      monster.place(tile);
      monsters.push(monster);
      return monster;
    };

    /** A fresh run: floor 1, full health, nothing carried. A defeat clears every carried item. */
    const newRun = (): void => {
      runs += 1;
      runSeed = RUN_SEED + runs;
      rolls = createRng(runSeed);
      descents = kills = herbs = blades = charms = regen = 0;
      turn = steps = bumps = monsterSteps = monsterStrikes = 0;
      spawnTimer = SPAWN_TIMER_BASE + rolls.int(SPAWN_TIMER_ROLL);
      lastSpawnDistance = 0;
      player.maxHp = player.hp = PLAYER_HP;
      player.revive();
      loadFloor(1);
      gate = "player";
    };

    const upkeep = (): void => {
      turn += 1;
      regen += player.maxHp;
      while (regen >= REGEN_THRESHOLD && player.hp < player.maxHp) {
        player.hp += 1;
        regen -= REGEN_STEP;
      }
      if (player.hp >= player.maxHp) regen = Math.min(regen, REGEN_STEP);
      spawnTimer -= 1;
      if (spawnTimer <= 0) {
        spawnTimer = SPAWN_TIMER_BASE + rolls.int(SPAWN_TIMER_ROLL);
        spawnMonster();
      }
      dirty = true;
      gate = "player";
    };

    /** A new monster lands on a random tile far from the player. spawn_floor_monster_from_table.c:53-73 */
    const spawnMonster = (): void => {
      if (monsters.filter((m) => !m.dead).length >= MONSTER_CAP) return;
      for (let tries = 0; tries < SPAWN_TRIES; tries += 1) {
        const room = floor.rooms[rolls.int(floor.rooms.length)];
        if (room === undefined) return;
        const tile = { x: room.x + rolls.int(room.width), y: room.y + rolls.int(room.height) };
        if (
          manhattan(tile, player.tile) < MIN_SPAWN_DISTANCE ||
          monsterAt(tile.x, tile.y) !== undefined ||
          exitAt(tile) !== undefined
        )
          continue;
        addMonster(tile);
        lastSpawnDistance = manhattan(tile, player.tile);
        emitPlaytestEvent({ entity: "monster", name: "spawn", distance: lastSpawnDistance });
        return;
      }
    };

    /** The monsters answer: each in turn strikes from the next tile or takes one step closer. */
    const monstersAnswer = (): void => {
      const dist = distances(floor, player.tile);
      let seconds = 0;
      for (const monster of monsters) {
        if (monster.dead) continue;
        if (manhattan(monster.tile, player.tile) === 1) {
          const hit = damage(monsterAttack(floor.number), PLAYER_DEFENSE);
          player.hp = Math.max(0, player.hp - hit);
          monsterStrikes += 1;
          monster.strike(player);
          if (player.hp > 0) player.flinch();
          seconds = Math.max(seconds, ATTACK_SECONDS);
          emitPlaytestEvent({ entity: "player", name: "struck", amount: hit });
          if (player.hp === 0) break;
          continue;
        }
        const d = dist[index(monster.tile.x, monster.tile.y)] as number;
        if (d < 1 || d > AWARE_TILES) continue;
        const next = stepToward(
          floor,
          monster.tile,
          player.tile,
          (x, y) => monsterAt(x, y) !== undefined || (player.tile.x === x && player.tile.y === y),
        );
        if (next === undefined) continue;
        monster.stepTo(next, STEP_SECONDS);
        monsterSteps += 1;
        seconds = Math.max(seconds, STEP_SECONDS);
      }
      dirty = true;
      gate = "monsters";
      timer = seconds;
      then = () => {
        if (player.hp <= 0) {
          player.die();
          gate = "dead";
          timer = DEFEAT_SECONDS;
          say("You fell. The run starts again on floor 1");
          emitPlaytestEvent({ entity: "player", name: "death", floor: floor.number });
          return;
        }
        upkeep();
      };
    };

    /** The player's turn is spent: the floor answers. */
    const endPlayerTurn = (): void => monstersAnswer();

    /** A step landed: pick up what lies here, take the stairs if they are here, else the turn ends. */
    const arrive = (): void => {
      const item = itemAt(player.tile);
      if (item !== undefined) {
        items = items.filter((i) => i !== item);
        removeProp(item.mesh);
        if (item.kind === "herb") herbs += 1;
        else if (item.kind === "blade") blades += 1;
        else charms += 1;
        player.take();
        say(`Found a ${item.kind}`);
        emitPlaytestEvent({ entity: "player", name: "pickup", kind: item.kind });
        act(TAKE_SECONDS, endPlayerTurn);
        return;
      }
      if (exitAt(player.tile) !== undefined) {
        gate = "descending";
        timer = EXIT_SECONDS;
        player.descend(EXIT_SECONDS);
        emitPlaytestEvent({ entity: "player", name: "stairs", floor: floor.number });
        return;
      }
      endPlayerTurn();
    };

    /** Act on a direction: strike a monster, push at a wall, or take a step. */
    const go = (dx: number, dy: number): void => {
      const target = { x: player.tile.x + dx, y: player.tile.y + dy };
      player.faceToward(target);
      const monster = monsterAt(target.x, target.y);
      if (monster !== undefined) {
        monster.hp -= damage(attackStat(), MONSTER_DEFENSE);
        player.attack();
        if (monster.hp <= 0) {
          monster.die();
          kills += 1;
          monsters = monsters.filter((m) => m !== monster);
          corpses.push(monster);
          say("Monster down");
          emitPlaytestEvent({ entity: "monster", name: "down" });
        } else monster.flinch();
        act(ATTACK_SECONDS, endPlayerTurn);
      } else if (!walkable(floor, target.x, target.y)) {
        // A blocked tile holds the input a moment and spends no turn.
        bumps += 1;
        act(BUMP_SECONDS, () => {
          gate = "player";
        });
      } else {
        steps += 1;
        player.stepTo(target, STEP_SECONDS);
        act(STEP_SECONDS, arrive);
      }
      dirty = true;
    };

    const useItem = (): void => {
      if (herbs + charms === 0) return;
      if (player.hp >= player.maxHp) {
        say("Health is already full");
        return;
      }
      if (herbs > 0) {
        herbs -= 1;
        player.hp = Math.min(player.maxHp, player.hp + HERB_HEAL);
        say("Ate a herb");
      } else {
        charms -= 1;
        player.hp = player.maxHp;
        say("The charm restored you");
      }
      player.take();
      emitPlaytestEvent({ entity: "player", name: "use" });
      act(TAKE_SECONDS, endPlayerTurn);
      dirty = true;
    };

    // ---- Playtest stations: one tick sets up one mechanic. Delete them with the playtests. ----
    const east = (): ITile => {
      const tile = { x: player.tile.x + 1, y: player.tile.y };
      if (
        !walkable(floor, tile.x, tile.y) ||
        monsterAt(tile.x, tile.y) ||
        itemAt(tile) ||
        exitAt(tile)
      )
        throw new Error(`Station: the tile east of the player (${tile.x}, ${tile.y}) is not free.`);
      return tile;
    };
    const nearestMonster = (): Monster => {
      const live = monsters.filter((m) => !m.dead);
      const first = live[0];
      if (first === undefined) throw new Error("Station: no live monster on this floor.");
      return live.reduce(
        (best, m) =>
          manhattan(m.tile, player.tile) < manhattan(best.tile, player.tile) ? m : best,
        first,
      );
    };
    const STATIONS: Readonly<Record<string, () => void>> = {
      // The stairs, one tile east of the player.
      station1: () => {
        const exit = exits[0];
        if (exit === undefined) throw new Error("Station: this floor has no stairs.");
        exit.tile = east();
        place(exit, exit.tile);
      },
      // The nearest monster, awake: four path tiles from the player.
      station2: () => {
        const monster = nearestMonster();
        const dist = distances(floor, player.tile);
        for (let at = 0; at < dist.length; at += 1) {
          if (dist[at] !== 4) continue;
          const tile = { x: at % SPAN, y: Math.floor(at / SPAN) };
          if (monsterAt(tile.x, tile.y) || itemAt(tile) || exitAt(tile)) continue;
          monster.place(tile);
          dirty = true;
          return;
        }
        throw new Error("Station: no free tile four steps from the player.");
      },
      // The nearest monster, beside the player, east.
      station3: () => {
        nearestMonster().place(east());
        dirty = true;
      },
      // The nearest item, one tile east.
      station4: () => {
        const item = items[0];
        if (item === undefined) throw new Error("Station: this floor holds no item.");
        item.tile = east();
        place(item, item.tile);
      },
      // Hurt: 10 of 30 health.
      station5: () => {
        player.hp = 10;
        dirty = true;
      },
      // A herb in the pack.
      station6: () => {
        herbs += 1;
        dirty = true;
      },
      // One hit from death, with a second adjacent monster ready to answer.
      station7: () => {
        const south = { x: player.tile.x, y: player.tile.y + 1 };
        if (!walkable(floor, south.x, south.y) || monsterAt(south.x, south.y))
          throw new Error("Station: the tile south of the player is not free.");
        addMonster(south);
        player.hp = 1;
        dirty = true;
      },
      // The next turn spawns a monster.
      station8: () => {
        spawnTimer = 1;
        dirty = true;
      },
      // The top-left corner of the first room: walls to the west and north.
      station9: () => {
        const room = floor.rooms[0];
        if (room === undefined) throw new Error("Station: this floor has no room.");
        player.place({ x: room.x, y: room.y });
        cameraRig.snap(_feet.set(player.mesh.position.x, 0, player.mesh.position.z));
        dirty = true;
      },
    };

    loadFloor(1);
    spawnTimer = SPAWN_TIMER_BASE + rolls.int(SPAWN_TIMER_ROLL);
    afterPhysics(ctx, (dt) => {
      cameraRig.follow(_feet.set(player.mesh.position.x, 0, player.mesh.position.z), dt);
    });
    const frame: Partial<GameState> = {};

    return (frameCtx, dt) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        void frameCtx.goto("play");
        return;
      }
      runTime += dt;

      // Stations answer only on the player's turn, so a scenario sets up between turns.
      if (UNDER_PLAYTEST && gate === "player") {
        for (const name of STATION_NAMES) {
          if (frameCtx.input.justPressed(name)) {
            STATIONS[name]?.();
            emitPlaytestEvent({ entity: "player", name });
          }
        }
      }

      player.update(dt);
      for (const monster of monsters) monster.update(dt);
      corpses = corpses.filter((corpse) => {
        const alive = corpse.update(dt);
        if (!alive) corpse.dispose();
        return alive;
      });
      for (const item of items) item.mesh.children[0]?.rotateY(dt * 1.5);

      const touch = touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size);
      // The gate: the turn moves on only when the thing it waits for has finished.
      if (gate === "player") {
        const move = frameCtx.input.vector("move");
        let mx = move.x;
        let my = move.y;
        if (touch !== undefined) {
          mx += touch.move.x;
          my += touch.move.y;
        }
        if (Math.abs(mx) >= 0.5 || Math.abs(my) >= 0.5) {
          if (Math.abs(mx) >= Math.abs(my)) go(Math.sign(mx), 0);
          else go(0, -Math.sign(my));
        } else if (frameCtx.input.justPressed("wait") || touch?.abilityPressed === true) {
          act(WAIT_SECONDS, endPlayerTurn);
        } else if (frameCtx.input.justPressed("use") || touch?.attackPressed === true) useItem();
      } else if (gate === "descending") {
        timer -= dt;
        if (timer <= 0) {
          descents += 1;
          turn += 1;
          loadFloor(floor.number + 1);
          say(`Floor ${floor.number}`);
          gate = "player";
        }
      } else if (gate === "dead") {
        timer -= dt;
        if (timer <= 0) newRun();
      } else {
        timer -= dt;
        if (timer <= 0) then();
      }

      if (dirty) {
        const dist = distances(floor, player.tile);
        nearest = -1;
        nearestHp = 0;
        awake = 0;
        for (const monster of monsters) {
          if (monster.dead) continue;
          const d = dist[index(monster.tile.x, monster.tile.y)] as number;
          if (d >= 1 && d <= AWARE_TILES) awake += 1;
          if (d >= 0 && (nearest === -1 || d < nearest)) {
            nearest = d;
            nearestHp = monster.hp;
          }
        }
        dirty = false;
      }

      messageTimer = Math.max(0, messageTimer - dt);
      if (messageTimer === 0) message = "";
      frame.gate = gate;
      frame.turn = turn;
      frame.floor = floor.number;
      frame.bestFloor = bestFloor;
      frame.runs = runs;
      frame.descents = descents;
      frame.layout = floor.hash;
      frame.hall = floor.hall ? 1 : 0;
      frame.rooms = floor.rooms.length;
      frame.hp = player.hp;
      frame.maxHp = player.maxHp;
      frame.attack = attackStat();
      frame.regen = regen;
      frame.herbs = herbs;
      frame.blades = blades;
      frame.charms = charms;
      frame.carried = herbs + blades + charms;
      frame.itemsOnFloor = items.length;
      frame.monsters = monsters.filter((m) => !m.dead).length;
      frame.awake = awake;
      frame.monsterSteps = monsterSteps;
      frame.monsterStrikes = monsterStrikes;
      frame.nearest = nearest;
      frame.nearestHp = nearestHp;
      frame.kills = kills;
      frame.steps = steps;
      frame.bumps = bumps;
      frame.spawnTimer = spawnTimer;
      frame.lastSpawnDistance = lastSpawnDistance;
      frame.tileX = player.tile.x;
      frame.tileY = player.tile.y;
      frame.dead = player.dead ? 1 : 0;
      frame.message = message;
      frame.runTime = Math.round(runTime * 10) / 10;
      frameCtx.state.set(frame);
    };
  }

  override exit(): void {
    this.#clearRun?.();
    this.#clearRun = undefined;
    this.#materialLighting?.dispose();
    this.#materialLighting = undefined;
    this.#post?.dispose();
    this.#post = undefined;
    this.#environmentSample = undefined;
  }
}
