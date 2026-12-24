import { type BufferGeometry, type Material, type Vector3, Vector4 } from "three";
import {
  If,
  Return,
  float,
  max,
  mix,
  smoothstep,
  storage,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
  wgslFn,
} from "three/tsl";
import { StorageBufferAttribute } from "three/webgpu";
import { GpuScatter, type IScatterView, SCATTER_CHUNK, sphereInView } from "./gpu-scatter.js";
import type { IGrassFieldBounds } from "./grass-field.js";
import { type Kernel, nodes } from "./world-gpu-types.js";

/** Metres a side of one tile: a tile owns one blade sequence, so its cost is one cull thread. */
const TILE = 4;
/** The exponent blades thin with past `fullDensityRadius`; the look widens what is left. */
const FALLOFF = 1.6;
/** Characters one meadow answers to, the camera apart. */
const PUSHERS = 4;
/** Ground samples past this are a bounds mistake, not a meadow: 64 MB on the GPU. */
const MAX_SAMPLES = 8_388_608;

/** One candidate blade inside the kernel. */
export interface IGrassCandidate {
  /** vec2: the blade's tile on the world grid of `TILE` metres. */
  readonly tile: Kernel;
  /** uint: the blade's place in its tile's sequence; a prefix covers the tile evenly. */
  readonly index: Kernel;
  /** vec4: the eye and the clock. */
  readonly eye: Kernel;
  /** Ends the thread unless a blade at `xz` is dense enough and in view; answers its facts. */
  admit(xz: Kernel): IGrassAdmitted;
  /** vec4 (x, z, radius, strength) of whoever pushes hardest on a blade at `xz`; strength 0 is nobody. */
  push(xz: Kernel, ground: Kernel): Kernel;
  /** Appends the blade to draw `group`; `words` is the look's own packing. */
  emit(group: Kernel, words: readonly Kernel[]): void;
  /** Runs `then` on the threads where `condition` holds. */
  when(condition: Kernel, then: () => void): void;
}

export interface IGrassAdmitted {
  /** float: metres from the eye along the ground. */
  readonly distance: Kernel;
  /** float: the share of `density` standing here, 0..1. A look widens blades by its inverse. */
  readonly density: Kernel;
  /** float: 0..1, the blade growing in as its share of the sequence comes into range. */
  readonly fade: Kernel;
  /** float: ground height at the blade. */
  readonly height: Kernel;
}

/** What the grass is: its shapes, how a blade grows and its materials. The node decides none of it. */
export interface IGrassLook {
  readonly name: string;
  readonly words: number;
  readonly groups: readonly {
    readonly name: string;
    readonly capacity: number;
    readonly geometry: BufferGeometry;
    readonly material: (read: (word: number) => Kernel, view: IScatterView) => Material;
  }[];
  /** Builds the growth graph once; it runs on the GPU for every candidate blade. */
  grow(blade: IGrassCandidate): void;
  /** Runs before each dispatch, for uniforms that follow the scene. */
  update?(grass: MeadowGrass3D): void;
}

/** Somebody who walks through the grass; `position` is read each frame, at the feet. */
export interface IGrassPusher {
  readonly position: Vector3;
  /** Metres to the last blade that moves. Default 1. */
  readonly radius?: number;
}

export interface IMeadowGrass3DOptions {
  readonly look: IGrassLook;
  /** Ground height at (x, z). Sampled once over `bounds`; call `resample()` after the ground moves. */
  readonly getHeight: (x: number, z: number) => number;
  /** Coverage 0..1 at (x, z): paths, clearings, water. Default 1. */
  readonly getDensity?: (x: number, z: number, height: number) => number;
  /** Where grass may stand. */
  readonly bounds: IGrassFieldBounds;
  /** Metres between ground samples. Default 0.75. */
  readonly heightSampleSpacing?: number;
  /** Blades per square metre near the eye. Default 640. */
  readonly density?: number;
  /** Metres of full density round the eye. Default 7. */
  readonly fullDensityRadius?: number;
  /** Metres to the last blade. Default 150. */
  readonly drawDistance?: number;
}

