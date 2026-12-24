// `@threenative/procedural-environment/meadow`: a ready look for core's `MeadowGrass3D`. Eight kinds
// of plant (fine grass, broad grass, rush, straw, weed, oat, foxtail, wildflowers) grow in patches
// from layered noise, bend in the wind and carry real seed heads and flowers near the eye. No image
// file and no alpha test: every blade is opaque geometry.
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  type DirectionalLight,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  type Object3D,
  RGBAFormat,
  RepeatWrapping,
  Vector3,
  Vector4,
} from "three";
import {
  Fn,
  attribute,
  float,
  mat4,
  mix,
  smoothstep,
  storage,
  texture,
  uint,
  uniform,
  varying,
  varyingProperty,
  vec2,
  vec4,
  wgslFn,
} from "three/tsl";
import { MeshBasicNodeMaterial, StorageBufferAttribute } from "three/webgpu";
import { type IMeadowPrototype, meadowRandom, readMeadowPlant } from "./meadow-plants.js";
import {
  type IFoliageStyle,
  type IMeadowStyle,
  LEAF_STYLE,
  STYLE,
  mergeMeadowStyle,
  packFoliageStyle,
  packMeadowStyle,
} from "./meadow-style.js";
import {
  BITS,
  BLADE,
  BLADE_COLOR,
  COLUMN,
  GROW,
  GUST,
  HALVES,
  HEAD,
  LEAF,
  LEAF_COLOR,
  LEAF_LIT_FRAGMENT,
  LEAF_LIT_VERTEX,
  LIT_FRAGMENT,
  LIT_VERTEX,
  OPEN_ROOT,
  OPEN_TRAITS,
  PLANT_POINT,
  POINT,
  SNORM,
  STEM,
  STEM_LIT,
  TUFT,
  UNORM,
} from "./meadow-wgsl.js";

// quality-allow: one alias for TSL nodes, whose types refuse the swizzles a kernel reads.
// biome-ignore lint/suspicious/noExplicitAny: three's TSL types refuse the swizzles a kernel reads.
type Kernel = Record<string, any>;
const nodes = (value: unknown): Kernel => value as Kernel;
/** A typed WGSL function called with nodes three's types cannot follow. */
const call = (source: string) => {
  // quality-allow: three types a linked function by its literal source, which is a template here.
  const linked = wgslFn(source) as unknown as (...values: unknown[]) => unknown;
  return (...args: unknown[]): Kernel => nodes(linked(...args));
};

/** Daylight the meadow is lit by. Colours are linear and may pass 1. */
export interface IMeadowLight {
  /** Toward the sun. Default a 36° sun, front left. */
  readonly sunDirection?: Vector3;
  readonly sunColor?: Color;
  readonly skyColor?: Color;
  /** Follows this light's direction and colour each frame, in place of the two sun values. */
  readonly sun?: DirectionalLight;
}

/**
 * One wind and one light for everything in a meadow; change a value at any time.
 * @situation make grass, bushes and trees move in the same wind and share one sun and sky color
 * @situation change wind strength or direction, sunset light or an overcast sky while the game runs
 * @requires npm i -D @threenative/procedural-environment
 * @example
 * const surroundings = new MeadowSurroundings({ sun });
 * const grass = meadowGrass({ surroundings });
 * surroundings.wind.z = 0.8; // a gale
 */
export class MeadowSurroundings {
  /** xz direction, strength, and unused. */
  readonly wind = new Vector4(Math.cos(0.5), Math.sin(0.5), 0.24, 0);
  readonly sunDirection = new Vector3(-0.6375, 0.5878, -0.4981);
  readonly sunColor = new Color(3.455, 2.909, 2.127);
  readonly skyColor = new Color(0.585, 0.696, 0.89);
  readonly noise: DataTexture;
  readonly #sun: DirectionalLight | undefined;
  readonly nodes: {
    readonly wind: Kernel;
    readonly sunDirection: Kernel;
    readonly sunColor: Kernel;
    readonly skyColor: Kernel;
  };

  constructor(light: IMeadowLight = {}) {
    if (light.sunDirection) this.sunDirection.copy(light.sunDirection).normalize();
    if (light.sunColor) this.sunColor.copy(light.sunColor);
    if (light.skyColor) this.skyColor.copy(light.skyColor);
    this.#sun = light.sun;
    this.noise = meadowNoise();
    this.nodes = {
      wind: nodes(uniform(this.wind)),
      sunDirection: nodes(uniform(this.sunDirection)),
      sunColor: nodes(uniform(this.sunColor)),
      skyColor: nodes(uniform(this.skyColor)),
    };
  }

  /** Copies the followed light. The grass calls it before each dispatch. */
  update(): void {
    const sun = this.#sun;
    if (sun === undefined) return;
    this.sunDirection.copy(sun.position).sub(sun.target.position).normalize();
    this.sunColor.copy(sun.color).multiplyScalar(sun.intensity);
  }

