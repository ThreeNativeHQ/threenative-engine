import {
  type BufferGeometry,
  type Camera,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  type Vector3,
} from "three";
import { copyMatrixWorld, fillSprites } from "./engine-hooks.js";
import { InstancedBatch } from "./instanced-batch.js";

const RECORD_FIELDS = 9;

/** Options for a camera-facing atlas sprite batch. */
export interface ISpriteBatchOptions {
  /** The shape every sprite draws, supplied by the game. */
  readonly geometry: BufferGeometry;
  /** The surface every sprite draws with, supplied by the game. */
  readonly material: Material;
  /** Most sprites one flush can hold. */
  readonly capacity: number;
  /** Atlas columns. Default 1. */
  readonly columns?: number;
  /** Atlas rows. Default 1. */
  readonly rows?: number;
  /** Draw far sprites first. */
  readonly sorted?: boolean;
  /** Direction to the light, for materials that shade sprites. */
  readonly light?: Vector3;
}

/**
 * Draw many camera-facing atlas sprites in one instanced draw.
 *
 * Each sprite is a plain number record; the owned engine builds its camera-facing matrix, atlas
 * cell, lighting and far-to-near sort in C++ and queues the prefix upload. Plain three.js runs the
 * same algorithm in JavaScript.
 */
export class SpriteBatch3D extends InstancedMesh {
  readonly #capacity: number;
  readonly #columns: number;
  readonly #rows: number;
  readonly #sorted: boolean;
  readonly #light: Vector3 | undefined;
  readonly #records: Float32Array;
  readonly #cell: InstancedBufferAttribute;
  readonly #lightAttribute: InstancedBufferAttribute | undefined;
  readonly #camera = new Float64Array(12);
  readonly #way = new Float64Array(2);
  readonly #view = new Matrix4();
  readonly #shelf: Uint8Array;
  readonly #room = new Uint16Array(129);
  #count = 0;

  constructor(options: ISpriteBatchOptions) {
    if (options === undefined || options === null)
      throw new Error("SpriteBatch3D requires geometry, material and capacity options.");
    if (options.geometry === undefined || options.geometry === null)
      throw new Error("SpriteBatch3D.geometry is required.");
    if (options.material === undefined || options.material === null)
      throw new Error("SpriteBatch3D.material is required; the batch never chooses one.");
    const capacity = options.capacity;
    if (!Number.isSafeInteger(capacity) || capacity < 1)
      throw new Error("SpriteBatch3D.capacity must be a positive integer.");
    const columns = options.columns ?? 1;
    const rows = options.rows ?? 1;
    if (!Number.isSafeInteger(columns) || columns < 1)
      throw new Error("SpriteBatch3D.columns must be a positive integer.");
    if (!Number.isSafeInteger(rows) || rows < 1)
      throw new Error("SpriteBatch3D.rows must be a positive integer.");
    super(options.geometry, options.material, capacity);
    this.#capacity = capacity;
    this.#columns = columns;
    this.#rows = rows;
    this.#sorted = options.sorted ?? false;
    this.frustumCulled = false;
    this.count = 0;
    this.visible = false;
    this.#records = new Float32Array(capacity * RECORD_FIELDS);
    this.#shelf = new Uint8Array(capacity);
    this.#light = options.light ?? undefined;
    this.#cell = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    options.geometry.setAttribute("spriteCell", this.#cell);
    if (this.#light !== undefined) {
      this.#lightAttribute = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      options.geometry.setAttribute("spriteLight", this.#lightAttribute);
    } else {
      this.#lightAttribute = undefined;
    }
  }

