/**
 * Scriptw's generated `AnimationPlayer` against core's own player, in one process.
 *
 * The rig a native game runs is text that rig.mjs generates, so this spec transpiles that text and
 * binds it to three's classes plus the one engine call it makes (`playerAnimationTick`). Core's
 * player is the reference: it is what `@threenative/core` does in V8, and every observable below
 * comes from running it, not from a number written by hand.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Box3,
  BufferAttribute,
  Camera,
  LoopOnce,
  LoopRepeat,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  SkinnedMesh,
  Vector3,
  VectorKeyframeTrack,
} from "three";
import ts from "typescript";
import { expect, it } from "vitest";
import { AnimationPlayer as CoreAnimationPlayer } from "../../core/src/animation.js";
// @ts-expect-error The spike generator has no declarations.
import { rigSource } from "../spikes/scriptc/rig.mjs";

interface IScriptwPlayer {
  play(name: string, options?: { fade?: number; mode?: "loop" | "once"; speed?: number }): void;
  update(dt: number, force?: boolean): void;
  stop(): void;
  dispose(): void;
  readonly current: string | undefined;
  readonly finished: boolean;
  readonly advancedFrames: number;
  readonly posed: boolean;
  readonly stride: Record<string, number | boolean>;
  readonly updateRate: "auto" | number;
  readonly updateRateReport: Record<string, unknown>;
  readonly mixer: AnimationMixer;
}

interface IScriptwOptions {
  readonly root: Object3D;
  readonly clips?: readonly AnimationClip[];
  readonly requiredClips?: readonly string[] | Readonly<Record<string, string>>;
  readonly updateRate?: "auto" | number;
  readonly strideSync?: boolean;
}

interface IScriptwModule {
  readonly AnimationPlayer: new (options: IScriptwOptions) => IScriptwPlayer;
  prepareAnimation(scene: object, camera: object, scale: number): void;
  flushAnimationTicks(): void;
}

/**
 * The generated module, evaluated against three's classes.
 *
 * A posed tick advances the mixer through the action the descriptor named and reports that it
 * changed; a held tick measures only. That is the whole contract a banded, single-clip rig uses.
 */
function scriptwAnimationPlayer(): IScriptwModule {
  // @ts-expect-error The spike generator has no declarations.
  const source = rigSource((name: string) => {
    const path = resolve("packages/core/src", `${name}.ts`);
    return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true)
      .statements;
  });
  const body = ts
    .transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(/import\s*\{[^}]*\}\s*from\s*"\.\/gen\/bindings\.js";/u, "")
    .replace(/^export /gmu, "");
  // Core hands its rate state to the engine by root id; the native kit's root carries the same seam.
  Object.defineProperty(Object3D.prototype, "__trackAnimationRate", {
    configurable: true,
    value(this: { __rateId?: number }, id: number) {
      this.__rateId = id;
    },
  });
  // The engine names objects by handle; the generated player reads `.handle.id` off each one.
  const named: object[] = [];
  for (const type of [AnimationMixer.prototype, AnimationAction.prototype, Object3D.prototype])
    Object.defineProperty(type, "handle", {
      configurable: true,
      get(this: object) {
        let handle = (this as { __handle?: { id: number } }).__handle;
        if (handle === undefined) {
          handle = { id: named.length };
          named.push(this);
          Object.defineProperty(this, "__handle", { value: handle, configurable: true });
        }
        return handle;
      },
    });
  const globals = {
    AnimationAction,
    AnimationClip,
    AnimationMixer,
    Camera,
    LoopOnce,
    LoopRepeat,
    SkeletonUtils: {},
    VectorKeyframeTrack,
    Object3D,
    Vector3,
    Box3,
    Mesh,
    SkinnedMesh,
    Bone: Object3D,
    Quaternion,
    BufferAttribute,
    Matrix4,
    normaliseToMetres: () => undefined,
    playerAnimationTick: (
      mixerHandle: number,
      actionHandle: number,
      _body: number,
      dt: number,
      _speed: number,
      _rate: number,
      _sync: boolean,
      _reset: boolean,
      step: boolean,
      out: Uint8Array,
    ) => {
      const result = new Float64Array(out.buffer, out.byteOffset, 3);
      const mixer = named[mixerHandle] as AnimationMixer;
      const action = named[actionHandle] as AnimationAction;
      if (step) {
        const before = mixer.time;
        action.play();
        mixer.update(dt);
        result[2] = mixer.time === before ? 0 : 2;
      }
      return 1;
    },
  };
  const factory = new Function(
    "__g",
    `const {${Object.keys(globals).join(",")}} = __g;
     ${body}
     return {AnimationPlayer, prepareAnimation, flushAnimationTicks};`,
  ) as (g: object) => IScriptwModule;
  return factory(globals);
}