  /** Four tiling noise channels at `xz * scale + offset`, always mip 0 so any stage may read it. */
  sample(xz: Kernel, scale: number, offset = 0): Kernel {
    return nodes(texture(this.noise, xz.mul(scale).add(offset) as never).level(float(0)));
  }

  /** The two gust layers at a point: (gust, flutter). */
  gust(xz: Kernel, clock: Kernel): Kernel {
    const drift = (speed: number): Kernel => this.nodes.wind.xy.mul(clock).mul(speed);
    const wide = nodes(
      texture(this.noise, xz.mul(0.011).sub(drift(0.035)) as never).level(float(0)),
    ).a;
    const fine = nodes(
      texture(this.noise, xz.mul(0.05).sub(drift(0.09)).add(0.37) as never).level(float(0)),
    ).b;
    return nodes(vec2(wide, fine));
  }

  /** The light a shading function takes: eye, sun direction, sun, sky. */
  lightColumns(eye: Kernel): Kernel {
    const { skyColor, sunColor, sunDirection } = this.nodes;
    return nodes(
      mat4(
        vec4(eye.xyz, 0),
        vec4(sunDirection as never, 0),
        vec4(sunColor as never, 0),
        vec4(skyColor as never, 0),
      ),
    );
  }
}

export interface IMeadowGrassOptions extends IMeadowLight {
  /** Shared with `meadowFoliage` so grass and bushes stand in one wind and one light. */
  readonly surroundings?: MeadowSurroundings;
  /** The look's own values, or one of `MEADOW_STYLES`. Default the stock meadow. Live through `set`. */
  readonly style?: IMeadowStyle;
  /** Multiplies the blade and ground colour at a point (vec2 metres): a painted map, a scorch mark. */
  readonly tint?: (xz: Kernel) => Kernel;
  /** Adds tallness 0..1 at a point (noise is 5-20 m patches), where the game wants a high stand. */
  readonly tall?: (xz: Kernel, noise: Kernel) => Kernel;
  /** Adds dryness at a point the same way: a worn path, a hot slope, a burn. */
  readonly dry?: (xz: Kernel, noise: Kernel) => Kernel;
  /** Shade 0..1 at a ground point, such as `LeafFoliage3D.groundShade`. */
  readonly shade?: (xz: Kernel) => Kernel;
  /** The last step on a lit colour: fog or a grade. Default none, so scene fog and tone apply. */
  readonly finish?: (color: Kernel, world: Kernel) => Kernel;
  /** Most blades drawn per level near to far, then seed heads. Default [90000, 200000, 420000, 24000]. */
  readonly capacity?: readonly [number, number, number, number];
}

const fn = {
  bits: call(BITS),
  blade: call(BLADE),
  bladeColor: call(BLADE_COLOR),
  column: call(COLUMN),
  grow: call(GROW),
  gust: call(GUST),
  halves: call(HALVES),
  head: call(HEAD),
  leaf: call(LEAF),
  leafColor: call(LEAF_COLOR),
  leafFragment: call(LEAF_LIT_FRAGMENT),
  leafVertex: call(LEAF_LIT_VERTEX),
  litFragment: call(LIT_FRAGMENT),
  litVertex: call(LIT_VERTEX),
  openRoot: call(OPEN_ROOT),
  openTraits: call(OPEN_TRAITS),
  plantPoint: call(PLANT_POINT),
  point: call(POINT),
  snorm: call(SNORM),
  stem: call(STEM),
  stemLit: call(STEM_LIT),
  tuft: call(TUFT),
  unorm: call(UNORM),
};
/** Metres to the end of the first and second level. */
const LOD_ENDS = [8.5, 26] as const;
/** Metres to the last seed head. */
const HEAD_END = 12;
/** Rows of quads of each blade level; the last row is the tip. */
const ROWS = [7, 3, 1] as const;

const columns = (...of: readonly [Kernel, Kernel, Kernel, Kernel]): Kernel =>
  // quality-allow: three types mat4's columns as its own node classes; a Kernel is any of them.
  nodes(mat4(...(of as unknown as [never, never, never, never])));

/**
 * A vertex stage that runs once. `run` returns the position and the vec4s the pixels read; with a
 * `varying` each instead, the shader would run the whole plant function again for every one of them.
 */
function vertexStage(
  count: number,
  run: () => readonly [position: Kernel, ...out: Kernel[]],
): readonly [position: Kernel, ...out: Kernel[]] {
  const out = Array.from({ length: count }, (_, k) =>
    nodes(varyingProperty("vec4", `meadowOut${k}`)),
  );
  const position = Fn(() => {
    const [at, ...values] = run();
    if (values.length !== count)
      throw new Error(`Meadow vertex stage: ${values.length} outputs for ${count} slots.`);
    values.forEach((value, k) => (out[k] as Kernel & { assign(v: Kernel): void }).assign(value));
    return at as never;
  })();
  return [nodes(position), ...out];
}

