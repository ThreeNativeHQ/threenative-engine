import { Scene, type SceneFrame, getPlatform, isMobile } from "@threenative/core";
import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import {
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
} from "three";
import type { GameCtx, IMannequin } from "../entities/Fighter.js";
import { Unit } from "../entities/Unit.js";
import { COLS, HOSTILE_START, ROWS, SQUAD_START, cellX, cellZ } from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { createTacticalCamera } from "../render/camera.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { createField } from "../render/field.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import { createTracer } from "../render/props.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import type { GameState, UnitCard } from "../state.js";
import { STATIONS } from "../stations.js";
import { bestMode, pickTarget, planHostile } from "../tactics/ai.js";
import { cellKey, reachable } from "../tactics/grid.js";
import { AI_INTERVAL, BURST, MAX_HP, SNAP, timeUnitPool } from "../tactics/rules.js";
import { type IUnit, type Refusal, Sim, createUnit } from "../tactics/sim.js";
import { DIRS, canSee, exposure } from "../tactics/vision.js";

/** Kit tuning (no card): how long a HUD message stays up, seconds. */
const MESSAGE_TIME = 2.2;
/** Kit tuning (no card): seconds a bullet's streak stays on screen. */
const TRACER_TIME = 0.14;
/** Kit tuning (no card): seconds the enemy waits after a shot, so the shot reads before the next action. */
const SHOT_PAUSE = 0.7;
/**
 * Kit tuning (no card): the most shots one hostile fires in its turn. The reference AI stops when its
 * time units run out; this cap only keeps a burst-rich unit from firing for ever.
 */
const MAX_AI_SHOTS = 6;
/** The tactical camera and the on-floor markers sit just above the floor grid. */
const MARK = 0.05;

const REFUSAL: Readonly<Record<Refusal, string>> = {
  blocked: "Blocked",
  dead: "Unit down",
  "no-sight": "No line of sight",
  "no-time-units": "Not enough time units",
  "not-your-turn": "Not your turn",
};

/**
 * Playtest-only keys answer only when a playtest runner launched the page (the runner sets this
 * global before any game code runs). A player pressing them in a real build gets nothing.
 */
const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;
const STATION_NAMES = Object.keys(STATIONS);

function round(value: number, scale = 100): number {
  return Math.round(value * scale) / scale;
}

function mark(geometry: RingGeometry | PlaneGeometry, color: number, opacity = 0.9): Mesh {
  const mesh = new Mesh(
    geometry.rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      color,
      depthWrite: false,
      opacity,
      side: DoubleSide,
      transparent: true,
    }),
  );
  mesh.renderOrder = 2;
  mesh.visible = false;
  return mesh;
}

export class Play extends Scene<GameState> {
  static override readonly initialState: GameState = {
    paused: false,
    uiReady: false,
    phase: "playing",
    turn: "squad",
    round: 1,
    squad: [],
    selected: "squad.1",
    tu: timeUnitPool(0),
    usable: timeUnitPool(0),
    hp: MAX_HP,
    stance: "stand",
    overwatch: 0,
    clip: "",
    cursorCol: 0,
    cursorRow: 0,
    pathCost: -1,
    pathAffordable: 0,
    aimTarget: "",
    aimExposure: 0,
    aimHitChance: -1,
    hostilesVisible: 0,
    shots: 0,
    reactionShots: 0,
    hits: 0,
    kills: 0,
    hostileActions: 0,
    hostileTuSpent: 0,
    endIn: 0,
    prompt: "",
    message: "",
  };

  #mannequin: IMannequin | undefined;
  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    // One rig for everyone: every unit is the combat mannequin (Quaternius' Universal Animation
    // Library, CC0), dressed apart by a material swap.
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

