/**
 * The adapter between a vendored effect and the engine: it checks the overrides, feeds the clock,
 * builds the shaders that the effect asked for and releases everything that the effect made.
 */
import { type Camera, Color, type ColorRepresentation, Object3D, Vector3 } from "three";
import { type IRandomState, prepareShaders, randomFrom } from "../glsl/material.js";
import { VolumeEffect } from "../volumes/effect.js";

/** What every vendored `createEffect` returns, plus the moves that some of them have. */
export interface IDonorEffect {
  readonly group: Object3D;
  readonly finished?: boolean;
  update(delta: number): void;
  setOptions(options: Readonly<Record<string, unknown>>): void;
  reset(): void;
  dispose(): void;
  stop?(): void;
}

type DonorMoves = IDonorEffect & Record<string, unknown>;

type Range = readonly [initial: number | undefined, min: number, max: number];
/** A number with its range, a colour, a switch, or a choice that starts with the stock one. */
type Control = Range | string | boolean | readonly string[];
type Values = Readonly<Record<string, unknown>>;

export interface ILibraryEntry {
  readonly name: string;
  /** Metres across, measured over the whole life of the stock effect. */
  readonly reach: number;
  /** Where the donor draws the floor under its origin. The effect stands with that floor at 0. */
  readonly floor?: number;
  readonly seed: number;
  readonly loops: boolean;
  /** The game functions that this effect answers to, by their donor names. */
  readonly moves: readonly string[];
  readonly controls: Readonly<Record<string, Control>>;
  readonly make: (options: Values, seed: number) => IDonorEffect;
}

type ValueOf<C> = C extends boolean
  ? boolean
  : C extends Range
    ? number
    : C extends string
      ? ColorRepresentation
      : C extends readonly (infer E)[]
        ? E
        : never;

/** The controls of one effect that can change while it plays. */
export type LibraryControls<E extends ILibraryEntry = ILibraryEntry> = {
  readonly [K in keyof E["controls"] as K extends "density" ? never : K]?: ValueOf<
    E["controls"][K]
  >;
} & ("density" extends keyof E["controls"]
  ? {
      /** Multiplier on the number of particles and secondary parts. Default: 1. */
      readonly amount?: number;
    }
  : unknown);

/** Every named override of one effect. */
export type LibraryOverrides<E extends ILibraryEntry = ILibraryEntry> = LibraryControls<E> & {
  /** Picks the random layout. Two new effects with one seed play the same frames. */
  readonly seed?: number;
  /** Multiplier on every duration, so the effect plays slower above 1. Default: 1. */
  readonly lifetime?: number;
};

const bad = (effect: string, what: string): never => {
  throw new RangeError(`TN_VFX_LIBRARY: ${effect}: ${what}`);
};

function numberOf(effect: string, name: string, value: unknown, min: number, max: number): number {
  if (typeof value === "number" && value >= min && value <= max) return value;
  return bad(effect, `${name} must be a number from ${min} to ${max}, got ${String(value)}.`);
}

const isRange = (control: Control): control is Range =>
  Array.isArray(control) && typeof control[1] === "number";

function checked(effect: string, name: string, control: Control, value: unknown): unknown {
  if (isRange(control)) return numberOf(effect, name, value, control[1], control[2]);
  if (typeof control === "boolean")
    return typeof value === "boolean" ? value : bad(effect, `${name} must be true or false.`);
  if (typeof control === "string") {
    const color = new Color(Number.NaN, 0, 0);
    if (value !== undefined && value !== null) color.set(value as ColorRepresentation);
    return Number.isNaN(color.r)
      ? bad(effect, `${name} must be a colour, got ${String(value)}.`)
      : `#${color.getHexString()}`;
  }
  return (control as readonly unknown[]).includes(value)
    ? value
    : bad(effect, `${name} must be one of ${control.join(", ")}, got ${String(value)}.`);
}

/** The donor options for a set of overrides. An unknown name or a wrong value throws. */
function optionsOf(entry: ILibraryEntry, overrides: Values): Record<string, unknown> {
  const { name: effect, controls } = entry;
  const options: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined || name === "seed" || name === "lifetime") continue;
    const density = controls.density as Range | undefined;
    if (name === "amount" && density?.[0] !== undefined) {
      const [stock, min, max] = density;
      options.density = stock * numberOf(effect, name, value, min / stock, max / stock);
      continue;
    }
    const control = Object.hasOwn(controls, name) ? controls[name] : undefined;
    if (control === undefined || name === "density") {
      const known = Object.keys(controls).map((key) => (key === "density" ? "amount" : key));
      return bad(effect, `unknown override "${name}". Use ${known.join(", ")}, seed, lifetime.`);
    }
    options[name] = checked(effect, name, control, value);
  }
  return options;
}