/** Packed style rows on the GPU: written when a style changes, never per frame. */
class StyleRows {
  readonly #rows: StorageBufferAttribute;
  // One node: each `storage()` call would be a binding of its own.
  readonly #node: Kernel;
  constructor(count: number) {
    this.#rows = new StorageBufferAttribute(new Float32Array(count * 4), 4);
    this.#node = nodes(storage(this.#rows, "vec4"));
  }
  write(pack: (rows: Float32Array) => void): void {
    pack(this.#rows.array as Float32Array);
    this.#rows.needsUpdate = true;
  }
  /** vec4: one row, by number or by a node a thread computes. */
  read(row: number | Kernel): Kernel {
    return this.#node.element(typeof row === "number" ? uint(row) : row);
  }
}

/**
 * Near blades and leaves cover each other many times over, so the engine draws their depth first and
 * shades only the ones in front. Upstream three has no such pass and ignores the flag.
 */
function nearFirst<T extends object>(material: T, level: number): T {
  return level === 0 ? Object.assign(material, { depthPrepass: true }) : material;
}

/** A blade as (side, row, 0): a strip of `rows` quads closed by one tip triangle. */
function bladeGeometry(rows: number): BufferGeometry {
  const at: number[] = [];
  const index: number[] = [];
  for (let vertex = 0; vertex <= rows * 2; vertex += 1)
    at.push((vertex & 1) * 2 - 1, vertex >> 1, 0);
  for (let vertex = 0; vertex < rows * 2 - 1; vertex += 1)
    index.push(vertex, vertex + 1, vertex + 2);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(at), 3));
  geometry.setIndex(index);
  return geometry;
}

/** 14 kites of two triangles; a vertex knows only its own number. */
function headGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  const at = Float32Array.from({ length: 84 * 3 }, (_, k) => (k % 3 === 0 ? k / 3 : 0));
  geometry.setAttribute("position", new BufferAttribute(at, 3));
  geometry.setIndex(Array.from({ length: 84 }, (_, k) => k));
  return geometry;
}

/**
 * A realistic mixed meadow for `MeadowGrass3D`: eight kinds of plant in natural patches, with wind,
 * light through the blades, seed heads and wildflowers.
 *
 * @situation realistic grass, a meadow or a field of tall grass that covers the whole ground
 * @situation wild grass with seed heads and wildflowers that bends in the wind
 * @situation change grass height, color, dryness, plant mix or flowers while the game runs, by season or biome
 * @requires npm i -D @threenative/procedural-environment
 * @constraint the browser and the native host need WebGPU; there is no WebGL fallback
 * @constraint blades take tree and bush shade from `shade`, not from the engine's shadow maps
 * @override style (every value of `IMeadowStyle`, live through `look.set`), tint, tall, dry, shade, finish, wind (`surroundings.wind`), sun, sunColor, skyColor, capacity
 * @example
 * import { MeadowGrass3D } from "@threenative/core";
 * import { meadowGrass } from "@threenative/procedural-environment/meadow";
 * const look = meadowGrass({ sun, style: MEADOW_STYLES.alpine });
 * ctx.add(new MeadowGrass3D({ look, getHeight: height, bounds }));
 * look.set({ height: 0.8, blooms: { cup: { color: "#ff5a3c" } } });
 */
