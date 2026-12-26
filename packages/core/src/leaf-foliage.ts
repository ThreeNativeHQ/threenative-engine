import {
  type BufferGeometry,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  Mesh,
  OrthographicCamera,
  RGFormat,
  RenderTarget,
  Scene,
  Vector3,
} from "three";
import {
  If,
  Return,
  float,
  instanceIndex,
  mat4,
  max,
  storage,
  texture,
  uint,
  uniform,
  vec3,
  vec4,
  wgslFn,
} from "three/tsl";
import { MeshBasicNodeMaterial, type Renderer, StorageBufferAttribute } from "three/webgpu";
import { GpuScatter, type IScatterView, SCATTER_CHUNK, sphereInView } from "./gpu-scatter.js";
import type { IRendererLike } from "./renderer.js";
import { type Kernel, nodes } from "./world-gpu-types.js";

/** An instance is `plant << 14 | part`, a leaf or a stem piece of that plant. */
const PART_BITS = 14;
const MAX_PARTS = 1 << PART_BITS;
/** Sources are plants twice, once for leaves and once for stems, and a source is a half word. */
const MAX_PLANTS = 32_768;
const PLANT_COLUMNS = 5;
const TRAIT_WORDS = 3;
/** One dispatch dimension; a frame grows at most this many 64-leaf chunks. */
const MAX_CHUNKS = 65_535;
/** The rest-pose shade is baked again once the sun has turned this far: half a degree. */
const SUN_STEP = Math.cos(Math.PI / 360);

/** One kind of plant: its leaves and stem pieces in the plant's own space, metres, +Y up. */
export interface IFoliagePrototype {
  /**
   * x, y, z, length of each leaf. The order is the thinning order: any prefix must look like the
   * whole plant with fewer leaves, so shuffle it once in the bake.
   */
  readonly leaves: Float32Array;
  /**
   * Three snorm8x4 words a leaf: (direction, hue), (normal, seed), (openness, its gradient xyz).
   * Openness is the share of sky the leaf sees through its own crown.
   */
  readonly traits: Uint32Array;
  /** x, y, z, radius of both ends of each stem piece, thickest first. */
  readonly stems: Float32Array;
  /** Typical leaf length; the level of detail and the thinning read it. */
  readonly leafSize: number;
  readonly height: number;
  /** A sphere round the plant, its centre above the origin. */
  readonly centre: number;
  readonly radius: number;
  /** Metres to full stem detail, then to the last stem piece. */
  readonly stemReach: readonly [full: number, end: number];
}

/** One standing plant. */
export interface IFoliagePlacement {
  /** Index into the look's `prototypes`. */
  readonly plant: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale?: number;
  /** Turn about +Y, radians. */
  readonly yaw?: number;
  /** 0..1, a colour the look may read. */
  readonly tint?: number;
}

/** What a leaf vertex knows. */
export interface ILeafNodes {
  /** mat4 columns: (x, y, z, scale), (cos yaw, sin yaw, leaf size, tint), (height, prototype, -, -). */
  readonly plant: Kernel;
  /** mat4 columns: (position, length), (direction, hue), (normal, seed), (openness, gradient). */
  readonly leaf: Kernel;
  /** float: how much larger this leaf is drawn for the ones thinned away; 0 is a leaf not grown. */
  readonly growth: Kernel;
}

export interface IStemNodes {
  readonly plant: Kernel;
  /** vec4 each: one end of the piece and its radius. */
  readonly from: Kernel;
  readonly to: Kernel;
}

/** What the plants are: shapes, leaf geometry and materials. The node decides none of it. */
export interface IFoliageLook {
  readonly name: string;
  readonly prototypes: readonly IFoliagePrototype[];
  /** Counts changes of leaf shape or cover; the ground shade is drawn again when it moves. */
  readonly version?: number;
  /** Toward the sun, for the ground shade. */
  readonly sunDirection: Vector3;
  /** Three levels, near to far. */
  readonly leaves: readonly {
    readonly name: string;
    readonly capacity: number;
    readonly geometry: BufferGeometry;
    readonly material: (leaf: ILeafNodes, view: IScatterView) => Material;
  }[];
  readonly stems: {
    readonly name: string;
    readonly capacity: number;
    readonly geometry: BufferGeometry;
    readonly material: (stem: IStemNodes, view: IScatterView) => Material;
  };
  /** The leaf shape the ground shade is drawn with, and where its vertex is with no wind. */
  readonly silhouette: {
    readonly geometry: BufferGeometry;
    readonly position: (leaf: ILeafNodes) => Kernel;
  };
  update?(foliage: LeafFoliage3D): void;
}