const density = wgslFn(`
fn tnGrassDensity(d: f32, near: f32, far: f32) -> f32 {
  return min(1.0, pow(near / max(d, 0.01), ${FALLOFF})) * (1.0 - smoothstep(far * 0.72, far, d));
}`);

/** Who pushes a blade hardest: the nearer of two (x, z, radius, strength). */
const nearerPusher = wgslFn(`
fn tnGrassPusher(p: vec3f, best: vec4f, who: vec4f) -> vec4f {
  // the feet clear the blades a metre up
  let strength = select(0.0, 1.0 - smoothstep(0.3, 1.0, who.y - p.y), who.w > 0.0);
  let mine = strength * (1.0 - length(p.xz - who.xz) / max(who.w, 0.001));
  let theirs = best.w * (1.0 - length(p.xz - best.xy) / best.z);
  return select(best, vec4f(who.x, who.z, who.w, strength), mine > max(theirs, 0.0));
}`);

const bladeInView = wgslFn(`
fn tnGrassInView(clip: mat4x4f, p: vec3f) -> bool {
  let c = clip * vec4f(p.x, p.y + 0.3, p.z, 1.0);
  let m = c.w * 1.04 + 0.9;
  return !(c.w < -0.6 || abs(c.x) > m || abs(c.y) > m);
}`);

/** The JS mirror of the kernel's density curve; it sizes the chunk list and the tests read it. */
export function grassDensityAt(distance: number, near: number, far: number): number {
  const edge = Math.min(1, Math.max(0, (distance - far * 0.72) / (far * 0.28)));
  const fall = Math.min(1, (near / Math.max(distance, 0.01)) ** FALLOFF);
  return fall * (1 - edge * edge * (3 - 2 * edge));
}

/** Tile offsets round the eye's own tile, nearest first, as x, z pairs. */
export function grassTiles(drawDistance: number): Float32Array {
  const reach = Math.ceil(drawDistance / TILE);
  const tiles: [number, number, number][] = [];
  for (let z = -reach; z <= reach; z += 1)
    for (let x = -reach; x <= reach; x += 1) {
      const gap = Math.hypot(Math.max(Math.abs(x) - 1, 0), Math.max(Math.abs(z) - 1, 0)) * TILE;
      if (gap <= drawDistance) tiles.push([gap, x, z]);
    }
  tiles.sort((a, b) => a[0] - b[0]);
  return Float32Array.from(tiles.flatMap(([, x, z]) => [x, z]));
}

/**
 * Dense grass that lives on the GPU: every blade is grown, thinned, culled and drawn there each
 * frame, in one indirect draw per level of detail however large the meadow is.
 *
 * The node owns the mechanism: a low-discrepancy blade sequence per 4 m tile, density that falls
 * off without a pop because a far tile evaluates a shorter prefix of the same sequence, culling,
 * and compaction. What a blade is comes from `look`; `meadowGrass()` in
 * `@threenative/procedural-environment/meadow` is a ready one.
 */
export class MeadowGrass3D extends GpuScatter {
  readonly look: IGrassLook;
  readonly bounds: IGrassFieldBounds;
  /** Up to 4 characters who push the grass aside. Change the list or move its positions at any time. */
  pushers: readonly IGrassPusher[] = [];
  /** Whether the camera pushes the grass aside too, as a first-person walker does. Default true. */
  cameraPushes = true;
  readonly #camera = uniform(1);
  readonly #density = uniform(1);
  readonly #far = uniform(1);
  readonly #feet = Array.from({ length: PUSHERS }, () => uniform(new Vector4()));
  readonly #most: { readonly density: number; readonly drawDistance: number };
  readonly #options: IMeadowGrass3DOptions;
  readonly #ground: StorageBufferAttribute;
  readonly #groundRows: Kernel;
  readonly #cells: { readonly x: number; readonly z: number; readonly spacing: number };