export function meadowGrass(options: IMeadowGrassOptions = {}) {
  const world = options.surroundings ?? new MeadowSurroundings(options);
  const capacity = options.capacity ?? [90_000, 200_000, 420_000, 24_000];
  const finish = options.finish ?? ((color: Kernel) => color);
  const rows = new StyleRows(STYLE.size);
  let style: IMeadowStyle = options.style ?? {};
  rows.write((out) => packMeadowStyle(style, out));
  const rgb = (row: number | Kernel, w: unknown = 0): Kernel =>
    nodes(vec4(rows.read(row).xyz as never, w as never));

  /** The two colours a head varies between: its kind, then for a flower its bloom. */
  const headRow = (kind: Kernel, hue: Kernel): Kernel =>
    kind
      .equal(uint(7))
      .select(
        hue.lessThan(0.5).select(uint(4), hue.lessThan(0.8).select(uint(6), uint(8))),
        kind.equal(uint(6)).select(uint(2), uint(0)),
      )
      .add(uint(STYLE.heads));

  const material = (level: number, read: (word: number) => Kernel, view: Kernel): Material => {
    const light = world.lightColumns(view.eye);
    const lookOf = (at: Kernel, normal: Kernel, color: Kernel, detail: Kernel): Kernel =>
      columns(at, normal, nodes(vec4(color.xyz as never, 0)), detail);
    const [position, ...out] = vertexStage(level === 0 ? 4 : 1, () => {
      const root = fn.openRoot(read(0), read(1), read(2), read(3)).toVar();
      const traits = fn.openTraits(read(4), read(5), read(6)).toVar();
      const kind = nodes(uint(fn.column(traits, uint(1)).y.mul(255).add(0.5)))
        .bitAnd(uint(7))
        .toVar();
      const heads = headRow(kind, fn.column(traits, uint(2)).x).toVar();
      const variety = rows.read(STYLE.tall).w.toVar();
      const place = nodes(attribute("position", "vec3"));
      const none = nodes(vec4(0));
      const vertex = (
        level === 3
          ? fn.head(
              root,
              traits,
              columns(view.eye, rgb(heads), rgb(heads.add(uint(1))), rgb(STYLE.cupCentre)),
              vec4(place.x, 0, 0, view.pixels),
            )
          : fn.blade(
              root,
              traits,
              columns(view.eye, nodes(vec4(0, 0, 0, variety as never)), none, none),
              vec4(place.x, place.y, level, view.pixels),
            )
      ).toVar();
      const [at, normal, traitsOut, detail] = [0, 1, 2, 3].map((k) =>
        fn.column(vertex, uint(k)).toVar(),
      ) as [Kernel, Kernel, Kernel, Kernel];
      const plain =
        level === 3
          ? traitsOut.xyz
          : fn.bladeColor(
              vertex,
              columns(
                rgb(STYLE.short, level),
                rgb(STYLE.tall, variety),
                rgb(STYLE.dry),
                rgb(STYLE.straw),
              ),
              columns(
                rgb(STYLE.strawOther),
                rgb(STYLE.aged),
                rgb(STYLE.foot),
                rgb(STYLE.driftWarm),
              ),
              columns(
                rgb(STYLE.driftCool),
                rgb(kind.add(uint(STYLE.tints))),
                rgb(heads),
                rgb(heads.add(uint(1))),
              ),
            );
      const foot = fn.column(root, uint(0));
      const albedo = options.tint === undefined ? plain : plain.mul(options.tint(foot.xz));
      if (level === 0) return [at.xyz, at, normal, nodes(vec4(albedo as never, 0)), detail];
      // A seed head is lit as the top of its stem: level 0 and height 1.
      const lit = fn.litVertex(
        lookOf(at, normal, albedo, detail),
        light,
        float(level === 3 ? 0 : level),
      );
      return [at.xyz, nodes(vec4(finish(lit, at.xyz) as never, 1))];
    });
    const result = nearFirst(new MeshBasicNodeMaterial({ side: DoubleSide }), level);
    result.positionNode = position as never;
    const [first, normal, color, detail] = out as [Kernel, Kernel, Kernel, Kernel];
    result.colorNode = (
      level === 0
        ? finish(fn.litFragment(lookOf(first, normal, color, detail), light), first.xyz)
        : first.xyz
    ) as never;
    return result;
  };

  const tallAt = (xz: Kernel, wide: Kernel): Kernel => {
    const everywhere = rows.read(STYLE.scale).z;
    return options.tall === undefined ? everywhere : everywhere.add(options.tall(xz, wide));
  };
  const dryAt = (xz: Kernel, wide: Kernel): Kernel => {
    const everywhere = rows.read(STYLE.blooms).z;
    return options.dry === undefined ? everywhere : everywhere.add(options.dry(xz, wide));
  };

  return {
    name: "meadowGrass",
    surroundings: world,
    words: 7,
    /** The style in force. */
    get style(): IMeadowStyle {
      return style;
    },
    /** Lays `change` over the style, live: one small buffer write, no rebuild. */
    set(change: IMeadowStyle): void {
      const next = mergeMeadowStyle(style, change);
      rows.write((out) => packMeadowStyle(next, out));
      style = next;
    },
    /** Drops the style in force for another one, live. */
    restyle(next: IMeadowStyle): void {
      rows.write((out) => packMeadowStyle(next, out));
      style = next;
    },
    /** vec3: the meadow's colour at a ground point, for the ground's own material. */
    groundColor(xz: Kernel): Kernel {
      const read = (scale: number): Kernel => nodes(texture(world.noise, xz.mul(scale) as never));
      const wide = read(0.0131);
      const small = read(0.09);
      const ramp = (low: number, high: number, value: Kernel): Kernel =>
        nodes(smoothstep(low, high, value as never));
      const tall = tallAt(xz, wide)
        .add(ramp(0.53, 0.68, wide.r).mul(0.85))
        .clamp(0, 1);
      const dry = ramp(0.45, 0.8, small.g).mul(0.5).add(dryAt(xz, wide)).clamp(0, 1);
      const [low, high, straw] = [STYLE.short, STYLE.tall, STYLE.dry].map((row) =>
        nodes(varying(rgb(row).xyz as never)),
      ) as [Kernel, Kernel, Kernel];
      const color = nodes(
        mix(nodes(mix(low as never, high as never, tall)) as never, straw as never, dry as never),
      ).mul(small.r.mul(0.5).add(0.75));
      return options.tint === undefined ? color : color.mul(options.tint(xz));
    },
    groups: [
      ...ROWS.map((rows, level) => ({
        name: `blades ${level}`,
        capacity: capacity[level] as number,
        geometry: bladeGeometry(rows),
        material: (read: (word: number) => Kernel, view: Kernel) => material(level, read, view),
      })),
      {
        name: "seed heads",
        capacity: capacity[3],
        geometry: headGeometry(),
        material: (read: (word: number) => Kernel, view: Kernel) => material(3, read, view),
      },
    ],
    update: (_grass: Object3D) => world.update(),
    grow(blade: Kernel): void {
      const { eye, index, tile } = blade;
      const start = fn.point(tile, index).toVar();
      const warp = world.sample(start, 0.11);
      const tuft = fn.tuft(tile, index, vec2(warp.r, warp.b), eye.xz).toVar();
      const root = fn.column(tuft, uint(0)).toVar();
      const xz = root.xy;
      const { density, distance, fade, height: ground } = blade.admit(xz);
      const wide = world.sample(xz, 0.0131).toVar();
      const middle = world.sample(xz, 0.043, 0.31).toVar();
      const small = world.sample(xz, 0.09).toVar();
      const lodge = world.sample(xz, 0.021, 0.6).r;
      const gust = world.gust(xz, eye.w);
      const pushed = blade.push(xz, ground);
      const scale = rows.read(STYLE.scale).toVar();
      const blooms = rows.read(STYLE.blooms).toVar();
      const grown = fn
        .grow(
          tuft,
          mat4(
            wide as never,
            middle as never,
            small as never,
            vec4(lodge, density, fade, ground) as never,
          ),
          mat4(
            vec4(world.nodes.wind.xyz, rows.read(STYLE.tall).w) as never,
            vec4(scale.x, scale.y, distance, eye.w) as never,
            vec4(gust.x, gust.y, tallAt(xz, wide) as never, 0) as never,
            pushed as never,
          ),
          mat4(
            rows.read(STYLE.weights) as never,
            rows.read(STYLE.weightsOther) as never,
            vec4(blooms.x, blooms.y, dryAt(xz, wide) as never, blooms.w) as never,
            vec4(scale.w.mul(HEAD_END), 0, 0, 0) as never,
          ),
        )
        .toVar();
      const [place, posture, body, trim] = [0, 1, 2, 3].map((k) =>
        fn.column(grown, uint(k)).toVar(),
      ) as [Kernel, Kernel, Kernel, Kernel];
      const kind = body.y.toVar();
      // (height, width, lean, sway) of this kind
      const shape = rows.read(nodes(uint(kind)).bitAnd(uint(7)).add(uint(STYLE.shapes))).toVar();
      const tall = place.w.mul(shape.x).toVar();
      const wind = posture.xy.mul(shape.w).toVar();
      const rolls = fn.column(tuft, uint(2));
      const seed = fn.column(tuft, uint(3)).x;
      const sun = world.nodes.sunDirection;
      // The shade half way up the blade: the ground's shade slid along the sun ray.
      const shade =
        options.shade?.(
          xz.sub(sun.xz.div(sun.y.max(0.05)).mul(tall).mul(0.5)).add(wind.mul(0.1)),
        ) ?? float(0);
      const words = [
        fn.bits(place.x),
        fn.bits(place.y),
        fn.halves(vec2(place.z, tall)),
        fn.snorm(wind),
        fn.unorm(vec4(posture.z, posture.w.mul(shape.z), rolls.x, body.x)),
        fn.unorm(vec4(shade as never, kind.div(255), body.z.mul(shape.y.sqrt()), body.w)),
        fn.unorm(vec4(trim.x, trim.y, trim.z, seed)),
      ].map((word) => word.toVar());
      const reach = distance.div(scale.w).toVar();
      const level = reach
        .lessThan(LOD_ENDS[0])
        .select(uint(0), reach.lessThan(LOD_ENDS[1]).select(uint(1), uint(2)));
      blade.when(tall.greaterThan(0.002), () => {
        blade.emit(level, words);
        blade.when(kind.greaterThanEqual(8), () => blade.emit(uint(3), words));
      });
    },
  };
}