function stockOf(entry: ILibraryEntry): Record<string, unknown> {
  const stock: Record<string, unknown> = {};
  for (const [name, control] of Object.entries(entry.controls)) {
    const value = Array.isArray(control) ? control[0] : control;
    if (value !== undefined) stock[name] = value;
  }
  return stock;
}

/** The longest step that the vendored simulations are stable with. */
const STEP = 1 / 30;
/** The moves that have a method of their own on `LibraryEffect`. */
const NAMED = /^(hit|setDirection|setEndpoints|attachWeapon|detachWeapon|setProgress)$/;

const none = (): void => {};
const unhooked = /* @__PURE__ */ (() => new Object3D().onBeforeRender)();
type Point = Vector3 | readonly [number, number, number];

/** The donors read `x`, `y` and `z`, and ignore anything else without a word. */
function vectorOf(effect: string, name: string, point: Point): Vector3 {
  const vector = point instanceof Vector3 ? point : new Vector3(...point);
  if (vector.toArray().every(Number.isFinite)) return vector;
  return bad(effect, `${name} needs three finite numbers.`);
}

/**
 * One stylized spell effect. `ctx.add(effect)` drives it from the game clock, and leaving the scene
 * releases it. Without `ctx`, call `update(seconds)` each frame and `dispose()` at the end.
 * @situation replay, stop, recolour, aim or attach a stylized spell effect while the game runs
 * @situation know when a one-shot spell effect has finished, to remove it or to play it again
 * @constraint Make one with its factory, such as `createEnergyShield`.
 * @constraint An effect with a ground part has its ground at its origin: place it at the height of the floor.
 * @constraint Its first creation builds the shaders. For a spell that the player casts often, keep one effect and call `reset()`.
 * @constraint A new effect with the same seed plays the same frames. `reset()` and a seek back may draw a new variation, as each cast does in the donor.
 * @constraint A move that the effect does not have throws `TN_VFX_LIBRARY`. The factory of each effect lists its moves.
 * @override paused, seed
 * @example const shield = ctx.add(createEnergyShield()); shield.set({ colorPrimary: "#ff5533" }); if (shield.finished) shield.reset();
 */
export class LibraryEffect<E extends ILibraryEntry = ILibraryEntry> extends VolumeEffect {
  readonly #entry: E;
  readonly #donor: DonorMoves;
  readonly #random: IRandomState;
  #scale: number;
  #shown = 0;
  #camera: Camera | undefined;
  readonly #hooks: ((renderer: unknown, scene: unknown, camera: Camera) => void)[] = [];
  /** What the hooks read of a renderer: a frame number, to work once per frame. */
  readonly #frame = { info: { render: { frame: 0 } } };