  override enter(ctx: GameCtx): SceneFrame<GameState> {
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
    createTacticalCamera(camera);
    ctx.viewport.resize();
    ctx.add(createField());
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

    // --- The rules and the bodies that play them back -----------------------------------------
    const rules: IUnit[] = [
      ...SQUAD_START.map((cell, index) =>
        createUnit(`squad.${index + 1}`, "squad", cell.col, cell.row, 4),
      ),
      ...HOSTILE_START.map((cell, index) =>
        createUnit(`hostile.${index + 1}`, "hostile", cell.col, cell.row, 0),
      ),
    ];
    const sim = new Sim(rules, ctx.random);
    const views = new Map<string, Unit>();
    for (const rule of rules) {
      const unit = new Unit(ctx, mannequin, rule);
      views.set(rule.id, unit);
      ctx.entities.add(rule.id, unit);
    }
    const unitOf = (id: string): Unit => {
      const view = views.get(id);
      if (view === undefined) throw new Error(`No unit view '${id}'.`);
      return view;
    };

    // --- Markers on the floor -----------------------------------------------------------------
    const cursor = mark(new RingGeometry(0.38, 0.47, 28), 0xffffff);
    const selection = mark(new RingGeometry(0.5, 0.58, 28), 0xe8b86a);
    cursor.position.y = MARK + 0.01;
    selection.position.y = MARK;
    const pathTiles = Array.from({ length: 48 }, () =>
      mark(new PlaneGeometry(0.36, 0.36), 0xe8b86a, 0.8),
    );
    const overwatchRings = new Map<string, Mesh>();
    for (const rule of rules) {
      const ring = mark(new RingGeometry(0.6, 0.66, 28), 0x3fd0ff);
      ring.position.y = MARK;
      overwatchRings.set(rule.id, ring);
      ctx.add(ring);
    }
    ctx.add(cursor);
    ctx.add(selection);
    for (const tile of pathTiles) {
      tile.position.y = MARK;
      ctx.add(tile);
    }
    const tracers = Array.from({ length: BURST.shots }, () => createTracer());
    const tracerTimers = tracers.map(() => 0);
    for (const tracer of tracers) ctx.add(tracer.line);

    // --- Turn state ---------------------------------------------------------------------------
    let selectedId = "squad.1";
    let cursorCol = rules[0]?.col ?? 0;
    let cursorRow = rules[0]?.row ?? 0;
    let message = "";
    let messageTimer = 0;
    let hits = 0;
    let kills = 0;
    let hostileActions = 0;
    let hostileTuSpent = 0;
    let phase: GameState["phase"] = "playing";
    const say = (text: string): void => {
      message = text;
      messageTimer = MESSAGE_TIME;
    };

    /** A walk the squad is playing out, one step at a time, that stops when an enemy comes into view. */
    let walk: { unit: IUnit; path: number[]; seen: Set<string> } | undefined;
    const ai = {
      current: undefined as
        | { unit: IUnit; path: number[]; shots: number; start: number }
        | undefined,
      queue: [] as IUnit[],
      wait: 0,
    };

    const selected = (): IUnit => {
      const rule = sim.unit(selectedId);
      if (rule.alive) return rule;
      const next = sim.living("squad")[0];
      if (next !== undefined) selectedId = next.id;
      return next ?? rule;
    };
    const hostilesSeen = (): IUnit[] =>
      sim
        .living("hostile")
        .filter((hostile) => sim.living("squad").some((viewer) => canSee(viewer, hostile) > 0));
    const select = (rule: IUnit): void => {
      selectedId = rule.id;
      cursorCol = rule.col;
      cursorRow = rule.row;
    };
    // A unit shot dead mid-move never reaches its cell: only the living can still be walking.
    const anyMoving = (): boolean =>
      [...views.values()].some((view) => view.rule.alive && !view.arrived);

    /** The enemy the selected unit would shoot: the one under the cursor, else the nearest it sees. */
    const aimAt = (unit: IUnit): IUnit | undefined => {
      const visible = sim.living("hostile").filter((hostile) => canSee(unit, hostile) > 0);
      const under = visible.find(
        (hostile) => hostile.col === cursorCol && hostile.row === cursorRow,
      );
      if (under !== undefined) return under;
      return visible.sort(
        (a, b) =>
          Math.hypot(a.col - unit.col, a.row - unit.row) -
          Math.hypot(b.col - unit.col, b.row - unit.row),
      )[0];
    };

    /** Put the units where a playtest station says, with everything else benched. */
    const applyStation = (name: string): void => {
      const placements = STATIONS[name];
      if (placements === undefined) return;
      walk = undefined;
      ai.current = undefined;
      ai.queue = [];
      sim.phase = "squad";
      sim.winner = undefined;
      sim.endTimer = 0;
      phase = "playing";
      for (const rule of rules) {
        const placement = placements.find((candidate) => candidate.id === rule.id);
        rule.alive = placement !== undefined;
        rule.col = placement?.col ?? -9;
        rule.row = placement?.row ?? -9;
        rule.dir = placement?.dir ?? 0;
        rule.stance = placement?.stance ?? "stand";
        rule.reaction = placement?.reaction ?? false;
        rule.hp = placement?.hp ?? MAX_HP;
        rule.tu = timeUnitPool(rule.speed);
        rule.targets = [];
        const view = unitOf(rule.id);
        view.snap();
        view.mesh.visible = rule.alive;
      }
      select(sim.unit("squad.1"));
      emitPlaytestEvent({ entity: "game", name });
    };

    /** The enemy turn's one state machine: pick a unit, walk it, shoot, hand it back. */
    const stepEnemy = (dt: number): void => {
      if (sim.phase !== "hostile" || sim.winner !== undefined) return;
      ai.wait -= dt;
      if (ai.wait > 0 || anyMoving()) return;
      if (ai.current === undefined) {
        const unit = ai.queue.shift();
        if (unit === undefined) {
          sim.endTurn();
          ai.wait = 0.5;
          return;
        }
        if (!unit.alive) return;
        const plan = planHostile(sim, unit, ctx.random);
        ai.current = { path: [...plan.goal.path], shots: 0, start: unit.tu, unit };
        hostileActions += 1;
        return;
      }
      const { unit, path } = ai.current;
      if (!unit.alive) {
        ai.current = undefined;
        ai.wait = AI_INTERVAL;
        return;
      }
      const dir = path.shift();
      if (dir !== undefined) {
        if (sim.step(unit, dir) !== undefined) path.length = 0;
        return;
      }
      const pick = pickTarget(sim, unit);
      const mode = bestMode(sim.usable(unit));
      if (pick !== undefined && mode !== undefined && ai.current.shots < MAX_AI_SHOTS) {
        if (pick.dir !== unit.dir && sim.turn(unit, pick.dir) !== undefined)
          ai.current.shots = MAX_AI_SHOTS;
        else if (sim.fire(unit, pick.target, mode) === undefined) {
          ai.current.shots += 1;
          ai.wait = SHOT_PAUSE;
        } else ai.current.shots = MAX_AI_SHOTS;
        return;
      }
      if (unit.tu >= SNAP.tu) sim.setReaction(unit, true);
      hostileTuSpent += ai.current.start - unit.tu;
      ai.current = undefined;
      ai.wait = AI_INTERVAL;
    };

    /** Play back what the rules just did. */
    const drain = (): void => {
      for (const event of sim.events.splice(0)) {
        if (event.kind === "shot") {
          const shooter = unitOf(event.shooter.id);
          const target = unitOf(event.target.id);
          shooter.fireAt(target.mesh.position.x, target.mesh.position.z);
          event.bullets.forEach((bullet, index) => {
            const tracer = tracers[index];
            if (tracer === undefined) return;
            tracer.aim(...bullet.from, ...bullet.to);
            tracer.line.visible = true;
            tracerTimers[index] = TRACER_TIME;
            if (bullet.hit === undefined) return;
            hits += 1;
            const struck = unitOf(bullet.hit.id);
            if (bullet.hit.alive) struck.flinch();
          });
          emitPlaytestEvent({
            entity: event.shooter.id,
            name: event.reaction ? "reaction-shot" : "shot",
          });
        } else if (event.kind === "death") {
          if (event.unit.team === "hostile") kills += 1;
          say(event.unit.team === "hostile" ? "Hostile down" : "Unit down");
          emitPlaytestEvent({ entity: event.unit.id, name: "death" });
        } else if (event.kind === "turnStart") {
          if (event.team === "hostile") {
            ai.queue = sim.living("hostile");
            ai.wait = 0.8;
            hostileActions = 0;
            hostileTuSpent = 0;
            say("Enemy turn");
          } else {
            say(`Round ${event.round}`);
            select(selected());
          }
          emitPlaytestEvent({ entity: "game", name: `turn-${event.team}` });
        } else if (event.kind === "end") {
          say(event.winner === "squad" ? "Mission complete" : "Mission failed");
        }
      }
    };

    /** Walk the planned path one step per call, stopping when a new enemy comes into view. */
    const stepWalk = (): void => {
      if (walk === undefined || anyMoving()) return;
      const dir = walk.path.shift();
      if (dir === undefined || !walk.unit.alive) {
        walk = undefined;
        return;
      }
      const refusal = sim.step(walk.unit, dir);
      if (refusal !== undefined) {
        say(REFUSAL[refusal]);
        walk = undefined;
        return;
      }
      drain();
      const now = hostilesSeen().map((hostile) => hostile.id);
      if (now.some((id) => !walk?.seen.has(id))) {
        say("Enemy spotted");
        emitPlaytestEvent({ entity: walk?.unit.id ?? "", name: "spotted" });
        walk = undefined;
      }
    };

    // The reachable-cell search is cached until the unit, its units or the cursor change.
    let moveX = 0;
    let moveY = 0;
    let reachKey = "";
    let aimCache: { exposure: number; hit: number; key: string; target: IUnit | undefined } = {
      exposure: 0,
      hit: -1,
      key: "",
      target: undefined,
    };
    let reachCache: ReturnType<typeof reachable> = new Map();

    return (frameCtx, dt) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        void frameCtx.goto("play");
        return;
      }
      for (const name of UNDER_PLAYTEST ? STATION_NAMES : [])
        if (frameCtx.input.justPressed(name)) applyStation(name);
      // Station 8 walks the first hostile one cell south, through the rules, so overwatch reacts.
      if (UNDER_PLAYTEST && frameCtx.input.justPressed("station8")) {
        const hostile = sim.unit("hostile.1");
        const saved = sim.phase;
        sim.phase = "hostile";
        sim.step(hostile, 0);
        sim.phase = saved;
        drain();
      }