/** What core's `LeafFoliage3D` hands a leaf material; `ILeafNodes` there. */
interface ILeafInput {
  readonly plant: Kernel;
  readonly leaf: Kernel;
  readonly growth: Kernel;
}

export interface IMeadowFoliageOptions extends IMeadowLight {
  /**
   * Loaded `bakeMeadowPlant` GLB scenes, each alone or with its own style; a placement's `plant` is
   * an index into this list. List one model twice to stand it in two styles.
   */
  readonly plants: readonly (
    | Object3D
    | { readonly model: Object3D; readonly style?: IFoliageStyle }
  )[];
  /** Under every plant's own style. Default summer. Live through `set`. */
  readonly style?: IFoliageStyle;
  /** Shared with `meadowGrass` so grass and bushes stand in one wind and one light. */
  readonly surroundings?: MeadowSurroundings;
  /** The last step on a lit colour: fog or a grade. Default none, so scene fog and tone apply. */
  readonly finish?: (color: Kernel, world: Kernel) => Kernel;
  /** Most leaves drawn per level near to far. Default [80000, 500000, 1300000]. */
  readonly capacity?: readonly [number, number, number];
}

/** (along, across, blunt) of the three leaf meshes: 20, 4 and 1 triangles. */
const LEAF_SHAPES: readonly {
  readonly at: readonly (readonly [number, number, number])[];
  readonly index: readonly number[];
}[] = [
  {
    at: [
      [0, 0, 0],
      ...[0.1, 0.28, 0.5, 0.72, 0.89].flatMap((u) =>
        [-1, 0, 1].map((v): [number, number, number] => [u, v, 0]),
      ),
      [1, 0, 0],
    ],
    index: [
      ...[0, 1, 2, 0, 2, 3],
      ...[0, 1, 2, 3].flatMap((row) =>
        [0, 1].flatMap((side) => {
          const a = 1 + row * 3 + side;
          return [a, a + 3, a + 4, a, a + 4, a + 1];
        }),
      ),
      ...[13, 16, 14, 14, 16, 15],
    ],
  },
  {
    at: [
      [0, 0, 0],
      [0.24, -1, 0],
      [0.64, -1, 0],
      [1, 0, 0],
      [0.64, 1, 0],
      [0.24, 1, 0],
    ],
    index: [0, 1, 5, 1, 2, 4, 1, 4, 5, 2, 3, 4],
  },
  {
    at: [
      [0, -0.9, 1],
      [0.1, 1, 1],
      [1.15, 0, 1],
    ],
    index: [0, 1, 2],
  },
];

