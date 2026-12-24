import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, Vector2, Vector3 } from "three";
import { float, mix, positionGeometry, smoothstep, uniform, varying, vec2, vec3 } from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import { type IVolumeOverrides, Ignition, type Rgb, VolumeEffect, tinted } from "./effect.js";
import {
  type Vec2,
  type Vec3,
  finite,
  flowMap,
  localEye,
  random,
  typed,
  vector,
  volumeSampler,
} from "./flow.js";

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;

/** Scene-linear colors of the side away from the sun and of the side that faces it. */
export interface ISmokePalette {
  readonly shade: Rgb;
  readonly lit: Rgb;
}

export interface IDistantSmokeSettings {
  readonly amount?: number;
  readonly palette?: ISmokePalette;
  /** How far the wind pushes the top, in metres along x and z. Default: a quarter of the height along x. */
  readonly wind?: Vec2;
  /** Direction to the sun. The side of the column that faces it is lighter. Default: [-1, 0, 0]. */
  readonly sun?: Vec3;
}

export interface IDistantSmokeOverrides extends IVolumeOverrides, IDistantSmokeSettings {
  readonly amount?: number;
  /** Metres from the fire to the thinned top. Default: 120. */
  readonly height?: number;
  /** Metres across at the foot. Default: 0.12 of the height. */
  readonly width?: number;
  /** Metres across at the top. Default: 0.76 of the height. */
  readonly topWidth?: number;
}

const PALETTE: ISmokePalette = { lit: [0.216, 0.224, 0.232], shade: [0.048, 0.053, 0.059] };
/** The card ends where the last puff has faded, above the nominal top. */
const TOP = 1.167;
/** The column starts this far below its origin, so the ground hides the end of the foot. */
const ROOT = 0.04;
/** Largest sideways push of the turbulence at the top, as a share of the height. */
const SWAY = 0.26;

/**
 * A tall smoke column on one card that turns to the camera: two triangles and four noise reads.
 * @situation thin out, blow over, recolor or put out a distant smoke column while the game runs
 * @constraint Make one with `createDistantSmoke`.
 * @example const smoke = ctx.add(createDistantSmoke()); smoke.set({ wind: [40, 10], amount: 0.6 });
 */