      const playing = phase === "playing";
      const unit = selected();
      const input = frameCtx.input;
      // The `move` axis moves the cursor one cell on the tick it leaves the centre (an edge), not
      // every tick it is held; up is +y on the axis and -row on the field.
      const stick = input.vector("move");
      const axisX = stick.x > 0.5 ? 1 : stick.x < -0.5 ? -1 : 0;
      const axisY = stick.y > 0.5 ? 1 : stick.y < -0.5 ? -1 : 0;
      const stepX = axisX !== moveX ? axisX : 0;
      const stepY = axisY !== moveY ? axisY : 0;
      moveX = axisX;
      moveY = axisY;
      const busy = walk !== undefined || anyMoving();
      if (playing && sim.phase === "squad" && !busy) {
        let dRow = -stepY;
        let dCol = stepX;
        if (input.justPressed("cursorDown")) dRow += 1;
        if (input.justPressed("cursorUp")) dRow -= 1;
        if (input.justPressed("cursorRight")) dCol += 1;
        if (input.justPressed("cursorLeft")) dCol -= 1;
        cursorRow = Math.min(ROWS - 1, Math.max(0, cursorRow + dRow));
        cursorCol = Math.min(COLS - 1, Math.max(0, cursorCol + dCol));
        if (input.justPressed("next")) {
          const squad = sim.living("squad");
          const next = squad[(squad.indexOf(unit) + 1) % squad.length];
          if (next !== undefined) select(next);
        }
        const refuse = (refusal: Refusal | undefined): void => {
          if (refusal !== undefined) say(REFUSAL[refusal]);
        };
        if (input.justPressed("turnLeft")) refuse(sim.turn(unit, (unit.dir + 1) % 8));
        if (input.justPressed("turnRight")) refuse(sim.turn(unit, (unit.dir + 7) % 8));
        if (input.justPressed("crouch"))
          refuse(sim.setStance(unit, unit.stance === "stand" ? "crouch" : "stand"));
        if (input.justPressed("overwatch")) refuse(sim.setReaction(unit, !unit.reaction));
        for (const [action, mode] of [
          ["snap", SNAP],
          ["burst", BURST],
        ] as const)
          if (input.justPressed(action)) {
            const target = aimAt(unit);
            if (target === undefined) say("No target in sight");
            else refuse(sim.fire(unit, target, mode));
          }
        if (input.justPressed("go")) {
          const reach = reachable(sim, unit, 200).get(cellKey(cursorCol, cursorRow));
          if (reach === undefined || reach.path.length === 0) say("No path");
          else if (reach.cost > sim.usable(unit)) say("Not enough time units");
          else
            walk = {
              path: [...reach.path],
              seen: new Set(hostilesSeen().map((hostile) => hostile.id)),
              unit,
            };
        }
        if (input.justPressed("endTurn")) sim.endTurn();
      }
      stepWalk();
      // Play back the turn change first: it queues the hostile units the enemy turn walks through.
      drain();
      stepEnemy(dt);
      drain();
      if (sim.tick(dt) && playing) {
        phase = sim.winner === "squad" ? "won" : "lost";
        emitPlaytestEvent({ entity: "game", name: phase });
      }