function pointGeometry(at: readonly number[], index: readonly number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(at), 3));
  geometry.setIndex([...index]);
  return geometry;
}
const leafShape = (level: number): BufferGeometry => {
  const shape = LEAF_SHAPES[level] as (typeof LEAF_SHAPES)[0];
  return pointGeometry(shape.at.flat(), shape.index);
};
/** A five-sided tube of one stem piece as (end, corner, 0). */
const stemShape = (): BufferGeometry =>
  pointGeometry(
    Array.from({ length: 12 }, (_, k) => [k & 1, k >> 1, 0]).flat(),
    Array.from({ length: 5 }, (_, k) => k * 2).flatMap((a) => [
      a,
      a + 1,
      a + 2,
      a + 2,
      a + 1,
      a + 3,
    ]),
  );

/**
 * Realistic bushes and trees for `LeafFoliage3D`, read from `bakeMeadowPlant` GLBs: every leaf is
 * real geometry with midrib and veins, light through it, shade inside the crown and wind.
 *
 * @situation realistic bushes, hedges or a treeline whose every leaf is geometry, with no leaf cards
 * @situation autumn, blossom, bare winter or alien trees and bushes from one model, changed while the game runs
 * @situation shrubs and trees that stand in the same wind, light and shade as `meadowGrass`
 * @requires npm i -D @threenative/procedural-environment
 * @constraint `plants` are GLBs from `bakeMeadowPlant` or the shared library's `meadow-` models; a welded or simplified copy throws
 * @constraint load a GLB with its vertex order kept: `reorder` and `simplify` break the leaf list
 * @override style and each plant's style (every value of `IFoliageStyle`, live through `look.set`), wind (`surroundings.wind`), sun, sunColor, skyColor, finish, capacity
 * @example
 * import { LeafFoliage3D } from "@threenative/core";
 * import { meadowFoliage } from "@threenative/procedural-environment/meadow";
 * const autumn = { model: oak.scene, style: FOLIAGE_STYLES.autumn };
 * const look = meadowFoliage({ plants: [shrub.scene, autumn], sun });
 * ctx.add(new LeafFoliage3D({ look, placements: [{ plant: 0, x: 3, y: 0, z: -4 }] }));
 */