export interface ILeafFoliage3DOptions {
  readonly look: IFoliageLook;
  readonly placements: readonly IFoliagePlacement[];
  /** Pixels a leaf covers before the plant is thinned, on a 720-line frame. Default 3.4. */
  readonly leafPixels?: number;
  /** The square of ground `groundShade` covers. Default: round every plant, at 6 cm a texel up to 4096. */
  readonly shade?: {
    readonly x: number;
    readonly z: number;
    readonly size: number;
    readonly resolution?: number;
  };
}

/** The share of a plant's leaves worth drawing: over 1 close up, never under 1.2 %. */
const leafKeep = wgslFn(`
fn tnLeafKeep(leaf: f32, pixels: f32, wanted: f32, d: f32) -> f32 {
  let k = leaf * pixels / (wanted * max(d, 0.1));
  return max(k * k, 0.012);
}`);
/** A leaf's length factor when the plant keeps `keep` of `count`; the last fifth grows in. */
const leafGrowth = wgslFn(`
fn tnLeafGrowth(part: f32, count: f32, keep: f32) -> f32 {
  let n = count * 1.25 * keep;
  return max(1.0, 1.0 / sqrt(keep)) * clamp((n - part) / (n * 0.2), 0.0, 1.0);
}`);
const stemShare = wgslFn(`
fn tnStemShare(d: f32, reach: vec2f) -> f32 {
  return select(0.0, min(1.0, pow(reach.x / max(d, 0.01), 2.4)), d < reach.y);
}`);
const turned = wgslFn(`
fn tnLeafWorld(p: vec4f, plant: vec4f, turn: vec4f) -> vec3f {
  return plant.xyz + vec3f(p.x * turn.x - p.z * turn.y, p.y, p.x * turn.y + p.z * turn.x) * plant.w;
}`);
/** Openness toward the eye, read in the plant's own frame. */
const openTo = wgslFn(`
fn tnLeafOpen(sh: vec4f, v: vec3f, turn: vec4f) -> f32 {
  return sh.x + dot(sh.yzw, vec3f(v.x * turn.x + v.z * turn.y, v.y, -v.x * turn.y + v.z * turn.x));
}`);
const snorm = wgslFn("fn tnLeafSnorm(v: u32) -> vec4f { return unpack4x8snorm(v); }");
/** Clip margin of a leaf in the frame; negative is out of sight. */
const leafMargin = wgslFn(`
fn tnLeafMargin(clip: mat4x4f, p: vec3f, size: f32) -> f32 {
  let c = clip * vec4f(p, 1.0);
  return min(c.w, c.w * 1.02 + size * 2.0 - max(abs(c.x), abs(c.y)));
}`);
const call = (fn: unknown, ...values: unknown[]): Kernel =>
  nodes((fn as (...args: unknown[]) => unknown)(...values));

/**
 * Bushes and trees drawn leaf by leaf from the GPU: every leaf and stem of every plant is culled,
 * thinned and given a level of detail there, in four indirect draws however many plants stand.
 *
 * A far plant draws a shorter prefix of its shuffled leaves, each one larger, so detail fades with
 * no second model, no card and no swap. Leaves buried in their own crown are dropped before the
 * draw. The plants' shade on the ground is drawn once and again only when the sun turns. The plants
 * themselves come from `look`; `meadowFoliage()` in `@threenative/procedural-environment/meadow` is
 * a ready one that reads baked GLBs.
 */
export class LeafFoliage3D extends GpuScatter {
  readonly look: IFoliageLook;
  readonly #sun = uniform(new Vector3());
  readonly #baked = new Vector3();
  #bakedVersion = 0;
  readonly #leafPixels = uniform(3.4);
  readonly #shade: RenderTarget;
  readonly #region: { readonly x: number; readonly z: number; readonly size: number };
  readonly #casters: Scene;