interface IPairedOptions {
  readonly updateRate?: "auto" | number;
  readonly strideSync?: boolean;
}

/** One rig, both players: the same clips, the same frames, the same requested band. */
function pairedRigs({ updateRate, strideSync }: IPairedOptions = {}) {
  const build = () => {
    const root = new Object3D();
    const child = new Object3D();
    child.name = "child";
    root.add(child);
    const clip = new AnimationClip("walk", 1, [
      new VectorKeyframeTrack("child.position", [0, 1], [0, 0, 0, 10, 0, 0]),
    ]);
    return { root, child, clip };
  };
  const coreParts = build();
  const core = new CoreAnimationPlayer({
    root: coreParts.root,
    clips: [coreParts.clip],
    updateRate,
    strideSync,
  });
  const module = scriptwAnimationPlayer();
  const scriptwParts = build();
  const scriptw = new module.AnimationPlayer({
    root: scriptwParts.root,
    clips: [scriptwParts.clip],
    updateRate,
    strideSync,
  });
  return { core, coreParts, scriptw, scriptwParts, module };
}

/** The scene's band pass, as rig.mjs reads it: [rig offset, poses in N] pairs. */
function bandScene(rate: number): object {
  return { __bandAnimation: () => [0, rate] };
}

it("honours the named updateRate override the animation-rate convention documents", () => {
  // core/src/animation.ts:774 — an explicit `updateRate` replaces the measured band, so `1` poses
  // every frame however far away the camera put the rig. `updateRateReport` (:745) says so.
  // The authored rate, so the only thing under test is how often the pose is evaluated.
  const { core, coreParts, scriptw, scriptwParts, module } = pairedRigs({
    updateRate: 1,
    strideSync: false,
  });
  core.play("walk");
  scriptw.play("walk");
  const camera = { matrixWorldAutoUpdate: false };
  const advanced: [number, number][] = [];
  for (let frame = 1; frame <= 4; frame += 1) {
    module.prepareAnimation(bandScene(8), camera, 1);
    core.update(0.1);
    scriptw.update(0.1);
    module.flushAnimationTicks();
    advanced.push([core.advancedFrames, scriptw.advancedFrames]);
  }
  expect(scriptw.updateRate).toBe(core.updateRate);
  expect(scriptw.updateRateReport).toEqual(core.updateRateReport);
  expect(scriptw.advancedFrames).toBe(core.advancedFrames);
  expect(scriptwParts.child.position.x).toBeCloseTo(coreParts.child.position.x, 9);
  expect(advanced).toEqual([
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
  ]);
});

it("stops a rig and disposes it the way core does", () => {
  // core/src/animation.ts:1716 stop() clears the clip, the mode, the fade, the blend, the counters
  // and the stride; :1752 dispose() runs it before uncaching the root.
  const { core, coreParts, scriptw, scriptwParts, module } = pairedRigs({ strideSync: false });
  // The frame loop's settle: rig.mjs queues a steady loop's tick and kit.mjs flushes it after the
  // game's update, so every step below is one frame.
  const frame = (dt: number) => {
    core.update(dt);
    scriptw.update(dt);
    module.flushAnimationTicks();
  };
  for (const player of [core, scriptw]) player.play("walk");
  frame(0.25);
  const expectSame = () => {
    expect({
      current: scriptw.current,
      finished: scriptw.finished,
      advancedFrames: scriptw.advancedFrames,
      inUse: scriptw.mixer.stats.actions.inUse,
      stride: scriptw.stride,
    }).toEqual({
      current: core.current,
      finished: core.finished,
      advancedFrames: core.advancedFrames,
      inUse: core.mixer.stats.actions.inUse,
      stride: core.stride,
    });
  };

  expect(scriptw.stop).toBeTypeOf("function");
  core.stop();
  scriptw.stop();
  expectSame();
  // A stopped rig holds the pose it last posed; the next play restarts the clip from zero.
  core.play("walk");
  scriptw.play("walk");
  frame(0.25);
  expect(scriptwParts.child.position.x).toBeCloseTo(coreParts.child.position.x, 9);

  core.dispose();
  scriptw.dispose();
  expectSame();
});
