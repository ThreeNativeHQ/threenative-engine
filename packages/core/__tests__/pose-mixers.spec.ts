import {
  AnimationClip,
  AnimationMixer,
  Group,
  LoopOnce,
  Object3D,
  VectorKeyframeTrack,
} from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { poseMixers } from "../src/animation-batch.js";

const walk = new AnimationClip("walk", 1, [
  new VectorKeyframeTrack("hip.position", [0, 1], [0, 0, 0, 10, 0, 0]),
]);

const man = (x: number) => {
  const root = new Group();
  const hip = new Object3D();
  hip.name = "hip";
  root.position.x = x;
  root.add(hip);
  const mixer = new AnimationMixer(root);
  return { hip, mixer, action: mixer.clipAction(walk).play() };
};

afterEach(() => {
  Reflect.deleteProperty(globalThis, "__tnAnimationPose");
});

describe("poseMixers", () => {
  it("leaves every bone where its own clip time puts it, without a backend", () => {
    const crowd = [0, 100, 200].map(man);
    crowd.forEach(({ action }, i) => {
      action.time = 0.1 * (i + 1);
    });
    poseMixers(crowd.map(({ mixer }) => mixer));
    expect(crowd.map(({ hip }) => Math.round(hip.matrixWorld.elements[12] as number))).toEqual([
      1, 102, 203,
    ]);
  });

  it("steps the clips by delta and lets a finished clip report", () => {
    const { mixer, action } = man(0);
    action.setLoop(LoopOnce, 1);
    const finished = vi.fn();
    mixer.addEventListener("finished", finished);
    poseMixers([mixer], 0.4);
    expect(action.time).toBeCloseTo(0.4);
    poseMixers([mixer], 2);
    expect(finished).toHaveBeenCalledOnce();
  });

  it("hands the whole crowd to the backend in one call", () => {
    const crowd = [0, 1, 2, 3].map(man).map(({ mixer }) => mixer);
    const update = vi.spyOn(crowd[0] as AnimationMixer, "update");
    const backend = vi.fn(() => true);
    (globalThis as { __tnAnimationPose?: unknown }).__tnAnimationPose = backend;
    poseMixers(crowd, 0.02);
    poseMixers([]);
    expect(backend).toHaveBeenCalledExactlyOnceWith(crowd, 0.02);
    expect(update).not.toHaveBeenCalled();
  });

  it("poses mixers that the backend does not own itself", () => {
    const { hip, mixer, action } = man(0);
    (globalThis as { __tnAnimationPose?: unknown }).__tnAnimationPose = () => false;
    action.time = 0.5;
    poseMixers([mixer]);
    expect(hip.matrixWorld.elements[12]).toBeCloseTo(5);
  });
});