  constructor(options: ILeafFoliage3DOptions) {
    super();
    this.name = "LeafFoliage3D";
    const { look, placements } = options;
    this.look = look;
    if (look.leaves.length !== 3) throw new Error("LeafFoliage3D.look.leaves needs three levels.");
    if (placements.length === 0 || placements.length > MAX_PLANTS)
      throw new Error(
        `LeafFoliage3D takes 1 to ${MAX_PLANTS} placements, got ${placements.length}.`,
      );
    const wantedPixels = options.leafPixels ?? 3.4;
    this.leafPixels = wantedPixels;

    const parts = joinPrototypes(look.prototypes);
    const plants = new StorageBufferAttribute(plantRecords(look.prototypes, parts, placements), 4);
    const leafPlaces = new StorageBufferAttribute(parts.leaves, 4);
    const leafTraits = new StorageBufferAttribute(parts.traits, 1);
    const stems = new StorageBufferAttribute(parts.stems, 4);
    const total = placements.length;
    const { clip, eye, height, pixels } = this.view;

    const plantRows = nodes(storage(plants, "vec4"));
    const placeRows = nodes(storage(leafPlaces, "vec4"));
    const traitRows = nodes(storage(leafTraits, "uint"));
    const ends = nodes(storage(stems, "vec4"));
    const column = (plant: Kernel, at: number): Kernel =>
      plantRows.element(plant.mul(uint(PLANT_COLUMNS)).add(uint(at)));
    const leafAt = (first: Kernel, part: Kernel) => {
      const at = nodes(uint(first as never)).add(part);
      const trait = (word: number): Kernel =>
        call(snorm, traitRows.element(at.mul(uint(TRAIT_WORDS)).add(uint(word))));
      return { place: placeRows.element(at), trait };
    };
    const wanted = nodes(height.div(720).pow(0.75).mul(nodes(this.#leafPixels)));
    const keepOf = (place: Kernel, turn: Kernel): Kernel =>
      call(leafKeep, turn.z.mul(place.w), pixels, wanted, place.xyz.sub(eye.xyz).length());
    const plantNodes = (plant: Kernel): Kernel =>
      nodes(
        mat4(
          column(plant, 0) as never,
          column(plant, 1) as never,
          column(plant, 2) as never,
          vec4(0) as never,
        ),
      );
    const leafNodes = (first: Kernel, part: Kernel): Kernel => {
      const { place, trait } = leafAt(first, part);
      return nodes(mat4(place as never, trait(0) as never, trait(1) as never, trait(2) as never));
    };

    const partMask = uint(MAX_PARTS - 1);
    const leafGroup = (level: number) => {
      const { capacity, geometry, material, name } = look.leaves[
        level
      ] as IFoliageLook["leaves"][0];
      return {
        name,
        capacity,
        geometry,
        material: (read: (word: number) => Kernel, view: IScatterView): Material => {
          const id = read(0);
          const plant = nodes(id.shiftRight(uint(PART_BITS)));
          const part = nodes(id.bitAnd(partMask));
          const span = column(plant, 3);
          const growth = call(
            leafGrowth,
            float(part as never),
            span.y,
            keepOf(column(plant, 0), column(plant, 1)),
          );
          return material(
            { growth, leaf: leafNodes(span.x, part), plant: plantNodes(plant) },
            view,
          );
        },
      };
    };

    // Every chunk of every plant is the most a frame can ask for; one dispatch bounds it.
    let everyChunk = 0;
    for (const { plant } of placements) {
      const kind = look.prototypes[plant] as IFoliagePrototype;
      everyChunk += Math.ceil(kind.leaves.length / 4 / SCATTER_CHUNK);
      everyChunk += Math.ceil(kind.stems.length / 8 / SCATTER_CHUNK);
    }
    this.build({
      covers: true,
      groups: [
        leafGroup(0),
        leafGroup(1),
        leafGroup(2),
        {
          ...look.stems,
          material: (read, view) => {
            const id = read(0);
            const plant = nodes(id.shiftRight(uint(PART_BITS)));
            const at = nodes(uint(column(plant, 3).z as never))
              .add(id.bitAnd(partMask))
              .mul(uint(2));
            return look.stems.material(
              {
                from: ends.element(at),
                plant: plantNodes(plant),
                to: ends.element(at.add(uint(1))),
              },
              view,
            );
          },
        },
      ],
      words: 1,
      sources: total * 2,
      // ponytail: 32,768 chunks is two million candidate leaves; past it whole chunks drop out.
      chunkCapacity: Math.min(MAX_CHUNKS, 32_768, everyChunk),
      chunks: (source) => {
        const plant = nodes(source.mod(uint(total))).toVar();
        const place = column(plant, 0).toVar();
        const span = column(plant, 3).toVar();
        const reach = column(plant, 4).toVar();
        const seen = call(
          sphereInView,
          clip,
          vec4(place.x, place.y.add(reach.x), place.z, reach.y),
        );
        const leaves = keepOf(place, column(plant, 1)).mul(span.y).mul(1.25).ceil().min(span.y);
        const away = place.xyz.sub(eye.xyz).length();
        const pieces = call(stemShare, away, reach.zw).mul(span.w).floor();
        const count = nodes(source.lessThan(uint(total))).select(leaves, pieces);
        return nodes(uint(count.div(SCATTER_CHUNK).ceil().mul(seen) as never));
      },
      grow: (source, lane, emit) => {
        const plant = nodes(source.mod(uint(total))).toVar();
        const place = column(plant, 0).toVar();
        const turn = column(plant, 1).toVar();
        const span = column(plant, 3).toVar();
        const order = nodes(float(lane as never)).toVar();
        const id = nodes(plant.shiftLeft(uint(PART_BITS))).bitOr(lane);
        If(source.greaterThanEqual(uint(total)), () => {
          const away = place.xyz.sub(eye.xyz).length();
          const pieces = call(stemShare, away, column(plant, 4).zw).mul(span.w).floor();
          If(order.lessThan(pieces), () => emit(uint(3) as never, [id]));
          Return();
        });
        const keep = keepOf(place, turn).toVar();
        If(order.greaterThanEqual(nodes(keep.mul(1.25)).min(1).mul(span.y)), () => Return());
        const leaf = leafAt(span.x, lane);
        const own = leaf.place.toVar();
        const at = call(turned, own, place, turn).toVar();
        const toEye = eye.xyz.sub(at).toVar();
        const distance = nodes(toEye.length()).toVar();
        const length = own.w.mul(place.w).mul(max(1, nodes(float(1)).div(keep.sqrt()) as never));
        const size = nodes(length).toVar();
        If(call(leafMargin, clip, at, size).lessThan(0), () => Return());
        const open = call(openTo, leaf.trait(2), toEye.div(distance), turn);
        If(distance.greaterThan(4).and(open.lessThan(0.015)), () => Return());
        const covers = size.div(distance).mul(pixels);
        const level = covers
          .greaterThan(15)
          .select(uint(0), covers.greaterThan(5.5).select(uint(1), uint(2)));
        emit(level, [id]);
      },
    });

    const around = shadeRegion(options.shade, placements, look.prototypes);
    this.#region = around;
    this.#shade = new RenderTarget(around.resolution, around.resolution, {
      depthBuffer: false,
      format: RGFormat,
      generateMipmaps: true,
      magFilter: LinearFilter,
      minFilter: LinearMipmapLinearFilter,
    });
    this.#shade.texture.name = "LeafFoliage3D ground shade";
    this.#casters = this.#buildCasters(placements, plantNodes, leafNodes, column);
  }

  /** Pixels a leaf covers before its plant is thinned, on a 720-line frame; live. Larger is faster. */
  get leafPixels(): number {
    return this.#leafPixels.value;
  }
  set leafPixels(value: number) {
    if (!(value > 0)) throw new Error(`LeafFoliage3D.leafPixels must be above 0, got ${value}.`);
    this.#leafPixels.value = value;
  }

  /**
   * Shade 0..1 the plants cast on the ground at `xz` (vec2, the node's own space), 0 past the
   * covered square. Give it to `meadowGrass({ shade })` and to the ground's own material. `level`
   * picks a mip, which a compute kernel must do; left out, the pixel picks.
   */
  groundShade(xz: Kernel, level?: number): Kernel {
    const { size, x, z } = this.#region;
    const centred = xz
      .sub(vec3(x, z, 0).xy)
      .div(size)
      .toVar();
    const read = texture(this.#shade.texture, centred.add(0.5) as never);
    const shade = nodes(level === undefined ? read : read.level(float(level))).r;
    const inside = nodes(centred.abs()).toVar();
    return nodes(shade.mul(nodes(max(inside.x, inside.y)).lessThan(0.5).select(1, 0)));
  }

  override detach(): void {
    if (this.released) return;
    super.detach();
    this.#shade.dispose();
    this.#casters.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.geometry.dispose();
      (node.material as Material).dispose();
    });
  }

