import { Scene, getPlatform, isMobile } from "@threenative/core";
import type { IPhysicsContext } from "@threenative/physics";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { prepareEnvironmentSample } from "../render/environmentSetup.js";
import { isWebGLFallbackRenderer } from "../render/quality.js";
import type { GameState } from "../state.js";
import { Sailing } from "./Sailing.js";

export class Boot extends Scene<GameState, IPhysicsContext> {
  static override readonly initialState = Sailing.initialState;

  // The sky's cloud noise is generated here, in the one method a scene is allowed to await, so that
  // `Sailing.enter` stays synchronous: a playtest runner asks the registry what this game can report
  // as soon as the start scene's `enter()` returns.
  override async load(ctx: Parameters<Sailing["enter"]>[0]): Promise<void> {
    primeCloudTextures(await ctx.assets.memo("clouds", () => cloudTextures()));
    await prepareEnvironmentSample(ctx.renderer.raw, {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    });
  }

  override enter(ctx: Parameters<Sailing["enter"]>[0]): void {
    void ctx.goto("sailing");
  }
}