      // Bodies: who the squad can see, then each unit's walk and clips.
      const seen = new Set(hostilesSeen().map((hostile) => hostile.id));
      for (const [id, view] of views) {
        const rule = view.rule;
        view.shown = rule.team === "squad" ? rule.alive || rule.hp <= 0 : seen.has(id);
        if (rule.col < 0) view.shown = false;
        view.fan = id === unit.id && playing && sim.phase === "squad";
        view.update(dt);
        const ring = overwatchRings.get(id);
        if (ring !== undefined) {
          ring.visible = rule.alive && rule.reaction && view.shown;
          ring.position.x = view.mesh.position.x;
          ring.position.z = view.mesh.position.z;
        }
      }
      tracers.forEach((tracer, index) => {
        const left = Math.max(0, (tracerTimers[index] ?? 0) - dt);
        tracerTimers[index] = left;
        if (left === 0) tracer.line.visible = false;
      });

      // The cursor, the selected unit's ring, and the path the next move order would take.
      const key = `${unit.id}|${unit.col},${unit.row}|${unit.tu}|${unit.stance}|${unit.dir}|${sim.units
        .filter((u) => u.alive)
        .map((u) => `${u.col},${u.row}`)
        .join(";")}`;
      if (key !== reachKey) {
        reachKey = key;
        reachCache = reachable(sim, unit, 200);
      }
      const route = reachCache.get(cellKey(cursorCol, cursorRow));
      const affordable = route !== undefined && route.cost <= sim.usable(unit);
      const showMarks = playing && sim.phase === "squad";
      cursor.visible = showMarks;
      cursor.position.x = cellX(cursorCol);
      cursor.position.z = cellZ(cursorRow);
      (cursor.material as MeshBasicMaterial).color.setHex(
        route === undefined ? 0xd0532a : affordable ? 0xffffff : 0xd0532a,
      );
      selection.visible = showMarks && unit.alive;
      selection.position.x = unitOf(unit.id).mesh.position.x;
      selection.position.z = unitOf(unit.id).mesh.position.z;
      let tileIndex = 0;
      if (showMarks && route !== undefined && walk === undefined) {
        let col = unit.col;
        let row = unit.row;
        for (const dir of route.path) {
          const [dc, dr] = DIRS[dir] ?? [0, 0];
          col += dc;
          row += dr;
          const tile = pathTiles[tileIndex];
          if (tile === undefined) break;
          tile.visible = true;
          tile.position.x = cellX(col);
          tile.position.z = cellZ(row);
          (tile.material as MeshBasicMaterial).color.setHex(affordable ? 0xe8b86a : 0xd0532a);
          tileIndex += 1;
        }
      }
      for (let index = tileIndex; index < pathTiles.length; index += 1) {
        const tile = pathTiles[index];
        if (tile !== undefined) tile.visible = false;
      }