  constructor(options: IMeadowGrass3DOptions) {
    super();
    this.name = "MeadowGrass3D";
    const perMetre = positive("density", options.density ?? 640);
    const near = positive("fullDensityRadius", options.fullDensityRadius ?? 7);
    const far = positive("drawDistance", options.drawDistance ?? 150);
    const spacing = positive("heightSampleSpacing", options.heightSampleSpacing ?? 0.75);
    const { minX, minZ, maxX, maxZ } = options.bounds;
    if (!(minX < maxX && minZ < maxZ) || ![minX, minZ, maxX, maxZ].every(Number.isFinite))
      throw new Error("MeadowGrass3D.bounds must be finite with min below max.");
    const x = Math.ceil((maxX - minX) / spacing) + 1;
    const z = Math.ceil((maxZ - minZ) / spacing) + 1;
    if (x * z > MAX_SAMPLES)
      throw new Error(
        `MeadowGrass3D.bounds needs ${x * z} ground samples, more than ${MAX_SAMPLES}: raise heightSampleSpacing (${spacing} m) or split the meadow.`,
      );
    const perTile = perMetre * TILE * TILE;
    if (perTile / SCATTER_CHUNK > 65_535)
      throw new Error(
        `MeadowGrass3D.density ${perMetre} is past the 262,140 blades/m² a tile holds.`,
      );
    this.#most = { density: perMetre, drawDistance: far };
    this.#density.value = perMetre;
    this.#far.value = far;
    this.look = options.look;
    this.bounds = options.bounds;
    this.#options = options;
    this.#cells = { x, z, spacing };
    this.#ground = new StorageBufferAttribute(new Float32Array(x * z * 2), 2);
    this.#groundRows = nodes(storage(this.#ground, "vec2"));
    this.resample();

    const offsets = grassTiles(far);
    const sources = offsets.length / 2;
    const tiles = new StorageBufferAttribute(offsets, 2);
    let everyChunk = 0;
    for (let at = 0; at < sources; at += 1) {
      const gap =
        Math.hypot(
          Math.max(Math.abs(offsets[at * 2] as number) - 1, 0),
          Math.max(Math.abs(offsets[at * 2 + 1] as number) - 1, 0),
        ) * TILE;
      everyChunk += Math.ceil((perTile * grassDensityAt(gap, near, far)) / SCATTER_CHUNK);
    }
    const { clip, eye } = this.view;
    const reach = nodes(this.#far);
    const standing = nodes(this.#density).mul(TILE * TILE);
    const tileRows = nodes(storage(tiles, "vec2"));
    const tileOf = (source: Kernel): Kernel =>
      tileRows.element(source).add(eye.xz.div(TILE).floor());
    const look = options.look;
    this.build({
      groups: look.groups,
      words: look.words,
      sources,
      // Half the ring holds a 180° view; looking straight down sees only the near tiles.
      chunkCapacity: everyChunk / 2,
      chunks: (source) => {
        const tile = tileOf(source).mul(TILE).toVar();
        const gap = nodes(max(tile.sub(eye.xz), eye.xz.sub(tile).sub(TILE)))
          .max(0)
          .length();
        const centre = tile.add(TILE / 2);
        const ground = this.#sample(centre);
        const seen = nodes(
          sphereInView(clip as never, vec4(centre.x, ground.x.add(0.4), centre.y, 4.5) as never),
        );
        const count = nodes(density(gap as never, float(near), reach as never))
          .mul(standing.div(SCATTER_CHUNK))
          .ceil();
        return nodes(uint(count.mul(seen) as never));
      },
      grow: (source, lane, emit) => {
        const admit = (xz: Kernel): IGrassAdmitted => {
          const distance = xz.sub(eye.xz).length().toVar();
          const share = nodes(density(distance as never, float(near), reach as never)).toVar();
          const ground = this.#sample(xz).toVar();
          const order = nodes(float(lane as never));
          const count = share.mul(ground.y).mul(standing).toVar();
          If(order.greaterThanEqual(count), () => Return());
          If(
            nodes(
              bladeInView(clip as never, nodes(vec4(xz.x, ground.x, xz.y, 0)).xyz as never),
            ).not(),
            () => Return(),
          );
          return {
            density: share,
            distance,
            fade: count.sub(order).div(count.mul(0.22)).clamp(0, 1),
            height: ground.x,
          };
        };
        look.grow({
          admit,
          emit,
          eye,
          index: lane,
          push: (xz, ground) => this.#push(xz, ground),
          tile: tileOf(source).toVar(),
          when: (condition, then) => If(condition as never, then),
        });
      },
    });
  }

  /** Blades per square metre near the eye; live, up to the density the meadow was built with. */
  get density(): number {
    return this.#density.value;
  }
  set density(value: number) {
    this.#density.value = within("density", value, this.#most.density);
  }

  /** Metres to the last blade; live, up to the distance the meadow was built with. */
  get drawDistance(): number {
    return this.#far.value;
  }
  set drawDistance(value: number) {
    this.#far.value = within("drawDistance", value, this.#most.drawDistance);
  }

  /** Reads `getHeight` and `getDensity` again over the whole bounds. */
  resample(): void {
    const { x, z, spacing } = this.#cells;
    const { getDensity, getHeight } = this.#options;
    const { maxX, maxZ, minX, minZ } = this.bounds;
    const out = this.#ground.array as Float32Array;
    for (let row = 0; row < z; row += 1)
      for (let column = 0; column < x; column += 1) {
        const px = Math.min(minX + column * spacing, maxX);
        const pz = Math.min(minZ + row * spacing, maxZ);
        const height = getHeight(px, pz);
        const at = (row * x + column) * 2;
        out[at] = height;
        out[at + 1] = Math.min(1, Math.max(0, getDensity?.(px, pz, height) ?? 1));
      }
    this.#ground.needsUpdate = true;
  }

  protected override beforeDispatch(): void {
    if (this.pushers.length > PUSHERS)
      throw new Error(
        `MeadowGrass3D.pushers takes ${PUSHERS} characters, got ${this.pushers.length}: list the nearest ones.`,
      );
    this.#feet.forEach((feet, at) => {
      const pusher = this.pushers[at];
      if (pusher === undefined) {
        if (feet.value.w !== 0) feet.value.set(0, 0, 0, 0);
        return;
      }
      const { x, y, z } = pusher.position;
      feet.value.set(x, y, z, pusher.radius ?? 1);
    });
    const camera = this.cameraPushes ? 1 : 0;
    if (this.#camera.value !== camera) this.#camera.value = camera;
    this.look.update?.(this);
  }

  #push(xz: Kernel, ground: Kernel): Kernel {
    const { eye } = this.view;
    const at = nodes(vec3(xz.x, ground as never, xz.y)).toVar();
    // The camera stands in for its walker's feet, two metres down at most.
    const walker = nodes(vec4(eye.x, eye.y.sub(2), eye.z, this.#camera));
    let best = nodes(vec4(eye.x, eye.z, 1, 0));
    for (const who of [walker, ...this.#feet.map(nodes)])
      best = nodes(nearerPusher(at as never, best as never, who as never)).toVar();
    return best;
  }

  /** vec2 (height, coverage) at a point, bilinear between samples; coverage is 0 past the bounds. */
  #sample(xz: Kernel): Kernel {
    const { x, z, spacing } = this.#cells;
    const { minX, minZ } = this.bounds;
    const raw = xz.sub(vec2(minX, minZ)).div(spacing);
    const at = raw.clamp(vec2(0, 0), vec2(x - 1.001, z - 1.001)).toVar();
    const cell = at.floor().toVar();
    const part = at.sub(cell).toVar();
    const read = (dx: number, dz: number): Kernel =>
      this.#groundRows.element(uint(cell.y.add(dz).mul(x).add(cell.x).add(dx) as never));
    const across = (dz: number): Kernel =>
      nodes(mix(read(0, dz) as never, read(1, dz) as never, part.x));
    const ground = nodes(mix(across(0) as never, across(1) as never, part.y));
    const inside = nodes(
      smoothstep(0, 0.02, nodes(raw.sub(at)).abs().length() as never),
    ).oneMinus();
    return nodes(vec2(ground.x, ground.y.mul(inside)));
  }
}

function positive(name: string, value: number): number {
  if (!(Number.isFinite(value) && value > 0))
    throw new Error(`MeadowGrass3D.${name} must be a finite number above 0, got ${value}.`);
  return value;
}

function within(name: string, value: number, most: number): number {
  if (!(value > 0 && value <= most))
    throw new Error(
      `MeadowGrass3D.${name} must be above 0 and at most the ${most} it was built with, got ${value}.`,
    );
  return value;
}
