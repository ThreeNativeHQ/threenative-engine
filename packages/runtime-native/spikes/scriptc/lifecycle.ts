import type { PhysicsPlugin } from "@threenative/physics";
import { FROZEN_SETTLE_STEPS, type IAfterPhysicsPhase, createAfterPhysicsPhase } from "player-loop";
import { type Camera, Scene as World } from "three";
import { tslRelease, tslUpdateReferences } from "three/tsl";
import { ICtx, type Scene } from "../../../core/src/scriptw.js";
export { afterPhysics } from "player-loop";
export { Assets, ICtx, Scene, type SceneFrame, playtest } from "../../../core/src/scriptw.js";
export type { IThreeNativeConfig } from "../../../core/src/config.js";
interface IGame {
  startScene: string;
  config?: { maxSteps?: number; seed?: number };
  scenes: Scene[];
  physics: PhysicsPlugin;
  paused?: boolean;
  state?: { flush?(): void; getPublishedState(): object };
  warmCloth?: () => void;
  hasWarmupNodes?: () => boolean;
  afterTick?: () => void;
  finishFrame?: () => void;
  flushState?: () => void;
  beforeRender?: () => void;
  clearEntities?: () => void;
}
export function defineGame(game: IGame): IGame {
  return game;
}
function createContext(_game: IGame, phase: IAfterPhysicsPhase): ICtx {
  return new ICtx(phase.register);
}
function createScene(game: IGame, name: string): Scene | null {
  for (const scene of game.scenes) if (scene.name === name) return scene;
  return null;
}
async function enterScene(
  game: IGame,
  ctx: ICtx,
  current: Scene | null,
  phase: IAfterPhysicsPhase,
  // A redirect's destination: V8's settle steps its physics and runs no scene frame.
  held: { scene: Scene | null; warming: boolean },
  settling = false,
): Promise<Scene> {
  let active = current;
  let transitions = 0;
  if (active !== null && active === held.scene) {
    held.scene = null;
    active.frame = active.enter(ctx);
    if (!ctx.next) {
      ctx.sceneLoad.progress = 1;
      // Native computeAsync dispatches the kernels at transition and again at startup.
      game.warmCloth?.();
      game.warmCloth?.();
    }
  }
  while (ctx.next !== "") {
    if (++transitions > game.scenes.length) throw new Error("TN_PLAYER_TRANSITION_CYCLE");
    if (active !== null) {
      active.frame = undefined;
      phase.clear();
      active.exit(ctx);
      game.clearEntities?.();
      game.physics?.exit();
    }
    const name = ctx.next;
    ctx.next = "";
    active = createScene(game, name);
    if (active === null) throw new Error(`TN_PLAYER_SCENE ${name}`);
    ctx.scene = new World();
    // core game-startup.ts: the renderer does not walk the scene. The frame's one pruned walk does.
    ctx.scene.matrixWorldAutoUpdate = false;
    sceneLoading(true);
    ctx.sceneLoad.progress = 0;
    try {
      let loadDone = false;
      const done = (): void => {
        loadDone = true;
      };
      const loadWork = active.load(ctx);
      void loadWork.then(done, done);
      while (!loadDone) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      }
      await loadWork;
    } finally {
      sceneLoading(false);
    }
    if (settling && transitions > 1) {
      held.scene = active;
      return active;
    }
    active.frame = active.enter(ctx);
    // Game.#enterTransitionScene clears sceneEntered while compute pipelines warm.
    // The registered afterPhysics hooks run throughout this hold, including on a counted settle.
    held.warming = transitions > 1 && (game.hasWarmupNodes?.() ?? false);
    if (!ctx.next) {
      ctx.sceneLoad.progress = 1;
      if (current !== null || transitions > 1) game.warmCloth?.();
      if (current === null) game.warmCloth?.();
    }
  }
  if (active === null) throw new Error("TN_PLAYER_START");
  return active;
}
declare function playerBeginFrame(frame: number): number;
declare function playerPresent(): number;
declare function playerDrain(): number;
declare function playerRenderOverlay(scene: number, camera: number): number;
declare function playerClock(): number;
declare function playerLaunchOption(which: number, out: Uint8Array): number;
declare function playerDriverLine(out: Uint8Array): number;
declare function playerReplayPointer(kind: number, x: number, y: number): number;
function launchText(which: number, error: string): string {
  const n = playerLaunchOption(which, new Uint8Array(0));
  if (n === 0) return "";
  if (n < 0) throw new Error(error);
  const bytes = new Uint8Array(n);
  if (playerLaunchOption(which, bytes) !== n) throw new Error(error);
  return new TextDecoder().decode(bytes);
}
// Launch settings use positive, one-based frame numbers. Missing means use the compiled default.
function launchTicks(which: number): number[] {
  const error =
    which === 0 ? "TN_PLAYER_FRAMES" : which === 1 ? "TN_PLAYER_CHECKPOINTS" : "TN_PLAYER_WARMUP";
  const option = launchText(which, error);
  if (!option) return [];
  const ticks: number[] = [];
  let previous = 0;
  for (const text of option.split(",")) {
    const tick = Number(text);
    if (!Number.isInteger(tick) || tick <= previous || tick > 2147483647 || String(tick) !== text)
      throw new Error(error);
    ticks.push(tick);
    previous = tick;
  }
  return ticks;
}
function launchWait(warmup: number) {
  const option = launchText(3, "TN_PLAYER_WAIT_STATE");
  if (!option) return undefined;
  const fields = option.split(":");
  const path = fields[0] as string;
  const value = fields[1] as string;
  const timeout = Number(fields[2]);
  if (
    !warmup ||
    fields.length !== 3 ||
    !path ||
    !value ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 300000
  )
    throw new Error("TN_PLAYER_WAIT_STATE");
  return { path, value, timeout };
}
export async function runGame(
  game: IGame,
  defaultFrames: number,
  render: (world: World, camera: Camera) => number,
): Promise<void> {
  const requested = launchTicks(0);
  if (requested.length > 1) throw new Error("TN_PLAYER_FRAMES");
  const frames = requested.length ? (requested[0] as number) : defaultFrames;
  const draws = launchTicks(2);
  const warmup = draws.length ? (draws[0] as number) : 0;
  if (draws.length > 1 || warmup >= frames) throw new Error("TN_PLAYER_WARMUP");
  const clock = launchText(4, "TN_PLAYER_CLOCK");
  if (clock && clock !== "fixed-step" && clock !== "frame-step") throw new Error("TN_PLAYER_CLOCK");
  let settle = clock === "fixed-step" ? FROZEN_SETTLE_STEPS : 0;
  const wait = launchWait(warmup);
  let waiting = wait !== undefined;
  let waited = 0;
  let waitStart = 0;
  // Lockstep replay: a harness drives one command line per frame (keys, pointer, state requests) so a
  // scenario waits on state and clicks the UI as the V8 runner does. Unset, every launch is as before.
  const driver = launchText(6, "TN_PLAYER_DRIVER") === "1";
  const commands = new Uint8Array(8192);
  let driverPointerX = 0;
  let driverPointerY = 0;
  let driverPointerButtons = 0;
  let driverPointerMoved = false;
  // The attached V8 runner waits for onStartSceneEntered before describe() calls
  // settleClock. An ordinary frozen launch instead settles the loaded scene first.
  const counted = launchText(7, "TN_PLAYER_COUNTED_STARTUP");
  if (counted && counted !== "1") throw new Error("TN_PLAYER_COUNTED_STARTUP");
  const sample = launchText(5, "TN_PLAYER_SAMPLE_RESOURCES");
  if (sample && sample !== "1") throw new Error("TN_PLAYER_SAMPLE_RESOURCES");
  const checkpoints = launchTicks(1);
  for (const tick of checkpoints) if (tick > frames) throw new Error("TN_PLAYER_CHECKPOINTS");
  let checkpoint = 0;
  const phase = createAfterPhysicsPhase();
  const ctx = createContext(game, phase);
  const dt = 1 / 60;
  // core loop.ts MAX_PHYSICS_DELTA_SECONDS and the FixedStepLoop maxSteps default.
  const MAX_PHYSICS_DELTA_SECONDS = 1 / 20;
  const MAX_STEPS = game.config?.maxSteps ?? 5;
  let ticks = 0;
  let banked = 0;
  let lastClock = -1;
  let active: Scene | null = null;
  const held: { scene: Scene | null; warming: boolean } = { scene: null, warming: false };
  const stepSimulation = (count: number, active: Scene, holdWarming: boolean): void => {
    for (let step = 0; step < count && !ctx.next; step++) {
      // Core's update stage returns before it samples input, ticks the scheduler and dispatches
      // pointer events (game-frame-loop.ts:831), so a paused frame reads none of them: a press
      // made during the pause is still an edge on the frame the game resumes. The tick reads the
      // clock of the step before it, so the clock advances after it, as it did before the guard.
      if (!game.paused) ctx.tick();
      ctx.simulatedTime = ++ticks * dt;
      if (ctx.next) break;
      if (!game.paused) {
        // Core runs neither frame nor update before enter, only the physics step.
        const entered = active !== held.scene && !holdWarming;
        if (entered) {
          if (active.frame !== undefined) active.frame(ctx, dt);
          else active.update(ctx, dt);
        }
        if (ctx.next) break;
        game.physics?.update(dt);
        if (ctx.next) break;
        if (entered) game.afterTick?.();
        if (!ctx.next) phase.run(dt);
      }
    }
  };
  ctx.goto(game.startScene);
  for (let frame = 1; frame <= frames; frame++) {
    if (!playerBeginFrame(frame)) throw new Error("TN_PLAYER_METRICS");
    if (settle === 0) ctx.beginDraw();
    if (settle === 0 || active === null)
      active = await enterScene(game, ctx, active, phase, held, settle > 0 && !counted);
    // As in Playtest.describe(), settle after scene entry with neutral, unrendered
    // simulation ticks. Only then do render-only warmup and the scripted input begin.
    if (settle > 0 || frame > warmup) {
      if (settle === 0 && ctx.startup.phase !== "ready" && !(driver && clock === "frame-step")) {
        // Startup holds can depend on presented frames. Keep their draws out of the input and capture clocks.
        // Loading work advances one slice per host turn. When a frame costs more than a slice, as on a
        // CPU driver, one turn per frame turns a second of work into minutes: give it as long as the
        // last frame took, up to a quarter second so the cover keeps moving.
        let turnSeconds = 0;
        while (ctx.startup.phase !== "ready") {
          const turnStart = playerClock();
          do await new Promise<void>((done) => setTimeout(done, 0));
          while (
            ctx.startup.phase !== "ready" &&
            hostPendingWork() &&
            playerClock() - turnStart < turnSeconds
          );
          // Readiness can land during that turn and lift the cover: a draw now would present the
          // world before its first tick, and it stayed up for the ~1 s the first live frame takes.
          if (ctx.startup.phase === "ready") break;
          const drawStart = playerClock();
          if (!playerBeginFrame(0)) throw new Error("TN_PLAYER_METRICS");
          const cover = ctx.canvasLayer;
          // Without an opaque cover, advance one initial simulation step before presenting so
          // startup warmup renders the live camera/actors instead of the uninitialized origin.
          if (
            !cover.opaque &&
            !clock &&
            !driver &&
            !game.paused &&
            ticks === 0 &&
            active !== null
          ) {
            lastClock = playerClock();
            stepSimulation(1, active, false);
          }
          game.beforeRender?.();
          ctx.scene.__tnUpdateMatrixWorld(false, true);
          render(ctx.scene, ctx.camera);
          // The loading cover draws over startup frames as over every later one: without it the
          // player watches the scene before its first tick (bind poses, no shadows) while web is covered.
          if (cover.opaque) {
            cover.scene.updateMatrixWorld();
            render(cover.scene, cover.camera);
          }
          const startupPresent = playerPresent();
          if (!startupPresent || startupPresent === 3) throw new Error("TN_PLAYER_PRESENT");
          flushAnimationFrames(playerClock() * 1000);
          turnSeconds = Math.min(playerClock() - drawStart, 0.25);
          ctx.startup.presented();
        }
        await ctx.startup.whenReady();
        if (!playerBeginFrame(frame)) throw new Error("TN_PLAYER_METRICS");
      }
      if (settle === 0 && waiting && wait !== undefined) {
        const now = playerClock();
        if (!waited) waitStart = now;
        if (sample === "1") game.state?.flush?.();
        const state = game.state?.getPublishedState() as unknown as
          | Record<string, unknown>
          | undefined;
        if (state === undefined) throw new Error("TN_PLAYER_WAIT_STATE");
        if ((now - waitStart) * 1000 > wait.timeout) throw new Error("TN_PLAYER_WAIT_TIMEOUT");
        if (state[wait.path] === wait.value) {
          waiting = false;
          console.log(`TN_PLAYER_WAIT_READY ${JSON.stringify({ waited, state })}`);
        }
      }
      if (driver && settle === 0) {
        ctx.input.driverLine = "";
        let quit = false;
        for (;;) {
          const size = playerDriverLine(commands);
          if (size < 0) throw new Error("TN_PLAYER_DRIVER");
          const text = new TextDecoder().decode(commands.subarray(0, size));
          if (text === "Q") {
            quit = true;
            break;
          }
          if (text === "S") {
            game.state?.flush?.();
            console.log(
              `TN_PLAYER_STATE ${JSON.stringify({ frame, seed: game.config?.seed ?? null, state: game.state?.getPublishedState() })}`,
            );
            continue;
          }
          if (text === "E") {
            if (active !== null) ctx.scene.__tnUpdateMatrixWorld(false, true);
            game.state?.flush?.();
            console.log("TN_PLAYER_SCENE_STATE");
            continue;
          }
          // "T <keys>" then any "P <kind> <x> <y> [buttons]" the harness sent before it, one command per line.
          if (text.startsWith("P ")) {
            const at = text.split(" ");
            const kind = Number(at[1]);
            const nx = Number(at[2]);
            const ny = Number(at[3]);
            if (!Number.isFinite(kind) || !Number.isFinite(nx) || !Number.isFinite(ny))
              throw new Error(`TN_PLAYER_DRIVER_POINTER ${text}`);
            const owned = playerReplayPointer(kind, nx, ny);
            console.log(`TN_PLAYER_POINTER ${text} owned=${owned}`);
            if (owned === 0) {
              const width = ctx.viewport.size.width > 0 ? ctx.viewport.size.width : 1280;
              const height = ctx.viewport.size.height > 0 ? ctx.viewport.size.height : 720;
              driverPointerX = nx * width;
              driverPointerY = ny * height;
              driverPointerMoved = true;
              const rawButtons = at[4];
              if (rawButtons !== undefined && rawButtons.length > 0) {
                const buttons = Number(rawButtons);
                if (!Number.isFinite(buttons)) throw new Error(`TN_PLAYER_DRIVER_POINTER ${text}`);
                driverPointerButtons = Math.trunc(buttons);
              } else {
                driverPointerButtons = kind === 0 ? 1 : kind === 2 ? 0 : driverPointerButtons;
              }
            } else if (kind === 2) {
              driverPointerButtons = 0;
            }
            continue;
          }
          if (!text.startsWith("T")) throw new Error("TN_PLAYER_DRIVER");
          const keys = text.slice(2);
          const tokens: string[] = [];
          if (keys.length > 0) tokens.push(keys);
          if (driverPointerMoved) {
            tokens.push(`MouseX=${driverPointerX}`, `MouseY=${driverPointerY}`);
            driverPointerMoved = false;
          }
          if ((driverPointerButtons & 1) !== 0) tokens.push("Mouse0");
          if ((driverPointerButtons & 2) !== 0) tokens.push("Mouse2");
          if ((driverPointerButtons & 4) !== 0) tokens.push("Mouse1");
          if ((driverPointerButtons & 8) !== 0) tokens.push("Mouse3");
          if ((driverPointerButtons & 16) !== 0) tokens.push("Mouse4");
          ctx.input.driverLine = tokens.join(",");
          break;
        }
        if (quit) break;
      }
      ctx.input.waitingForState = settle > 0 || waiting;
      // core FixedStepLoop.advance: a live clock banks wall time, clamped to MAX_PHYSICS_DELTA_SECONDS,
      // and runs whole 1/60 steps, at most MAX_STEPS a frame. One step per frame ran the game slow
      // below 60 fps and fast above it. A fixed-step replay and a settle still take exactly one.
      let steps = 1;
      if (!clock) {
        const now = playerClock();
        if (lastClock < 0) {
          // Run one initial tick on the first live frame so the first rendered image has updated transforms.
          lastClock = now;
          steps = driver || game.paused || ticks > 0 ? 0 : 1;
        } else {
          banked += Math.min(Math.max(0, now - lastClock), MAX_PHYSICS_DELTA_SECONDS);
          lastClock = now;
          steps = 0;
          while (banked + Number.EPSILON >= dt && steps < MAX_STEPS) {
            banked -= dt;
            steps++;
          }
          if (steps === MAX_STEPS && banked >= dt) banked = 0;
        }
      }
      stepSimulation(steps, active, settle > 0 && held.warming);
      if (settle > 0) {
        settle--;
        frame--;
        continue;
      }
    }
    ctx.alpha = clock || game.paused ? 1 : Math.max(0, Math.min(1 - Number.EPSILON, banked / dt));
    if (frame > warmup) game.finishFrame?.();
    // As core's frame loop: ctx.beforeRender runs on every world draw, render-only warmup included.
    game.beforeRender?.();
    ctx.scene.__tnUpdateMatrixWorld(false, true);
    tslUpdateReferences(ctx.camera, ctx.scene, frame + waited);
    let pixels = render(ctx.scene, ctx.camera);
    if (!pixels) throw new Error("TN_PLAYER_RENDER");
    active.render(ctx);
    // Core's snapshot is taken after the world pass (game-frame-loop.ts:754-757), so the state a
    // ctx.beforeRender callback or Scene.render wrote is published this frame rather than the next.
    // Warmup frames publish nothing, as finishFrame before them.
    if (frame > warmup) game.flushState?.();
    const layer = ctx.canvasLayer;
    if (layer.opaque) {
      layer.scene.updateMatrixWorld();
      pixels = render(layer.scene, layer.camera);
    } else if (layer.scene.children.length) {
      // core game-frame-loop.ts: a transparent layer (a canvas HUD) composites over the world frame.
      layer.scene.updateMatrixWorld();
      if (!playerRenderOverlay(layer.scene.handle.id, layer.camera.handle.id))
        throw new Error("TN_PLAYER_OVERLAY");
    }
    if (!pixels) throw new Error("TN_PLAYER_RENDER");
    const presented = playerPresent();
    if (presented === 3) break;
    if (!presented) throw new Error("TN_PLAYER_PRESENT");
    flushAnimationFrames(playerClock() * 1000);
    ctx.startup.presented();
    // Run startup callbacks while the first scene and its physics world are still live.
    if (frame === 1) {
      await ctx.startup.whenFrameworkReady();
      if (ctx.startup.phase === "ready") await ctx.startup.whenReady();
    }
    if (waiting && frame > warmup) {
      // Poll after one neutral simulation tick without consuming a planned frame.
      waited++;
      frame--;
    } else {
      if (checkpoint < checkpoints.length && checkpoints[checkpoint] === frame) {
        // The V8 resource observer flushes explicitly. Ordinary checkpoints read
        // only what has already reached the HUD at the configured cadence.
        if (sample === "1") game.state?.flush?.();
        const state = game.state?.getPublishedState();
        if (state === undefined) throw new Error("TN_PLAYER_CHECKPOINT_STATE");
        console.log(`TN_PLAYER_CHECKPOINT ${JSON.stringify({ frame, state })}`);
        checkpoint++;
      }
      if (presented === 2) {
        if (frame === frames || frames < 100000) console.log(`frame ${frame} presented`);
      } else console.log(`frame ${frame} pixels ${pixels}`);
    }
    // Drain a host timer turn only when background loaders, addInSlices, or window timers are pending;
    // otherwise flush microtasks without sleeping ~1 ms in libuv when the turn queue is empty.
    if (ctx.startup.phase === "ready") {
      if (hostPendingWork()) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      } else {
        await Promise.resolve();
      }
    }
  }
  if (active !== null) {
    if (!playerDrain()) throw new Error("TN_SCRIPTW_DRAIN");
    active.frame = undefined;
    phase.clear();
    active.exit(ctx);
    game.clearEntities?.();
    game.physics?.exit();
  }
  game.physics?.dispose();
  tslRelease();
  if (checkpoint !== checkpoints.length) throw new Error("TN_PLAYER_CHECKPOINT_MISSING");
}