  /** Start a frame: resets the sprite count and reads the camera and light axes once. */
  begin(camera: Camera): void {
    if (camera === undefined || camera === null)
      throw new Error("SpriteBatch3D.begin requires a camera.");
    this.#count = 0;
    const view = this.#camera;
    if (copyMatrixWorld(camera, this.#view)) {
      const elements = this.#view.elements;
      view[0] = elements[0] as number;
      view[1] = elements[1] as number;
      view[2] = elements[2] as number;
      view[3] = elements[4] as number;
      view[4] = elements[5] as number;
      view[5] = elements[6] as number;
      view[6] = elements[8] as number;
      view[7] = elements[9] as number;
      view[8] = elements[10] as number;
      view[9] = elements[12] as number;
      view[10] = elements[13] as number;
      view[11] = elements[14] as number;
    } else {
      this.#view.makeRotationFromQuaternion(camera.quaternion);
      const elements = this.#view.elements;
      view[0] = elements[0] as number;
      view[1] = elements[1] as number;
      view[2] = elements[2] as number;
      view[3] = elements[4] as number;
      view[4] = elements[5] as number;
      view[5] = elements[6] as number;
      view[6] = elements[8] as number;
      view[7] = elements[9] as number;
      view[8] = elements[10] as number;
      view[9] = camera.position.x;
      view[10] = camera.position.y;
      view[11] = camera.position.z;
    }
    const light = this.#light;
    if (light !== undefined) {
      this.#way[0] =
        (view[0] as number) * light.x +
        (view[1] as number) * light.y +
        (view[2] as number) * light.z;
      this.#way[1] =
        (view[3] as number) * light.x +
        (view[4] as number) * light.y +
        (view[5] as number) * light.z;
    }
  }

  /**
   * Record one sprite. Ignores a sprite below 0.01 alpha or when the batch is full; writes only
   * numbers into the preallocated record buffer and calls nothing.
   */
  put(
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    frame: number,
    light: number,
    alpha: number,
    rotation = 0,
  ): void {
    if (alpha < 0.01 || this.#count >= this.#capacity) return;
    const at = this.#count * RECORD_FIELDS;
    this.#count += 1;
    const records = this.#records;
    records[at] = x;
    records[at + 1] = y;
    records[at + 2] = z;
    records[at + 3] = width;
    records[at + 4] = height;
    records[at + 5] = frame;
    records[at + 6] = light;
    records[at + 7] = alpha;
    records[at + 8] = rotation;
  }

  /** Fill the instance data and queue one prefix upload per attribute. */
  flush(): void {
    const count = this.#count;
    const cell = this.#cell;
    const lightAttribute = this.#lightAttribute;
    const light = lightAttribute === undefined ? null : this.#way;
    if (
      fillSprites(
        this,
        this.#records.subarray(0, Math.max(1, count) * RECORD_FIELDS),
        count,
        this.#columns,
        this.#rows,
        this.#sorted,
        this.#camera,
        light,
        cell,
        lightAttribute ?? null,
      )
    )
      return;
    const records = this.#records;
    const view = this.#camera;
    const rx = view[0] as number;
    const ry = view[1] as number;
    const rz = view[2] as number;
    const ux = view[3] as number;
    const uy = view[4] as number;
    const uz = view[5] as number;
    const bx = view[6] as number;
    const by = view[7] as number;
    const bz = view[8] as number;
    const ex = view[9] as number;
    const ey = view[10] as number;
    const ez = view[11] as number;
    const places = this.instanceMatrix.array as Float32Array;
    const cells = cell.array as Float32Array;
    const lights = lightAttribute?.array as Float32Array | undefined;
    const wayX = this.#way[0] as number;
    const wayY = this.#way[1] as number;
    const columns = this.#columns;
    const rows = this.#rows;
    const write = (to: number, base: number): void => {
      const x = records[base] as number;
      const y = records[base + 1] as number;
      const z = records[base + 2] as number;
      const width = records[base + 3] as number;
      const height = records[base + 4] as number;
      const frame = records[base + 5] as number;
      const shade = records[base + 6] as number;
      const alpha = records[base + 7] as number;
      const rotation = records[base + 8] as number;
      const c = Math.cos(rotation);
      const s = Math.sin(rotation);
      const m = to * 16;
      places[m] = (rx * c + ux * s) * width;
      places[m + 1] = (ry * c + uy * s) * width;
      places[m + 2] = (rz * c + uz * s) * width;
      places[m + 3] = 0;
      places[m + 4] = (ux * c - rx * s) * height;
      places[m + 5] = (uy * c - ry * s) * height;
      places[m + 6] = (uz * c - rz * s) * height;
      places[m + 7] = 0;
      places[m + 8] = bx;
      places[m + 9] = by;
      places[m + 10] = bz;
      places[m + 11] = 0;
      places[m + 12] = x;
      places[m + 13] = y;
      places[m + 14] = z;
      places[m + 15] = 1;
      const cellIndex = Math.floor(frame);
      const at = to * 4;
      cells[at] = cellIndex % columns;
      cells[at + 1] = rows - 1 - Math.floor(cellIndex / columns);
      cells[at + 2] = shade;
      cells[at + 3] = alpha;
      if (lights !== undefined) {
        const atLight = to * 3;
        lights[atLight] = wayX * c + wayY * s;
        lights[atLight + 1] = wayY * c - wayX * s;
        lights[atLight + 2] = Math.min(width, height);
      }
    };
    if (this.#sorted) {
      const shelf = this.#shelf;
      const room = this.#room;
      room.fill(0);
      for (let index = 0; index < count; index += 1) {
        const base = index * RECORD_FIELDS;
        const deep =
          (ex - (records[base] as number)) * bx +
          (ey - (records[base + 1] as number)) * by +
          (ez - (records[base + 2] as number)) * bz;
        const bin = 127 - Math.min(127, 8 * Math.sqrt(Math.max(0, deep)));
        shelf[index] = bin;
        const slot = (shelf[index] as number) + 1;
        room[slot] = (room[slot] as number) + 1;
      }
      for (let index = 1; index < 129; index += 1)
        room[index] = (room[index] as number) + (room[index - 1] as number);
      for (let index = 0; index < count; index += 1) {
        const bin = shelf[index] as number;
        const to = room[bin] as number;
        room[bin] = to + 1;
        write(to, index * RECORD_FIELDS);
      }
    } else {
      for (let index = 0; index < count; index += 1) write(index, index * RECORD_FIELDS);
    }
    this.count = count;
    this.visible = count > 0;
    if (lightAttribute === undefined) InstancedBatch.uploadPrefix(this, cell);
    else InstancedBatch.uploadPrefix(this, cell, lightAttribute);
  }
}