  constructor(entry: E, overrides: LibraryOverrides<E>) {
    const values = overrides as Values;
    const seed = numberOf(entry.name, "seed", values.seed ?? entry.seed, -(2 ** 31), 2 ** 31);
    const options = { ...stockOf(entry), ...optionsOf(entry, values) };
    super(entry.name, { seed, lifetime: overrides.lifetime });
    this.#entry = entry;
    this.#random = { at: seed };
    this.#scale = this.#sizeOf(options);
    this.#donor = randomFrom(this.#random, () => entry.make(options, seed)) as DonorMoves;
    const stand = new Object3D();
    stand.position.y = -(entry.floor ?? 0);
    this.add(stand.add(this.#donor.group));
    this.#prepare();
  }

  get reach(): number {
    return this.#entry.reach * this.#scale;
  }
  /** True when a one-shot effect has played to its end. A looping effect ends after `extinguish()`. */
  get finished(): boolean {
    return this.#donor.finished === true;
  }
  /** False for an effect that plays once. */
  get loops(): boolean {
    return this.#entry.loops;
  }

  /**
   * Every named override of this effect: `[stock, min, max]` for a number, the stock colour, a
   * switch, or the choices with the stock one first. An editor can build its controls from it.
   */
  get ranges(): Readonly<Record<string, Control>> {
    const { density, ...rest } = this.#entry.controls as Record<string, Control>;
    if (density === undefined || !isRange(density) || density[0] === undefined) return rest;
    return { ...rest, amount: [1, density[1] / density[0], density[2] / density[0]] };
  }

  /** Change named controls while the effect plays. */
  set(controls: LibraryControls<E>): this {
    if (this.released) return this;
    const options = optionsOf(this.#entry, controls as Values);
    if (options.size !== undefined) this.#scale = this.#sizeOf(options);
    this.#run(() => this.#donor.setOptions(options));
    return this;
  }

  /** Play the contact of the effect, at a world position and with the normal of the surface. */
  hit(point?: Point, normal?: Point): this {
    return this.#move(
      "hit",
      point && vectorOf(this.name, "hit", point),
      normal && vectorOf(this.name, "hit", normal),
    );
  }
  /** Turn a projectile to a direction. */
  point(direction: Point): this {
    return this.#move("setDirection", vectorOf(this.name, "point", direction));
  }
  /** Place the two ends of a beam, in the space of the effect. */
  connect(from: Point, to: Point): this {
    return this.#move(
      "setEndpoints",
      vectorOf(this.name, "connect", from),
      vectorOf(this.name, "connect", to),
    );
  }
  /** Draw a trail behind an object that the game moves, such as a sword. `undefined` lets it go. */
  attachTo(weapon: Object3D | undefined, options?: Values): this {
    if (weapon === undefined) return this.#move("detachWeapon");
    return this.#move("attachWeapon", weapon, options);
  }
  /** Drive a countdown by hand, from 0 to 1, instead of from the clock. */
  progress(share: number): this {
    return this.#move("setProgress", numberOf(this.name, "progress", share, 0, 1));
  }

  /** The other game functions of this effect, under the names that its factory lists. */
  get controls(): Readonly<Record<string, (...args: readonly unknown[]) => unknown>> {
    const found: Record<string, (...args: readonly unknown[]) => unknown> = {};
    for (const name of this.#entry.moves)
      if (!NAMED.test(name)) found[name] = (...args) => this.#call(name, args);
    return found;
  }

  override process(...args: Parameters<VolumeEffect["process"]>): void {
    this.#camera = args[1] ?? this.#camera;
    super.process(...args);
  }

  #sizeOf(options: Values): number {
    const [stock] = (this.#entry.controls.size as Range | undefined) ?? [];
    return stock === undefined ? 1 : (options.size as number) / stock;
  }

  #move(name: string, ...args: readonly unknown[]): this {
    if (!this.released) this.#call(name, args);
    return this;
  }

  #call(name: string, args: readonly unknown[]): unknown {
    const move = this.#entry.moves.includes(name) ? this.#donor[name] : undefined;
    if (typeof move !== "function") return bad(this.name, `this effect has no ${name}.`);
    return this.#run(() => Reflect.apply(move, this.#donor, args));
  }

  /** Calls into the donor with its own random numbers, then builds what it asked for. */
  #run<R>(call: () => R): R {
    const result = randomFrom(this.#random, call);
    this.#prepare();
    return result;
  }

  /**
   * Builds new shaders and takes over the `onBeforeRender` hooks. A hook on a mesh stops the engine
   * from batching it, and these hooks only copy the camera into uniforms: once per frame is enough.
   */
  #prepare(): void {
    prepareShaders(this.#donor.group);
    this.#donor.group.traverse((object) => {
      if (object.onBeforeRender === unhooked || object.onBeforeRender === none) return;
      const hook = object.onBeforeRender;
      this.#hooks.push((...args) => Reflect.apply(hook, object, args));
      object.onBeforeRender = none;
    });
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
    this.#run(() => {
      while (this.#shown < seconds) {
        const step = Math.min(STEP, seconds - this.#shown);
        this.#donor.update(step);
        this.#shown = seconds - this.#shown <= STEP ? seconds : this.#shown + step;
      }
    });
  }
  protected switched(lit: boolean): void {
    if (lit) this.#again();
    else if (this.#donor.stop !== undefined) this.#run(() => this.#donor.stop?.());
    // A one-shot without a fade of its own just goes.
    else this.#donor.group.visible = false;
  }
  protected restart(): void {
    this.#again();
    this.#shown = 0;
  }
  #again(): void {
    this.#random.at = this.seed;
    this.#donor.group.visible = true;
    this.#run(() => this.#donor.reset());
  }
  protected release(): void {
    this.#donor.dispose();
    this.#hooks.length = 0;
  }
}