export function meadowFoliage(options: IMeadowFoliageOptions) {
  const world = options.surroundings ?? new MeadowSurroundings(options);
  const capacity = options.capacity ?? [80_000, 500_000, 1_300_000];
  const finish = options.finish ?? ((color: Kernel) => color);
  const plants = options.plants.map((plant) => ("model" in plant ? plant : { model: plant }));
  let styles: IFoliageStyle[] = plants.map(({ style }) => ({ ...options.style, ...style }));
  const rows = new StyleRows(plants.length * LEAF_STYLE.size);
  rows.write((out) => styles.forEach((style, at) => packFoliageStyle(style, out, at)));
  let version = 0;
  const put = (change: (style: IFoliageStyle) => IFoliageStyle, plant?: number): void => {
    if (plant !== undefined && styles[plant] === undefined)
      throw new Error(`meadowFoliage: there is no plant ${plant}; ${styles.length} are listed.`);
    const next = styles.map((style, at) =>
      plant === undefined || plant === at ? change(style) : style,
    );
    rows.write((out) => next.forEach((style, at) => packFoliageStyle(style, out, at)));
    styles = next;
    version += 1;
  };
  const models = new Map<Object3D, IMeadowPrototype>();
  const prototypeOf = (model: Object3D): IMeadowPrototype => {
    const known = models.get(model) ?? readMeadowPlant(model);
    models.set(model, known);
    return known;
  };
  /** vec4: a style row of the plant kind this vertex belongs to. */
  const styleOf = (plant: Kernel, row: number): Kernel =>
    rows.read(
      nodes(uint(fn.column(plant, uint(2)).y as never))
        .mul(uint(LEAF_STYLE.size))
        .add(uint(row)),
    );
  /** The plant with its sway, leaf cover and leaf shape in the free columns. */
  const styled = (plant: Kernel): Kernel => {
    const height = fn.column(plant, uint(2)).x;
    return nodes(
      mat4(
        fn.column(plant, uint(0)) as never,
        fn.column(plant, uint(1)) as never,
        vec4(height, 0, styleOf(plant, LEAF_STYLE.tint).w, styleOf(plant, LEAF_STYLE.bark).w),
        styleOf(plant, LEAF_STYLE.form) as never,
      ),
    );
  };
  const windAt = (at: Kernel, clock: Kernel): Kernel =>
    fn.gust(world.nodes.wind, world.gust(at.xz, clock));
  const shape = nodes(attribute("position", "vec3"));
  const vertexOf = ({ growth, leaf, plant }: ILeafInput, level: number, eye?: Kernel): Kernel => {
    const wind =
      eye === undefined
        ? vec2(0, 0)
        : windAt(fn.plantPoint(plant, fn.column(leaf, uint(0))), eye.w);
    return fn.leaf(
      styled(plant),
      leaf,
      mat4(
        (eye ?? vec4(0)) as never,
        vec4(world.nodes.sunDirection as never, growth as never),
        vec4(wind as never, world.nodes.wind.xy),
        vec4(shape as never, level),
      ),
    );
  };

  const leafMaterial = (level: number, input: ILeafInput, view: Kernel): Material => {
    const light = world.lightColumns(view.eye);
    const [position, ...out] = vertexStage(level === 0 ? 5 : 1, () => {
      const plant = input.plant.toVar();
      const vertex = vertexOf(
        { growth: input.growth, leaf: input.leaf.toVar(), plant },
        level,
        view.eye,
      ).toVar();
      const [at, normal, along, trait] = [0, 1, 2, 3].map((k) =>
        fn.column(vertex, uint(k)).toVar(),
      ) as [Kernel, Kernel, Kernel, Kernel];
      const bright = styleOf(plant, LEAF_STYLE.bright).toVar();
      const color = fn.leafColor(
        vec2(along.w, fn.column(plant, uint(1)).w),
        columns(
          styleOf(plant, LEAF_STYLE.dark),
          bright,
          styleOf(plant, LEAF_STYLE.turned),
          styleOf(plant, LEAF_STYLE.tint),
        ),
      );
      const gloss = bright.w;
      if (level === 0)
        return [at.xyz, at, normal, along, trait, nodes(vec4(color as never, gloss as never))];
      const lit = fn.leafVertex(color, vertex, light, gloss.mul(level === 1 ? 0.8 : 0.18));
      return [at.xyz, nodes(vec4(finish(lit, at.xyz) as never, 1))];
    });
    const result = nearFirst(new MeshBasicNodeMaterial({ side: DoubleSide }), level);
    result.positionNode = position as never;
    const [first, normal, along, trait, tone] = out as [Kernel, Kernel, Kernel, Kernel, Kernel];
    if (level === 0) {
      const spot = trait.xy.mul(vec2(0.11, 0.05)).add(vec2(along.w, trait.z).mul(7));
      const mottle = nodes(texture(world.noise, spot as never).level(float(0))).g;
      const pixel = fn.leafFragment(
        tone.xyz,
        columns(first, normal, along, trait),
        light,
        vec2(mottle, tone.w),
      );
      result.colorNode = finish(pixel, first.xyz) as never;
    } else result.colorNode = first.xyz as never;
    return result;
  };

  const stemMaterial = (
    { from, plant, to }: { from: Kernel; plant: Kernel; to: Kernel },
    view: Kernel,
  ): Material => {
    const none = nodes(vec4(0));
    const [position, at, normal, side, bark] = vertexStage(4, () => {
      const [root, foot, tip] = [plant.toVar(), from.toVar(), to.toVar()];
      const end = shape.x.greaterThan(0.5).select(tip, foot);
      const wind = windAt(fn.plantPoint(root, end), view.eye.w);
      const vertex = fn
        .stem(
          styled(root),
          columns(foot, tip, nodes(vec4(wind as never, 0, 0)), none),
          columns(view.eye, nodes(vec4(view.pixels, shape.x, shape.y, 0)), none, none),
        )
        .toVar();
      const column = (k: number): Kernel => fn.column(vertex, uint(k));
      return [column(0).xyz, column(0), column(1), column(2), styleOf(root, LEAF_STYLE.bark)];
    }) as readonly [Kernel, Kernel, Kernel, Kernel, Kernel];
    const grain = nodes(texture(world.noise, vec2(side.x.mul(0.16), at.y.mul(0.35)))).b;
    const result = new MeshBasicNodeMaterial({ side: DoubleSide });
    result.positionNode = position as never;
    result.colorNode = finish(
      fn.stemLit(columns(at, normal, side, none), world.lightColumns(view.eye), bark.xyz, grain),
      at.xyz,
    ) as never;
    return result;
  };

  return {
    name: "meadowFoliage",
    surroundings: world,
    sunDirection: world.sunDirection,
    /** Counts style changes, so the ground shade follows them. */
    get version(): number {
      return version;
    },
    /** Each plant's style in force. */
    get styles(): readonly IFoliageStyle[] {
      return styles;
    },
    /** Lays `change` over every plant's style, or over one, live: one small buffer write. */
    set(change: IFoliageStyle, plant?: number): void {
      put((style) => ({ ...style, ...change }), plant);
    },
    /** Drops the style in force of every plant, or of one, for another; live. */
    restyle(next: IFoliageStyle, plant?: number): void {
      put(() => next, plant);
    },
    prototypes: plants.map(({ model }) => prototypeOf(model)),
    leaves: capacity.map((most, level) => ({
      name: `leaves ${level}`,
      capacity: most,
      geometry: leafShape(level),
      material: (input: ILeafInput, view: Kernel) => leafMaterial(level, input, view),
    })),
    stems: { name: "stems", capacity: 400_000, geometry: stemShape(), material: stemMaterial },
    silhouette: {
      geometry: leafShape(1),
      position: (input: ILeafInput): Kernel => fn.column(vertexOf(input, -1), uint(0)).xyz,
    },
    update: (_foliage: Object3D) => world.update(),
  };
}

