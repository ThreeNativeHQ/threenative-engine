import { type ICtx, Scene, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { AmbientLight, Color, Mesh, type Object3D } from "three";

declare const __TN_MODEL_ALIAS_MODE__: string;
const mode =
  typeof __TN_MODEL_ALIAS_MODE__ === "string"
    ? __TN_MODEL_ALIAS_MODE__
    : (new URLSearchParams(location.search).get("mode") ?? "aliases");
const paths = mode.startsWith("unique")
  ? ["unique-a/mesh.glb", "unique-b/mesh.glb"]
  : Array.from({ length: mode.startsWith("heavy") ? 12 : 2 }, (_, i) => `alias-${i}/mesh.glb`);
const bypass = mode.endsWith("bypass");
const expectedParses = mode.startsWith("unique") ? paths.length : bypass ? paths.length : 1;

type State = {
  bypassReason: string;
  decodeOk: boolean;
  expectedParses: number;
  frames: number;
  instantiateMs: number;
  parseMs: number;
  parses: number;
  peakBytes: number;
  requests: number;
  retainedBytes: number;
  survivor: boolean;
};

class Aliases extends Scene<State> {
  #models: { scene: Object3D }[] = [];
  #peakBytes = -1;

  override async load(ctx: ICtx<State>) {
    Object.assign(globalThis, { __TN_ASSET_TRACE__: true });
    const start = performance.now();
    const models = await Promise.all(
      paths.map((path) => ctx.assets.model<{ scene: Object3D }>(path)),
    );
    const elapsed = performance.now() - start;
    let instanceBytes = 0;
    for (const model of models)
      model.scene.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        instanceBytes += object.geometry.getAttribute("position").count * 24;
        instanceBytes += (object.geometry.index?.count ?? 0) * 2;
      });
    const stats = ctx.assets.modelDecode;
    if (!stats) throw new Error("Missing model parse diagnostics");
    this.#peakBytes = instanceBytes + stats.retainedBytes;
    console.info(
      `TN_MODEL_ALIAS_FIXTURE ${JSON.stringify({ ...stats, elapsed, mode, instanceBytes, peakBytes: this.#peakBytes })}`,
    );
    this.#models = models;
  }

  override enter(ctx: ICtx<State>) {
    const models = this.#models;
    ctx.scene.background = new Color(0x172233);
    ctx.scene.add(new AmbientLight(0xffffff, 2));
    ctx.camera.position.set(0, 0, 4);
    ctx.camera.lookAt(0, 0, 0);
    for (const [i, model] of models.entries()) {
      model.scene.position.set(i === 0 ? -1 : (i - 1) * 3, 0, 0);
      ctx.scene.add(model.scene);
    }
    const first = models[0];
    if (!first || !paths[0]) throw new Error("Missing first instance");
    ctx.scene.remove(first.scene);
    const released = ctx.assets.release("model", paths[0]);
    models.shift();
    const stats = ctx.assets.modelDecode;
    if (!stats) throw new Error("Missing model parse diagnostics");
    const survivor = released && models[0]?.scene.parent === ctx.scene;
    const parseCountOk = stats.parses === expectedParses;
    const retainedBytesOk =
      bypass || mode.startsWith("unique") ? stats.retainedBytes === 0 : stats.retainedBytes > 0;
    const reasonOk = bypass
      ? stats.reason === "assets.shareModelDecode is false"
      : stats.reason === undefined;
    const requestsOk = stats.requests === paths.length;
    console.info(
      `TN_MODEL_ALIAS_AFTER_RELEASE ${JSON.stringify({ ...stats, mode, releaseFirst: released, survivor })}`,
    );
    ctx.state.set({
      bypassReason: stats.reason ?? "",
      decodeOk: parseCountOk && retainedBytesOk && reasonOk && requestsOk,
      expectedParses,
      instantiateMs: stats.instantiateMs,
      parseMs: stats.parseMs,
      parses: stats.parses,
      peakBytes: this.#peakBytes,
      requests: stats.requests,
      retainedBytes: stats.retainedBytes,
      survivor,
    });
  }

  override update(ctx: ICtx<State>) {
    ctx.state.set({ frames: ctx.state.getState().frames + 1 });
  }
}

export default defineGame<State>({
  assets: { basePath: "/", ...(bypass ? { shareModelDecode: false } : {}) },
  initialState: {
    bypassReason: "",
    decodeOk: false,
    expectedParses: -1,
    frames: 0,
    instantiateMs: -1,
    parseMs: -1,
    parses: -1,
    peakBytes: -1,
    requests: -1,
    retainedBytes: -1,
    survivor: false,
  },
  plugins: [playtest()],
  scenes: { aliases: Aliases },
  start: "aliases",
});