export class DistantSmokeEffect extends VolumeEffect {
  readonly #mesh: Mesh;
  readonly #material = new MeshBasicNodeMaterial({
    depthWrite: false,
    side: DoubleSide,
    transparent: true,
  });
  readonly #height: number;
  readonly #ignition = new Ignition(14, 6, 0, false);
  readonly #clock = uniform(0);
  readonly #opacity = uniform(1);
  readonly #half = uniform(1);
  readonly #wind = uniform(new Vector2());
  readonly #sun = uniform(new Vector3());
  readonly #shade = uniform(new Vector3());
  readonly #lit = uniform(new Vector3());
  readonly #foot: number;
  readonly #top: number;
  #amount = 1;
  /** Share of the smoke that the fire still feeds: 1 while lit, then down to 0. */
  #level = 1;

  constructor(name: string, overrides: IDistantSmokeOverrides) {
    super(name, overrides);
    const height = finite(overrides.height ?? 120, "height", 0.01, 1e5);
    this.#height = height * this.size;
    this.#foot = finite(overrides.width ?? height * 0.12, "width", 0, 1e5) / height / 2;
    this.#top = finite(overrides.topWidth ?? height * 0.76, "topWidth", 0, 1e5) / height / 2;
    this.#material.name = name;
    this.#build();
    const card = new BufferGeometry();
    card.setAttribute(
      "position",
      new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3),
    );
    card.setIndex([0, 1, 2, 0, 2, 3]);
    this.#mesh = new Mesh(card, this.#material);
    this.#mesh.name = name;
    // The vertex stage turns and sizes the card, so its stored bounds say nothing.
    this.#mesh.frustumCulled = false;
    this.add(this.#mesh);
    this.set({
      amount: overrides.amount ?? 1,
      palette: overrides.palette ?? PALETTE,
      sun: overrides.sun ?? [-1, 0, 0],
      wind: overrides.wind ?? [height * 0.25, 0],
    });
    this.update(0);
  }

  get reach(): number {
    return this.#height * TOP;
  }

  /** Change the strength, the colors, the wind or the sun while the smoke rises. */
  set({ amount, palette, sun, wind }: IDistantSmokeSettings): this {
    if (amount !== undefined) this.#amount = finite(amount, "amount", 0, 2);
    if (palette !== undefined) {
      this.#shade.value.fromArray(tinted(vector(palette.shade, 3, "palette.shade"), this.tint));
      this.#lit.value.fromArray(tinted(vector(palette.lit, 3, "palette.lit"), this.tint));
    }
    if (sun !== undefined) this.#sun.value.fromArray(vector(sun, 3, "sun")).normalize();
    if (wind !== undefined) {
      const lean = this.#wind.value.fromArray(vector(wind, 2, "wind"));
      lean.multiplyScalar(this.size / this.#height);
      this.#half.value = Math.max(this.#foot, this.#top) * 1.13 + lean.length() * TOP ** 2 + SWAY;
    }
    return this.#fade();
  }

  protected advance(t: number): void {
    // Hot smoke climbs a few metres each second at any size, so a taller column looks slower.
    this.#clock.value = (t * 0.72) / this.#height;
    this.#fade(t);
  }

  protected switched(lit: boolean, t: number): void {
    if (lit !== this.lit) this.#ignition.switch(lit, t);
  }

  protected restart(): void {
    this.#ignition.restart();
  }

  protected release(): void {
    this.#mesh.geometry.dispose();
    this.#material.dispose();
  }

  #fade(t?: number): this {
    if (t !== undefined) this.#level = this.#ignition.level(t, this.lit);
    this.#opacity.value = this.#amount * this.#level;
    this.#mesh.visible = this.#opacity.value > 0;
    return this;
  }

  #build(): void {
    const corner = typed<V3>(positionGeometry);
    const eye = localEye();
    // Turn about the column's own axis only: seen from any side it still stands upright.
    const side = typed<V3>(
      vec3(eye.z, 0, eye.x.negate())
        .add(vec3(1e-6, 0, 0))
        .normalize(),
    );
    // Across and up, as shares of the height.
    const place = typed<V2>(vec2(corner.x.mul(this.#half), corner.y.mul(TOP + ROOT).sub(ROOT)));
    this.#material.positionNode = side
      .mul(place.x)
      .add(vec3(0, place.y, 0))
      .mul(this.#height) as never;
    const q = typed<V2>(varying(place));
    const bend = typed<V2>(
      varying(vec2(this.#wind.dot(vec2(side.x, side.z)), this.#sun.dot(side))),
    );
    const flow = volumeSampler(flowMap());
    const [a, b] = [random(this.seed)(), random(this.seed + 1)()];
    const depth = this.#clock.mul(0.4).add(b);
    // The map holds about 0.15 to 0.85. Stretch it, so a puff has a dark edge and a clear gap.
    const noise = (x: F, y: F) =>
      flow(typed<V3>(vec3(x, y, depth)))
        .sub(0.5)
        .mul(1.7);
    const k = q.y;
    const warp = noise(q.x.mul(0.16).add(a), k.mul(0.126).add(b).sub(this.#clock.mul(0.5))).toVar();
    const near = noise(
      q.x.mul(0.41).add(warp.x.mul(0.15)).add(a),
      k.mul(0.41).add(warp.y.mul(0.15)).sub(this.#clock.mul(1.5)),
    ).x;
    const fine = noise(
      q.x.mul(2.2).add(warp.x.mul(0.5)).sub(a),
      k.mul(2.2).add(warp.y.mul(0.5)).sub(this.#clock.mul(5)),
    ).y;
    const wisp = noise(
      q.x.mul(6.3).add(warp.y.mul(0.8)).add(b),
      k.mul(6.3).add(warp.x.mul(0.8)).sub(this.#clock.mul(12)),
    ).z;
    const puff = near.mul(0.6).add(fine.mul(0.32)).add(wisp.mul(0.08)).toVar();
    const across = q.x
      .sub(k.mul(k).mul(bend.x))
      .sub(warp.x.mul(0.444).mul(k.max(0).add(0.03)))
      .div(
        float(this.#foot)
          .add(
            k
              .max(0)
              .pow(0.75)
              .mul(this.#top - this.#foot),
          )
          .max(1e-4),
      )
      .toVar();
    // Next to the fire the smoke is thick: no puff opens a gap there.
    const fed = smoothstep(0, 0.22, k).oneMinus().mul(0.45);
    const body = smoothstep(0, 0.42, across.abs().oneMinus().add(puff.mul(1.5)).add(fed).sub(0.15));
    const thinned = smoothstep(0.55, 1.05, k.add(puff.mul(0.5))).oneMinus();
    const light = across
      .mul(bend.y)
      .mul(0.5)
      .add(0.43)
      .sub(fed.mul(0.6))
      .add(puff.mul(1.6))
      .clamp(0, 1);
    this.#material.colorNode = mix(this.#shade, this.#lit, light) as never;
    this.#material.opacityNode = body
      .mul(thinned)
      .mul(smoothstep(-ROOT, -ROOT / 2, k))
      .mul(this.#opacity)
      .mul(0.9)
      .clamp(0, 1) as never;
  }
}

/**
 * A tall column of dark smoke on the horizon that billows, leans with the wind and thins out at the top.
 * @situation a smoke column rising on the horizon, far behind trees or hills
 * @situation smoke from a burning village, a crash site or a wildfire far away
 * @situation smoke over a battlefield in the background
 * @situation smoke from a far chimney, factory or campfire that marks a place on the skyline
 * @constraint It is one flat card, made to be seen from the ground at half its height away or more. For smoke that the player walks through, use `createSmoke`.
 * @constraint Set its position on the ground: the foot reaches 4% of the height below it, so the ground must hide it.
 * @constraint It is unlit: at night, darken it with `color` or `palette`. Scene fog applies.
 * @constraint `ctx.add(smoke)` drives the clock. Without `ctx`, call `smoke.update(seconds)` each frame.
 * @override height, width, topWidth, wind, sun, palette, amount, color, size, lifetime, seed
 * @example const smoke = ctx.add(createDistantSmoke({ height: 200, wind: [60, 0] })); smoke.position.set(-300, 0, -900);
 */
export function createDistantSmoke(overrides: IDistantSmokeOverrides = {}): DistantSmokeEffect {
  return new DistantSmokeEffect("distant smoke", overrides);
}