      // Publish: what the HUD draws and what a playtest asserts.
      // The aim read-out only changes when a unit or the cursor does: ten traced mock shots per
      // frame would be the most expensive thing in the scene.
      const aimKey = `${unit.id}|${cursorCol},${cursorRow}|${sim.units
        .map((u) => `${u.col},${u.row},${u.stance},${u.dir},${u.hp}`)
        .join(";")}`;
      if (aimKey !== aimCache.key) {
        const aimed = aimAt(unit);
        aimCache = {
          exposure: aimed === undefined ? 0 : exposure(unit, aimed),
          hit: aimed === undefined ? -1 : sim.hitChance(unit, aimed),
          key: aimKey,
          target: aimed,
        };
      }
      const target = aimCache.target;
      const cards: UnitCard[] = sim.units
        .filter((rule) => rule.team === "squad")
        .map((rule, index) => ({
          alive: rule.alive ? 1 : 0,
          hp: rule.hp,
          id: rule.id,
          name: `Unit ${index + 1}`,
          overwatch: rule.reaction ? 1 : 0,
          selected: rule.id === unit.id ? 1 : 0,
          stance: rule.stance,
          tu: rule.tu,
        }));
      messageTimer = Math.max(0, messageTimer - dt);
      if (messageTimer === 0) message = "";
      const cursorOnEnemy =
        target !== undefined && target.col === cursorCol && target.row === cursorRow;
      frameCtx.state.set({
        aimExposure: aimCache.exposure,
        aimHitChance: aimCache.hit,
        aimTarget: target?.id ?? "",
        clip: unitOf(unit.id).clip,
        cursorCol,
        cursorRow,
        endIn: round(sim.winner === undefined ? 0 : sim.endTimer, 10),
        hostileActions,
        hostileTuSpent,
        hostilesVisible: seen.size,
        hits,
        hp: unit.hp,
        kills,
        message,
        overwatch: unit.reaction ? 1 : 0,
        pathAffordable: affordable ? 1 : 0,
        pathCost: route === undefined ? -1 : route.cost,
        phase,
        prompt: !playing
          ? "R  RESTART"
          : sim.phase === "hostile"
            ? "ENEMY TURN"
            : cursorOnEnemy
              ? "F  SNAP 8   G  BURST 12"
              : "ENTER  MOVE   F  FIRE   C  CROUCH   O  OVERWATCH   Q E  TURN   N  NEXT   T  END TURN",
        reactionShots: sim.stats.reactionShots,
        round: sim.round,
        selected: unit.id,
        shots: sim.stats.shots,
        squad: cards,
        stance: unit.stance,
        tu: unit.tu,
        turn: sim.phase,
        usable: sim.usable(unit),
      });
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
