/**
 * The adapter between a vendored effect and the engine: it feeds the clock, builds the shaders that
 * the effect asked for and releases everything that the effect made.
 */
import { type Camera, Object3D } from "three";
import { prepareShaders, seeded } from "../glsl/material.js";
import { VolumeEffect } from "../volumes/effect.js";

/** What every vendored `createEffect` returns. */
export interface IDonorEffect {
  readonly group: Object3D;
  update(delta: number): void;
  reset(): void;
  stop(): void;
  dispose(): void;
  readonly finished?: boolean;
  hit?(...args: readonly unknown[]): void;
}

/** The longest step that the vendored simulations are stable with. */
const STEP = 1 / 30;

const none = (): void => {};
const unhooked = new Object3D().onBeforeRender;

export class LibraryEffect extends VolumeEffect {
  readonly #make: () => IDonorEffect;
  #donor: IDonorEffect;
  #shown = 0;
  #camera: Camera | undefined;
  #hooks: ((renderer: unknown, scene: unknown, camera: Camera) => void)[] = [];
  /** What the hooks read of a renderer: a frame number, to work once per frame. */
  readonly #frame = { info: { render: { frame: 0 } } };

  constructor(name: string, make: () => IDonorEffect) {
    super(name, {});
    this.#make = make;
    this.#donor = seeded(this.seed, make);
    this.#attach();
  }
  get donor(): IDonorEffect {
    return this.#donor;
  }
  get reach(): number {
    return 6;
  }
  get finished(): boolean {
    return this.#donor.finished === true;
  }
  #attach(): void {
    this.add(this.#donor.group);
    this.#prepare();
  }

  /**
   * Builds new shaders and takes over the `onBeforeRender` hooks. A hook on a mesh stops the engine
   * from batching it, and these hooks only copy the camera into uniforms: once per frame is enough.
   */
  #prepare(): void {
    prepareShaders(this.#donor.group);
    this.#donor.group.traverse((object) => {
      if (object.onBeforeRender === unhooked || object.onBeforeRender === none) return;
      const hook = object.onBeforeRender as unknown as (...args: unknown[]) => void;
      this.#hooks.push((...args) => hook.apply(object, args));
      object.onBeforeRender = none;
    });
  }

  override process(...args: Parameters<VolumeEffect["process"]>): void {
    this.#camera = args[1] ?? this.#camera;
    super.process(...args);
  }

  protected override paint(): void {
    const camera = this.#camera;
    if (camera === undefined || this.#hooks.length === 0) return;
    camera.updateWorldMatrix(true, false);
    this.updateWorldMatrix(true, true);
    this.#frame.info.render.frame++;
    for (const hook of this.#hooks) hook(this.#frame, undefined, camera);
  }

  protected advance(seconds: number): void {
    if (seconds < this.#shown) this.restart();
    while (this.#shown < seconds) {
      const step = Math.min(STEP, seconds - this.#shown);
      this.#donor.update(step);
      this.#shown = seconds - this.#shown <= STEP ? seconds : this.#shown + step;
    }
    this.#prepare();
  }
  protected switched(lit: boolean): void {
    if (lit) this.#donor.reset();
    else this.#donor.stop();
  }
  protected restart(): void {
    this.#donor.reset();
    this.#shown = 0;
  }
  protected release(): void {
    this.#donor.dispose();
  }
}
