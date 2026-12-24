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
  attribute,
  float,
  mat4,
  texture,
  uint,
  uniform,
  varying,
  vec2,
  vec4,
  wgslFn,
} from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { type IMeadowPrototype, meadowRandom, readMeadowPlant } from "./meadow-plants.js";
import {
  BITS,
  BLADE,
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

// biome-ignore lint/suspicious/noExplicitAny: three's TSL types refuse the swizzles a kernel reads.
type Kernel = Record<string, any>;
const nodes = (value: unknown): Kernel => value as Kernel;
/** A typed WGSL function called with nodes three's types cannot follow. */
const call = (source: string) => {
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
  /** Scales every plant's height. Default 1. */
  readonly height?: number;
  /** 0 is one plain grass, 1 the full mix of kinds and colours. Default 1. */
  readonly variety?: number;
  /** Wildflowers: 0 none, 1 the stock amount, 4 a flower meadow. Default 1. */
  readonly flowers?: number;
  /** Multiplies every blade colour. Default white. */
  readonly tint?: Color;
  /** Adds tallness 0..1 at a point (noise is 5-20 m patches), where the game wants a high stand. */
  readonly tall?: (xz: Kernel, noise: Kernel) => Kernel;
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
/** Rows of quads of each blade level; the last row is the tip. */
const ROWS = [7, 3, 1] as const;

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
 * @requires npm i -D @threenative/procedural-environment
 * @constraint the browser and the native host need WebGPU; there is no WebGL fallback
 * @constraint blades take tree and bush shade from `shade`, not from the engine's shadow maps
 * @override height, variety, flowers, tint, wind (`surroundings.wind`), sun, sunColor, skyColor, tall, shade, finish, capacity
 * @example
 * import { MeadowGrass3D } from "@threenative/core";
 * import { meadowGrass } from "@threenative/procedural-environment/meadow";
 * ctx.add(new MeadowGrass3D({ look: meadowGrass({ sun }), getHeight: height, bounds }));
 */
export function meadowGrass(options: IMeadowGrassOptions = {}) {
  const world = options.surroundings ?? new MeadowSurroundings(options);
  const capacity = options.capacity ?? [90_000, 200_000, 420_000, 24_000];
  const height = range("height", options.height ?? 1, 0.05, 10);
  const variety = range("variety", options.variety ?? 1, 0, 1);
  const flowers = range("flowers", options.flowers ?? 1, 0, 20);
  const tint = options.tint ?? new Color(1, 1, 1);
  const finish = options.finish ?? ((color: Kernel) => color);

  const material = (level: number, read: (word: number) => Kernel, view: Kernel): Material => {
    const root = fn.openRoot(read(0), read(1), read(2), read(3));
    const traits = fn.openTraits(read(4), read(5), read(6));
    const shared = mat4(vec4(view.eye.xyz, 0), vec4(0, 0, 0, variety), vec4(0), vec4(0));
    const place = nodes(attribute("position", "vec3"));
    const vertex =
      level === 3
        ? fn.head(root, traits, shared, vec4(place.x, 0, 0, view.pixels))
        : fn.blade(root, traits, shared, vec4(place.x, place.y, level, view.pixels));
    const column = (at: number): Kernel => fn.column(vertex, uint(at));
    const light = world.lightColumns(view.eye);
    const tinted = nodes(vec4(tint.r, tint.g, tint.b, 1)).xyz;
    const result = new MeshBasicNodeMaterial({ side: DoubleSide });
    result.positionNode = column(0).xyz;
    const lit = (color: Kernel, at: Kernel): Kernel => finish(color.mul(tinted), at);
    if (level === 0) {
      const [at, normal, albedo, detail] = [0, 1, 2, 3].map((k) =>
        nodes(varying(column(k) as never)),
      );
      const pixel = fn.litFragment(
        mat4(at as never, normal as never, albedo as never, detail as never),
        light,
      );
      result.colorNode = lit(pixel, (at as Kernel).xyz) as never;
    } else {
      // A seed head is lit as the top of its stem: level 0 and height 1.
      const color = fn.litVertex(vertex, light, float(level === 3 ? 0 : level));
      result.colorNode = varying(lit(color, column(0).xyz) as never) as never;
    }
    return result;
  };

  return {
    name: "meadowGrass",
    surroundings: world,
    words: 7,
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
            vec4(world.nodes.wind.xyz, variety) as never,
            vec4(height, flowers, distance, eye.w) as never,
            vec4(gust.x, gust.y, (options.tall?.(xz, wide) ?? float(0)) as never, 0) as never,
            vec4(eye.x, eye.z, 0, 0) as never,
          ),
        )
        .toVar();
      const [place, posture, body, trim] = [0, 1, 2, 3].map((k) =>
        fn.column(grown, uint(k)).toVar(),
      ) as [Kernel, Kernel, Kernel, Kernel];
      const rolls = fn.column(tuft, uint(2));
      const seed = fn.column(tuft, uint(3)).x;
      const sun = world.nodes.sunDirection;
      // The shade half way up the blade: the ground's shade slid along the sun ray.
      const shade =
        options.shade?.(
          xz.sub(sun.xz.div(sun.y.max(0.05)).mul(place.w).mul(0.5)).add(posture.xy.mul(0.1)),
        ) ?? float(0);
      const kind = body.y.toVar();
      const words = [
        fn.bits(place.x),
        fn.bits(place.y),
        fn.halves(place.zw),
        fn.snorm(posture.xy),
        fn.unorm(vec4(posture.z, posture.w, rolls.x, body.x)),
        fn.unorm(vec4(shade as never, kind.div(255), body.z, body.w)),
        fn.unorm(vec4(trim.x, trim.y, trim.z, seed)),
      ].map((word) => word.toVar());
      const level = distance
        .lessThan(LOD_ENDS[0])
        .select(uint(0), distance.lessThan(LOD_ENDS[1]).select(uint(1), uint(2)));
      blade.emit(level, words);
      blade.when(kind.greaterThanEqual(8), () => blade.emit(uint(3), words));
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
  /** Loaded `bakeMeadowPlant` GLB scenes; a placement's `plant` is an index into this list. */
  readonly plants: readonly Object3D[];
  /** Shared with `meadowGrass` so grass and bushes stand in one wind and one light. */
  readonly surroundings?: MeadowSurroundings;
  /** Multiplies every leaf colour. Default white. */
  readonly tint?: Color;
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
 * @situation realistic bushes, hedges or a tree line whose every leaf is geometry, with no leaf cards
 * @situation shrubs and trees that stand in the same wind, light and shade as `meadowGrass`
 * @requires npm i -D @threenative/procedural-environment
 * @constraint `plants` are GLBs from `bakeMeadowPlant` or the shared library's `meadow-` models; a welded or simplified copy throws
 * @constraint load a GLB with its vertex order kept: `reorder` and `simplify` break the leaf list
 * @override tint, wind (`surroundings.wind`), sun, sunColor, skyColor, finish, capacity
 * @example
 * import { LeafFoliage3D } from "@threenative/core";
 * import { meadowFoliage } from "@threenative/procedural-environment/meadow";
 * const look = meadowFoliage({ plants: [shrub.scene, oak.scene], sun });
 * ctx.add(new LeafFoliage3D({ look, placements: [{ plant: 0, x: 3, y: 0, z: -4 }] }));
 */
export function meadowFoliage(options: IMeadowFoliageOptions) {
  const world = options.surroundings ?? new MeadowSurroundings(options);
  const capacity = options.capacity ?? [80_000, 500_000, 1_300_000];
  const tint = options.tint ?? new Color(1, 1, 1);
  const finish = options.finish ?? ((color: Kernel) => color);
  const windAt = (at: Kernel, clock: Kernel): Kernel =>
    fn.gust(world.nodes.wind, world.gust(at.xz, clock));
  const shape = nodes(attribute("position", "vec3"));
  const vertexOf = ({ growth, leaf, plant }: ILeafInput, level: number, eye?: Kernel): Kernel => {
    const wind =
      eye === undefined
        ? vec2(0, 0)
        : windAt(fn.plantPoint(plant, fn.column(leaf, uint(0))), eye.w);
    return fn.leaf(
      plant,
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
    const vertex = vertexOf(input, level, view.eye);
    const column = (at: number): Kernel => fn.column(vertex, uint(at));
    const light = world.lightColumns(view.eye);
    const color = fn
      .leafColor(column(2).w, fn.column(input.plant, uint(1)).w)
      .mul(nodes(vec4(tint.r, tint.g, tint.b, 1)).xyz);
    const result = new MeshBasicNodeMaterial({ side: DoubleSide });
    result.positionNode = column(0).xyz;
    if (level === 0) {
      const [at, normal, along, trait] = [0, 1, 2, 3].map((k) =>
        nodes(varying(column(k) as never)),
      ) as [Kernel, Kernel, Kernel, Kernel];
      const spot = trait.xy.mul(vec2(0.11, 0.05)).add(vec2(along.w, trait.z).mul(7));
      const mottle = nodes(texture(world.noise, spot as never).level(float(0))).g;
      const pixel = fn.leafFragment(
        varying(color as never),
        mat4(at as never, normal as never, along as never, trait as never),
        light,
        mottle,
      );
      result.colorNode = finish(pixel, at.xyz) as never;
    } else {
      const lit = fn.leafVertex(color, vertex, light, float(level === 1 ? 0.8 : 0.18));
      result.colorNode = varying(finish(lit, column(0).xyz) as never) as never;
    }
    return result;
  };

  const stemMaterial = (
    { from, plant, to }: { from: Kernel; plant: Kernel; to: Kernel },
    view: Kernel,
  ): Material => {
    const end = shape.x.greaterThan(0.5).select(to, from);
    const wind = windAt(fn.plantPoint(plant, end), view.eye.w);
    const vertex = fn.stem(
      plant,
      mat4(from as never, to as never, vec4(wind as never, 0, 0), vec4(0)),
      mat4(view.eye, vec4(view.pixels, shape.x, shape.y, 0), vec4(0), vec4(0)),
    );
    const [at, normal, side] = [0, 1, 2].map((k) =>
      nodes(varying(fn.column(vertex, uint(k)) as never)),
    ) as [Kernel, Kernel, Kernel];
    const grain = nodes(texture(world.noise, vec2(side.x.mul(0.16), at.y.mul(0.35)))).b;
    const result = new MeshBasicNodeMaterial({ side: DoubleSide });
    result.positionNode = fn.column(vertex, uint(0)).xyz;
    result.colorNode = finish(
      fn.stemLit(
        mat4(at as never, normal as never, side as never, vec4(0)),
        world.lightColumns(view.eye),
        grain,
      ),
      at.xyz,
    ) as never;
    return result;
  };

  return {
    name: "meadowFoliage",
    surroundings: world,
    sunDirection: world.sunDirection,
    prototypes: options.plants.map((plant): IMeadowPrototype => readMeadowPlant(plant)),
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

function range(name: string, value: number, low: number, high: number): number {
  if (!(value >= low && value <= high))
    throw new Error(`meadowGrass.${name} must be ${low} to ${high}, got ${value}.`);
  return value;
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
export { MEADOW_COLOR } from "./meadow-wgsl.js";
