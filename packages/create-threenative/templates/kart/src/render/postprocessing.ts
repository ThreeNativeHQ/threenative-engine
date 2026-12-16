// Generated for you. This file wires two things together and decides nothing itself.
//
// `quality.ts`, in this folder, owns which overrides each tier adds to the engine's look.
// `WorldEnvironment` from ThreeNative core builds the chain and prints `TN_RENDER_CHAIN` and
// `TN_WORLD_ENVIRONMENT`, naming every stage as applied or refused **with a reason**, so a stage
// that silently no-op'd is never mistaken for one you turned off.
//
// To force one tier for one run — a desktop that is dropping frames, a capture you want to
// compare — pass it: `setupPost(renderer, scene, camera, { tier: "low" })`. Overriding does not
// silence the report: `TN_QUALITY_TIER` names the tier that ran either way.
import type { ISceneResourceOptions } from "@threenative/core";
import { type OutputRenderer, WorldEnvironment } from "@threenative/core";
import type { Camera, DirectionalLight, Scene } from "three";
import { type QualityTier, qualityPreset, resolveQualityTier } from "./quality.js";

import { temporalDetailRequested, temporalDetailStages } from "./temporalDetailStage.js";

type ProfileGlobals = typeof globalThis & {
  __THREENATIVE_PROFILE__?: { hostedSoftware?: unknown };
};

interface IPostEnvironment {
  godraysLight?: DirectionalLight;
  mobile?: boolean;
  /** The renderer named a software adapter; this game's answer is its `low` tier. */
  software?: boolean;
  /** The renderer's GPU family (`ctx.renderer.gpuClass?.class`); it picks the start tier. */
  gpuClass?: string;
  /** Forces a tier, ignoring `mobile`. An unknown name throws rather than falling back. */
  tier?: QualityTier;
}

/** The tier `setupPost` will run, for scenery that scales with it (the meadow's grass). */
export function postTier(environment: IPostEnvironment = {}): QualityTier {
  // The native production collector explicitly marks a software-only hosted smoke run; that run
  // takes the `low` look so its screenshot settles on a CPU adapter. An ordinary desktop is `high`.
  const hostedSoftware =
    (globalThis as ProfileGlobals).__THREENATIVE_PROFILE__?.hostedSoftware === true;
  return resolveQualityTier({
    mobile: environment.mobile,
    gpuClass: environment.gpuClass,
    software: environment.software,
    tier: environment.tier ?? (hostedSoftware ? "low" : undefined),
  });
}

export function setupPost(
  renderer: OutputRenderer,
  scene: Scene,
  camera: Camera,
  environment: ISceneResourceOptions & IPostEnvironment = {},
): { readonly tier: QualityTier; dispose(): void } {
  const hostedSoftware =
    (globalThis as ProfileGlobals).__THREENATIVE_PROFILE__?.hostedSoftware === true;
  const tier = postTier(environment);
  const source =
    environment.tier !== undefined ? "override" : hostedSoftware ? "hosted-software" : "platform";
  console.info(
    `TN_QUALITY_TIER ${tier} mobile=${environment.mobile === true} software=${
      environment.software === true
    } source=${source}`,
  );
  const settings = qualityPreset(tier);
  const detail = temporalDetailRequested(renderer, settings) ? temporalDetailStages() : [];
  const world = new WorldEnvironment({
    ...settings,
    authoredStageNames: [...(settings.authoredStageNames ?? []), ...detail.map(({ name }) => name)],
    authoredStages: () => detail,
  });
  const applied = world.apply(renderer, scene, camera, { godraysLight: environment.godraysLight });
  let disposed = false;
  const controller = {
    tier,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      applied.dispose?.();
    },
  };
  controller.dispose =
    environment.sceneResources?.own("post", controller.dispose, environment.ownership) ??
    controller.dispose;
  return controller;
}
