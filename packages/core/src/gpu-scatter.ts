import {
  type BufferAttribute,
  type BufferGeometry,
  type Camera,
  Group,
  InstancedBufferGeometry,
  type Material,
  Matrix4,
  Mesh,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import {
  Fn,
  If,
  Loop,
  Return,
  atomicAdd,
  atomicSub,
  instanceIndex,
  storage,
  uint,
  uniform,
  wgslFn,
} from "three/tsl";
import { IndirectStorageBufferAttribute, StorageBufferAttribute } from "three/webgpu";
import type { IComputeDriven } from "./compute-driven.js";
import { type IRendererLike, hasHiddenAncestor } from "./renderer.js";
import { DRAW_ARGS_WORDS, type Kernel, nodes } from "./world-gpu-types.js";
import { localClip, localPoint } from "./world-root-frame.js";

/** Threads per chunk: one workgroup of the engine's compute emitter grows one chunk. */
export const SCATTER_CHUNK = 64;
/** A list entry is `source | chunk << 16`, so both stay below this. */
const HALF_WORD = 65_536;

/** One indirect draw: every instance the kernel appends to it is one copy of `geometry`. */
export interface IScatterGroup {
  readonly name: string;
  /** The most instances this draw can hold; the kernel drops the rest and counts them out. */
  readonly capacity: number;
  /** An indexed shape. The material places its vertices, so `position` may carry any vec3. */
  readonly geometry: BufferGeometry;
  /** `read(word)` is the instance's u32 at that index, in the vertex stage. */
  readonly material: (read: (word: number) => Kernel, view: IScatterView) => Material;
}

/** The camera facts the kernels and the materials share; the node keeps them current. */
export interface IScatterView {
  /** vec4: the eye in the node's own space, and the clock in seconds. */
  readonly eye: Kernel;
  /** mat4: clip space from a point in the node's own space. */
  readonly clip: Kernel;
  /** float: pixels one radian covers at the centre of the frame. */
  readonly pixels: Kernel;
  /** float: the frame's height in pixels. */
  readonly height: Kernel;
}

/** Appends one instance of `words` to a draw group; the group may be chosen per thread. */
export type ScatterEmit = (group: Kernel, words: readonly Kernel[]) => void;

interface IScatterProgram {
  readonly groups: readonly IScatterGroup[];
  /** Draws each group before the same group of a scatter without it: tall cover hides what stands behind. */
  readonly covers?: boolean;
  /** u32 words per instance. */
  readonly words: number;
  /** Things the cull kernel tests, one thread each. */
  readonly sources: number;
  /** The most 64-thread chunks one frame grows; a chunk past it is dropped, last source first. */
  readonly chunkCapacity: number;
  /** Chunks this source needs from this eye, 0 when it is out of sight. Runs inside a kernel. */
  readonly chunks: (source: Kernel) => Kernel;
  /** One candidate instance: `lane` counts from 0 across the source's chunks. */
  readonly grow: (source: Kernel, lane: Kernel, emit: ScatterEmit) => void;
}

/** Whether a sphere touches the four side planes of a clip matrix; near and far never decide. */
export const sphereInView = wgslFn(`
fn tnScatterSphere(clip: mat4x4f, sphere: vec4f) -> f32 {
  let rows = transpose(clip);
  let p = vec4f(sphere.xyz, 1.0);
  var seen = 1.0;
  for (var i = 0u; i < 4u; i++) {
    let plane = rows[3] + rows[i / 2u] * select(1.0, -1.0, (i & 1u) == 1u);
    if (dot(plane, p) < -sphere.w * length(plane.xyz)) { seen = 0.0; }
  }
  return seen;
}`);

/**
 * Instances grown on the GPU every frame: cull sources, list their chunks, grow each chunk's
 * instances and append the visible ones to indirect draws. The CPU writes three uniforms and one
 * `compute` call a frame; it holds no instance, no matrix and no visibility list.
 *
 * Three kernels, one pass: `reset` zeroes the draw counts, `cull` runs one thread per source and
 * lists the chunks it needs, `grow` runs one workgroup per listed chunk. The engine has no indirect
 * dispatch, so `grow` is dispatched at its capacity and a workgroup past the list returns on its
 * first test.
 */
export abstract class GpuScatter extends Group implements IComputeDriven {
  readonly processCadence = "render" as const;
  readonly processDuringStartup = true;
  readonly onlyForDraw = true;
  readonly view: IScatterView;
  /** Seconds the wind and sway read; null follows the simulation clock. */
  clock: number | null = null;
  readonly #clip = uniform(new Matrix4());
  readonly #eye = uniform(new Vector4());
  readonly #pixels = uniform(1);
  readonly #height = uniform(1);
  #kernels: readonly unknown[] = [];
  #args: IndirectStorageBufferAttribute | undefined;
  #released = false;

  protected constructor() {
    super();
    this.view = {
      clip: nodes(this.#clip),
      eye: nodes(this.#eye),
      height: nodes(this.#height),
      pixels: nodes(this.#pixels),
    };
  }

  /** The indirect records, five u32 a draw; word 1 is the instance count. Read it with `GPUReadback`. */
  get drawArgs(): IndirectStorageBufferAttribute {
    if (this.#args === undefined) throw new Error(`${this.name}: drawArgs before build`);
    return this.#args;
  }

  get warmupNodes(): readonly unknown[] {
    return this.#kernels;
  }

  get released(): boolean {
    return this.#released;
  }

  attachRenderer(renderer: IRendererLike): void {
    if (renderer.kind !== "webgpu")
      throw new Error(`${this.name} needs WebGPU compute; the renderer is "${renderer.kind}".`);
  }

  detach(): void {
    if (this.#released) return;
    this.#released = true;
    for (const child of [...this.children]) {
      if (!(child instanceof Mesh)) continue;
      child.geometry.dispose();
      (child.material as Material).dispose();
      this.remove(child);
    }
  }

  process(
    renderer: IRendererLike,
    camera?: Camera,
    _covered?: boolean,
    _view?: undefined,
    simulatedSeconds?: number,
  ): void {
    if (camera === undefined || this.#released || !this.visible || hasHiddenAncestor(this)) return;
    // The kernels answer for one drawn frame. On a frame that is not drawn they would only pile up.
    if ((renderer.raw as { frameGated?(): boolean }).frameGated?.() === true) return;
    localClip(this.#clip.value, camera, this.matrixWorld);
    localPoint(eye.setFromMatrixPosition(camera.matrixWorld), this.matrixWorld);
    const seconds = this.clock ?? simulatedSeconds ?? performance.now() / 1000;
    this.#eye.value.set(eye.x, eye.y, eye.z, seconds);
    const raw = renderer.raw as { getDrawingBufferSize(target: Vector2): Vector2 };
    const height = raw.getDrawingBufferSize(size).y;
    const pixels = ((camera.projectionMatrix.elements[5] as number) * height) / 2;
    if (this.#pixels.value !== pixels) this.#pixels.value = pixels;
    if (this.#height.value !== height) this.#height.value = height;
    this.beforeDispatch(renderer);
    renderer.compute(this.#kernels);
  }

  /** The last CPU step before the dispatch: a uniform the subclass or its look keeps current. */
  protected beforeDispatch(_renderer: IRendererLike): void {}

  protected build(program: IScatterProgram): void {
    const { groups, sources, words } = program;
    if (sources > HALF_WORD)
      throw new Error(`${this.name}: ${sources} sources exceed ${HALF_WORD}; split the node.`);
    const chunkCapacity = Math.max(1, Math.ceil(program.chunkCapacity));
    const records = new Uint32Array(groups.length * DRAW_ARGS_WORDS);
    const bases: number[] = [];
    let total = 0;
    groups.forEach((group, at) => {
      const index = group.geometry.index;
      if (index === null) throw new Error(`${this.name}: group "${group.name}" needs an index.`);
      records[at * DRAW_ARGS_WORDS] = index.count;
      bases.push(total);
      total += group.capacity;
    });
    const args = new IndirectStorageBufferAttribute(records, 1);
    const instances = new StorageBufferAttribute(new Uint32Array(total * words), 1);
    const list = new StorageBufferAttribute(new Uint32Array(chunkCapacity), 1);
    const counter = new StorageBufferAttribute(new Uint32Array(1), 1);
    this.#args = args;
    // One node a buffer: each `storage()` call is a binding of its own, and WebGPU promises only 8.
    const [counterRows, listRows, argsRows, instanceRows] = [counter, list, args, instances].map(
      (buffer) => nodes(storage(buffer, "uint")),
    ) as [Kernel, Kernel, Kernel, Kernel];

    const reset = Fn(() => {
      If(instanceIndex.equal(uint(0)), () => {
        counterRows.element(uint(0)).assign(uint(0));
      });
      If(instanceIndex.greaterThanEqual(uint(groups.length)), () => Return());
      argsRows.element(instanceIndex.mul(uint(DRAW_ARGS_WORDS)).add(uint(1))).assign(uint(0));
    })().compute(groups.length);

    const cull = Fn(() => {
      If(instanceIndex.greaterThanEqual(uint(sources)), () => Return());
      const wanted = nodes(uint(program.chunks(nodes(instanceIndex)) as never)).toVar();
      If(wanted.equal(uint(0)), () => Return());
      const listed = nodes(storage(counter, "uint").toAtomic());
      const at = nodes(atomicAdd(listed.element(uint(0)), wanted as never)).toVar();
      Loop(
        { start: uint(0), end: wanted as never, type: "uint", condition: "<" },
        ({ i }: { i: unknown }) => {
          const chunk = nodes(i);
          If(at.add(chunk).lessThan(uint(chunkCapacity)), () => {
            listRows
              .element(at.add(chunk))
              .assign(instanceIndex.bitOr(chunk.shiftLeft(uint(16)) as never));
          });
        },
      );
    })().compute(sources);

    const grow = Fn(() => {
      const workgroup = nodes(instanceIndex.shiftRight(uint(6)));
      If(workgroup.greaterThanEqual(counterRows.element(uint(0))), () => Return());
      const entry = listRows.element(workgroup).toVar();
      const source = entry.bitAnd(uint(HALF_WORD - 1));
      const lane = entry
        .shiftRight(uint(16))
        .mul(uint(SCATTER_CHUNK))
        .add(instanceIndex.bitAnd(uint(SCATTER_CHUNK - 1)));
      const counts = nodes(storage(args, "uint").toAtomic());
      // A group chosen per thread reads its base and capacity from these, one select a group.
      const pick = (group: Kernel, values: readonly number[]): Kernel =>
        values.reduceRight<Kernel>(
          (rest, value, at) =>
            at === values.length - 1
              ? nodes(uint(value))
              : nodes(group.equal(uint(at)).select(uint(value), rest)),
          nodes(uint(0)),
        );
      program.grow(nodes(source), nodes(lane), (group, values) => {
        if (values.length !== words)
          throw new Error(`${this.name}: an instance is ${words} words, got ${values.length}.`);
        const chosen = nodes(uint(group as never)).toVar();
        const count = counts.element(chosen.mul(uint(DRAW_ARGS_WORDS)).add(uint(1)));
        const taken = nodes(atomicAdd(count as never, uint(1))).toVar();
        const full = taken.greaterThanEqual(
          pick(
            chosen,
            groups.map((g) => g.capacity),
          ),
        );
        If(full, () => {
          atomicSub(count as never, uint(1));
        });
        If(full.not(), () => {
          const at = pick(chosen, bases).add(taken).mul(uint(words)).toVar();
          values.forEach((value, word) => {
            instanceRows.element(at.add(uint(word))).assign(value);
          });
        });
      });
    })().compute(chunkCapacity * SCATTER_CHUNK);

    reset.setName(`${this.name}Reset`);
    cull.setName(`${this.name}Cull`);
    grow.setName(`${this.name}Grow`);
    this.#kernels = [reset, cull, grow];

    groups.forEach((group, at) => {
      const geometry = new InstancedBufferGeometry();
      geometry.setIndex(group.geometry.index);
      for (const [name, attribute] of Object.entries(group.geometry.attributes))
        geometry.setAttribute(name, attribute as BufferAttribute);
      geometry.instanceCount = group.capacity;
      geometry.setIndirect(args, at * DRAW_ARGS_WORDS * 4);
      const base = uint(bases[at] as number);
      const read = (word: number): Kernel =>
        instanceRows.element(instanceIndex.add(base).mul(uint(words)).add(uint(word)));
      const mesh = new Mesh(geometry, group.material(read, this.view));
      mesh.name = `${this.name} ${group.name}`;
      // The kernel culls each instance; the geometry's own bounds say nothing about where they are.
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.raycast = () => {};
      // Groups come near to far, and plants hide what stands behind them: drawn in that order and
      // before the ground, a covered pixel fails its depth test and is not shaded.
      mesh.renderOrder = at - groups.length - (program.covers ? 0.5 : 0);
      this.add(mesh);
    });
  }
}

const eye = new Vector3();
const size = new Vector2();