const NOISE_SIZE = 256;
/** Four tiling fractal noise channels: base frequency and octaves of each. */
const NOISE_CHANNELS = [
  [4, 5],
  [8, 4],
  [16, 3],
  [3, 4],
] as const;

/** The tiling RGBA noise every patch, gust and mottle reads. */
function meadowNoise(): DataTexture {
  const size = NOISE_SIZE;
  const random = meadowRandom(9);
  const field = new Float32Array(size * size * 4);
  NOISE_CHANNELS.forEach(([base, octaves], channel) => {
    let amplitude = 0.5;
    let total = 0;
    for (
      let octave = 0, f = base as number;
      octave < octaves;
      octave += 1, f *= 2, amplitude /= 2
    ) {
      const lattice = Float32Array.from({ length: f * f }, random);
      total += amplitude;
      for (let y = 0; y < size; y += 1) {
        const v = (y / size) * f;
        const y0 = Math.floor(v);
        const ty = (v - y0) ** 2 * (3 - 2 * (v - y0));
        const low = y0 * f;
        const high = ((y0 + 1) % f) * f;
        for (let x = 0; x < size; x += 1) {
          const u = (x / size) * f;
          const x0 = Math.floor(u);
          const tx = (u - x0) ** 2 * (3 - 2 * (u - x0));
          const x1 = (x0 + 1) % f;
          const at = (cell: number): number => lattice[cell] as number;
          const a = at(low + x0) + (at(low + x1) - at(low + x0)) * tx;
          const b = at(high + x0) + (at(high + x1) - at(high + x0)) * tx;
          (field[(y * size + x) * 4 + channel] as number) += amplitude * (a + (b - a) * ty);
        }
      }
    }
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let at = channel; at < field.length; at += 4) {
      field[at] = (field[at] as number) / total;
      low = Math.min(low, field[at] as number);
      high = Math.max(high, field[at] as number);
    }
    for (let at = channel; at < field.length; at += 4)
      field[at] = ((field[at] as number) - low) / (high - low);
  });
  const result = new DataTexture(
    Uint8Array.from(field, (value) => value * 255 + 0.5),
    size,
    size,
    RGBAFormat,
  );
  result.wrapS = result.wrapT = RepeatWrapping;
  result.magFilter = LinearFilter;
  result.minFilter = LinearMipmapLinearFilter;
  result.generateMipmaps = true;
  result.needsUpdate = true;
  return result;
}
export {
  type Bloom,
  FOLIAGE_STYLES,
  type GrassKind,
  type IBloomStyle,
  type IFoliageStyle,
  type IGrassKindStyle,
  type IMeadowStyle,
  MEADOW_STYLES,
  type MeadowColor,
} from "./meadow-style.js";
