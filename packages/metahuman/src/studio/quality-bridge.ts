export type StudioQuality = "Epic" | "High" | "Medium";

/** Explicit overrides forwarded to the game's shared post chain. */
export interface IStudioLookOverrides {
  readonly tonemapMode?: "filmic" | "aces";
  readonly autoExposureEnabled?: boolean;
  readonly exposure?: number;
}

const tiers = { Epic: "high", High: "medium", Medium: "low" } as const;

/**
 * Maps studio profile names to the game's shared Unreal post-chain tiers with explicit look overrides.
 * @situation use the same filmic and metered exposure pipeline for studio previews as for the game
 * @requires npm i @threenative/metahuman
 * @example const options = studioQualityOptions("Epic", { autoExposureEnabled: false, exposure: 1 });
 */
export function studioQualityOptions(profile: StudioQuality, overrides: IStudioLookOverrides = {}) {
  if (!Object.hasOwn(tiers, profile)) throw new Error("Invalid studio quality profile");
  return { tier: tiers[profile], ...overrides };
}

const scales = [1, 0.86, 0.72, 0.625] as const;

/**
 * Returns a 120 Hz GPU timing controller with asymmetric hysteresis for render scale.
 * @situation adapt studio preview resolution from completed GPU timestamp queries
 * @requires npm i @threenative/metahuman
 * @example const resolutionScale = studioBudget().sample(gpuMilliseconds);
 */
export function studioBudget() {
  let rung = 0;
  let over = 0;
  let under = 0;
  return {
    sample(ms: number) {
      if (!Number.isFinite(ms) || ms < 0) return scales[rung];
      over = ms > 1000 / 120 ? over + 1 : 0;
      under = ms < 5.8 ? under + 1 : 0;
      if (over >= 4) {
        rung = Math.min(scales.length - 1, rung + 1);
        over = 0;
      }
      if (under >= 60) {
        rung = Math.max(0, rung - 1);
        under = 0;
      }
      return scales[rung];
    },
  };
}