  protected override beforeDispatch(renderer: IRendererLike): void {
    this.look.update?.(this);
    const sun = this.look.sunDirection;
    const version = this.look.version ?? 0;
    if (this.#baked.dot(sun) >= SUN_STEP && version === this.#bakedVersion) return;
    this.#baked.copy(sun);
    this.#bakedVersion = version;
    // A sun on the horizon throws endless shade; past 3 degrees the slide stops growing.
    this.#sun.value.set(sun.x, Math.max(sun.y, 0.05), sun.z);
    // quality-allow: the facade types `raw` narrowly; the instance is three's Renderer.
    const raw = renderer.raw as unknown as Renderer;
    const target = raw.getRenderTarget();
    const autoClear = raw.autoClear;
    try {
      raw.autoClear = true;
      raw.setRenderTarget(this.#shade);
      raw.render(this.#casters, casterCamera);
    } finally {
      raw.setRenderTarget(target);
      raw.autoClear = autoClear;
    }
  }

  /** Every leaf slid along the sun ray onto the ground, in one draw. */
  #buildCasters(
    placements: readonly IFoliagePlacement[],
    plantNodes: (plant: Kernel) => Kernel,
    leafNodes: (first: Kernel, part: Kernel) => Kernel,
    column: (plant: Kernel, at: number) => Kernel,
  ): Scene {
    const { size, x, z } = this.#region;
    const { prototypes, silhouette } = this.look;
    const chunks: number[] = [];
    placements.forEach((placement, plant) => {
      const kind = prototypes[placement.plant] as IFoliagePrototype;
      const scale = placement.scale ?? 1;
      const reach = size / 2 + kind.radius * scale + kind.height * scale * 3;
      if (Math.max(Math.abs(placement.x - x), Math.abs(placement.z - z)) > reach) return;
      const count = kind.leaves.length / 4;
      const drawn = Math.min(count, count * 1.25 * shadeKeep(kind.leafSize * scale));
      for (let at = 0; at * SCATTER_CHUNK < drawn; at += 1) chunks.push(plant | (at << 16));
    });
    const scene = new Scene();
    if (chunks.length === 0) return scene;
    const list = new StorageBufferAttribute(Uint32Array.from(chunks), 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(silhouette.geometry.index);
    for (const [name, attribute] of Object.entries(silhouette.geometry.attributes))
      geometry.setAttribute(name, attribute as never);
    geometry.instanceCount = chunks.length * SCATTER_CHUNK;
    const entry = nodes(storage(list, "uint")).element(instanceIndex.shiftRight(uint(6)));
    const plant = nodes(entry.bitAnd(uint(0xffff)));
    const lane = nodes(instanceIndex.bitAnd(uint(SCATTER_CHUNK - 1)));
    const part = nodes(entry.shiftRight(uint(16)).mul(uint(SCATTER_CHUNK)).add(lane));
    const span = column(plant, 3);
    const quarter = nodes(column(plant, 1).z.mul(column(plant, 0).w).div(SHADE_LEAF));
    const keep = nodes(quarter.mul(quarter).min(1));
    const fits = nodes(float(part as never)).lessThan(span.y.mul(keep).mul(1.25).min(span.y));
    const spread = nodes(max(1, nodes(float(1)).div(keep.sqrt()) as never));
    const world = silhouette.position({
      growth: nodes(fits.select(spread, float(0))),
      leaf: leafNodes(span.x, part),
      plant: plantNodes(plant),
    });
    const sun = nodes(this.#sun);
    const ground = world.xz.sub(sun.xz.div(sun.y).mul(world.y.sub(column(plant, 0).y)));
    const at = nodes(ground.sub(vec3(x, z, 0).xy).div(size / 2));
    const material = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, side: 2 });
    material.vertexNode = vec4(at.x, at.y.negate(), 0.5, 1) as never;
    material.colorNode = vec4(1, 1, 1, 1) as never;
    material.toneMapped = false;
    material.fog = false;
    const mesh = new Mesh(geometry, material);
    mesh.name = "LeafFoliage3D ground shade";
    mesh.frustumCulled = false;
    scene.add(mesh);
    return scene;
  }
}

const casterCamera = new OrthographicCamera();
/** Leaves smaller than this are drawn fewer and larger in the shade, metres. */
const SHADE_LEAF = 0.15;
const shadeKeep = (leaf: number): number => Math.min((leaf / SHADE_LEAF) ** 2, 1);

function shadeRegion(
  asked: ILeafFoliage3DOptions["shade"],
  placements: readonly IFoliagePlacement[],
  prototypes: readonly IFoliagePrototype[],
) {
  const texels = (size: number): number =>
    Math.min(4096, 2 ** Math.ceil(Math.log2(Math.max(64, size / 0.0626))));
  if (asked !== undefined) {
    if (!(asked.size > 0)) throw new Error("LeafFoliage3D.shade.size must be above 0.");
    return { ...asked, resolution: asked.resolution ?? texels(asked.size) };
  }
  let [minX, minZ, maxX, maxZ] = [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  for (const { plant, scale = 1, x, z } of placements) {
    const reach = ((prototypes[plant] as IFoliagePrototype).radius + 2) * scale;
    minX = Math.min(minX, x - reach);
    maxX = Math.max(maxX, x + reach);
    minZ = Math.min(minZ, z - reach);
    maxZ = Math.max(maxZ, z + reach);
  }
  const size = Math.max(maxX - minX, maxZ - minZ);
  return { resolution: texels(size), size, x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
}

function joinPrototypes(prototypes: readonly IFoliagePrototype[]) {
  const firsts: { readonly leaf: number; readonly stem: number }[] = [];
  let leaf = 0;
  let stem = 0;
  prototypes.forEach(({ leaves, stems, traits }, at) => {
    // One model in two styles is stored once.
    const twin = prototypes.findIndex((other) => other.leaves === leaves);
    if (twin < at) {
      firsts.push(firsts[twin] as (typeof firsts)[0]);
      return;
    }
    const count = leaves.length / 4;
    const pieces = stems.length / 8;
    if (!Number.isInteger(count) || count < 1 || count > MAX_PARTS || pieces > MAX_PARTS)
      throw new Error(
        `LeafFoliage3D prototype ${at} has ${count} leaves and ${pieces} stem pieces; each may be up to ${MAX_PARTS}.`,
      );
    if (traits.length !== count * TRAIT_WORDS)
      throw new Error(`LeafFoliage3D prototype ${at} needs ${TRAIT_WORDS} trait words a leaf.`);
    firsts.push({ leaf, stem });
    leaf += count;
    stem += pieces;
  });
  const joined = {
    firsts,
    leaves: new Float32Array(leaf * 4),
    stems: new Float32Array(Math.max(1, stem) * 8),
    traits: new Uint32Array(leaf * TRAIT_WORDS),
  };
  prototypes.forEach((kind, at) => {
    const first = firsts[at] as (typeof firsts)[0];
    joined.leaves.set(kind.leaves, first.leaf * 4);
    joined.traits.set(kind.traits, first.leaf * TRAIT_WORDS);
    joined.stems.set(kind.stems, first.stem * 8);
  });
  return joined;
}

function plantRecords(
  prototypes: readonly IFoliagePrototype[],
  parts: ReturnType<typeof joinPrototypes>,
  placements: readonly IFoliagePlacement[],
): Float32Array {
  const out = new Float32Array(placements.length * PLANT_COLUMNS * 4);
  placements.forEach((placement, at) => {
    const kind = prototypes[placement.plant];
    const first = parts.firsts[placement.plant];
    if (kind === undefined || first === undefined)
      throw new Error(
        `LeafFoliage3D placement ${at} asks for plant ${placement.plant}; the look has ${prototypes.length}.`,
      );
    const { scale = 1, tint = 0.5, x, y, yaw = 0, z } = placement;
    if (![x, y, z, yaw].every(Number.isFinite) || !(scale > 0))
      throw new Error(`LeafFoliage3D placement ${at} needs finite numbers and a scale above 0.`);
    out.set(
      [
        ...[x, y, z, scale],
        ...[Math.cos(yaw), Math.sin(yaw), kind.leafSize, tint],
        ...[kind.height, placement.plant, 0, 0],
        ...[first.leaf, kind.leaves.length / 4, first.stem, kind.stems.length / 8],
        ...[kind.centre * scale, kind.radius * scale, ...kind.stemReach],
      ],
      at * PLANT_COLUMNS * 4,
    );
  });
  return out;
}
