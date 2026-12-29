import {
  Euler,
  Matrix4,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Vector3,
} from "three";
import { describe, expect, it } from "vitest";
import { FILL_SPRITES_HOOK } from "../src/engine-hooks.js";
import { SpriteBatch3D } from "../src/sprite-batch.js";

interface ISprite {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  frame: number;
  shade: number;
  alpha: number;
  rotation: number;
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function reference(
  sprites: readonly ISprite[],
  camera: PerspectiveCamera,
  columns: number,
  rows: number,
  sorted: boolean,
  light: Vector3,
): { matrices: Float32Array; cells: Float32Array; lights: Float32Array; count: number } {
  const capacity = sprites.length;
  const matrices = new Float32Array(capacity * 16);
  const cells = new Float32Array(capacity * 4);
  const lights = new Float32Array(capacity * 3);
  const view = new Matrix4().makeRotationFromQuaternion(camera.quaternion).elements;
  const lens = camera.position;
  const way = [
    (view[0] as number) * light.x + (view[1] as number) * light.y + (view[2] as number) * light.z,
    (view[4] as number) * light.x + (view[5] as number) * light.y + (view[6] as number) * light.z,
  ];
  const shelf = new Uint8Array(capacity);
  const room = new Uint16Array(129);
  let count = 0;
  for (const sprite of sprites) {
    if (sprite.alpha < 0.01 || count === capacity) continue;
    // core keeps each record in a Float32Array, so the reference reads those rounded numbers too.
    const x = Math.fround(sprite.x);
    const y = Math.fround(sprite.y);
    const z = Math.fround(sprite.z);
    const width = Math.fround(sprite.width);
    const height = Math.fround(sprite.height);
    const frame = Math.fround(sprite.frame);
    const shade = Math.fround(sprite.shade);
    const alpha = Math.fround(sprite.alpha);
    const rotation = Math.fround(sprite.rotation);
    const i = count * 16;
    const at = count * 4;
    count += 1;
    const cell = Math.floor(frame);
    const c = Math.cos(rotation);
    const s = Math.sin(rotation);
    for (let k = 0; k < 3; k += 1)
      matrices[i + k] = ((view[k] as number) * c + (view[4 + k] as number) * s) * width;
    for (let k = 0; k < 3; k += 1)
      matrices[i + 4 + k] = ((view[4 + k] as number) * c - (view[k] as number) * s) * height;
    for (let k = 0; k < 3; k += 1) matrices[i + 8 + k] = view[8 + k] as number;
    matrices[i + 12] = x;
    matrices[i + 13] = y;
    matrices[i + 14] = z;
    matrices[i + 15] = 1;
    const k = (count - 1) * 3;
    lights[k] = (way[0] as number) * c + (way[1] as number) * s;
    lights[k + 1] = (way[1] as number) * c - (way[0] as number) * s;
    lights[k + 2] = Math.min(width, height);
    const deep =
      (lens.x - x) * (view[8] as number) +
      (lens.y - y) * (view[9] as number) +
      (lens.z - z) * (view[10] as number);
    shelf[count - 1] = 127 - Math.min(127, 8 * Math.sqrt(Math.max(0, deep)));
    cells[at] = cell % columns;
    cells[at + 1] = rows - 1 - Math.floor(cell / columns);
    cells[at + 2] = shade;
    cells[at + 3] = alpha;
  }
  if (!sorted || count === 0)
    return {
      matrices: matrices.slice(0, count * 16),
      cells: cells.slice(0, count * 4),
      lights: lights.slice(0, count * 3),
      count,
    };
  const outMatrices = new Float32Array(capacity * 16);
  const outCells = new Float32Array(capacity * 4);
  const outLights = new Float32Array(capacity * 3);
  room.fill(0);
  for (let i = 0; i < count; i += 1) {
    const slot = (shelf[i] as number) + 1;
    room[slot] = (room[slot] as number) + 1;
  }
  for (let i = 1; i < 129; i += 1) room[i] = (room[i] as number) + (room[i - 1] as number);
  for (let i = 0; i < count; i += 1) {
    const bin = shelf[i] as number;
    const to = room[bin] as number;
    room[bin] = to + 1;
    for (let k = 0; k < 16; k += 1) outMatrices[to * 16 + k] = matrices[i * 16 + k] as number;
    for (let k = 0; k < 4; k += 1) outCells[to * 4 + k] = cells[i * 4 + k] as number;
    for (let k = 0; k < 3; k += 1) outLights[to * 3 + k] = lights[i * 3 + k] as number;
  }
  return {
    matrices: outMatrices.slice(0, count * 16),
    cells: outCells.slice(0, count * 4),
    lights: outLights.slice(0, count * 3),
    count,
  };
}

function maxDifference(actual: ArrayLike<number>, expected: ArrayLike<number>): number {
  if (actual.length !== expected.length) return Number.POSITIVE_INFINITY;
  let worst = 0;
  for (let i = 0; i < actual.length; i += 1)
    worst = Math.max(worst, Math.abs((actual[i] as number) - (expected[i] as number)));
  return worst;
}

describe("SpriteBatch3D", () => {
  it("matches the reference far-to-near fill for 200 seeded sprites", () => {
    const random = seeded(1048);
    const sprites: ISprite[] = Array.from({ length: 200 }, () => ({
      x: (random() - 0.5) * 120,
      y: (random() - 0.5) * 80,
      z: (random() - 0.5) * 120,
      width: 0.2 + random() * 4,
      height: 0.2 + random() * 4,
      frame: random() * 31.9,
      shade: random() * 6,
      alpha: 0.02 + random() * 0.98,
      rotation: (random() - 0.5) * Math.PI * 2,
    }));
    const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
    camera.position.set(7.5, -3.25, 18);
    camera.quaternion.setFromEuler(new Euler(0.35, -0.8, 0.25, "YXZ"));
    const light = new Vector3(0.4, 0.8, -0.3);
    const batch = new SpriteBatch3D({
      geometry: new PlaneGeometry(),
      material: new MeshBasicMaterial(),
      capacity: 200,
      columns: 8,
      rows: 4,
      sorted: true,
      light,
    });
    batch.begin(camera);
    for (const sprite of sprites)
      batch.put(
        sprite.x,
        sprite.y,
        sprite.z,
        sprite.width,
        sprite.height,
        sprite.frame,
        sprite.shade,
        sprite.alpha,
        sprite.rotation,
      );
    batch.flush();
    const expected = reference(sprites, camera, 8, 4, true, light);
    expect(batch.count).toBe(200);
    expect(batch.visible).toBe(true);
    expect(batch.frustumCulled).toBe(false);
    const matrices = batch.instanceMatrix.array as Float32Array;
    const cells = batch.geometry.getAttribute("spriteCell").array as Float32Array;
    const lights = batch.geometry.getAttribute("spriteLight").array as Float32Array;
    expect(
      maxDifference(matrices.subarray(0, expected.count * 16), expected.matrices),
    ).toBeLessThan(1e-5);
    expect(maxDifference(cells.subarray(0, expected.count * 4), expected.cells)).toBeLessThan(1e-5);
    expect(maxDifference(lights.subarray(0, expected.count * 3), expected.lights)).toBeLessThan(
      1e-5,
    );
  });

  it("faces a camera that moved after its last matrix update, also below a parent", () => {
    const rig = new Object3D();
    const camera = new PerspectiveCamera();
    rig.add(camera);
    rig.updateMatrixWorld(true);
    rig.rotation.y = Math.PI / 2;
    const batch = new SpriteBatch3D({
      geometry: new PlaneGeometry(),
      material: new MeshBasicMaterial(),
      capacity: 1,
    });
    batch.begin(camera);
    batch.put(0, 0, 0, 1, 1, 0, 1, 1);
    batch.flush();
    const matrix = batch.instanceMatrix.array as Float32Array;
    expect(maxDifference(matrix.subarray(8, 11), [1, 0, 0])).toBeLessThan(1e-6);
  });

  it("ignores alpha below 0.01 and sprites past capacity", () => {
    const camera = new PerspectiveCamera();
    const batch = new SpriteBatch3D({
      geometry: new PlaneGeometry(),
      material: new MeshBasicMaterial(),
      capacity: 3,
    });
    batch.begin(camera);
    batch.put(99, 99, 0, 1, 1, 0, 1, 0.009, 0);
    batch.put(1, 10, 0, 1, 1, 0, 1, 1, 0);
    batch.put(2, 20, 0, 1, 1, 1, 1, 0.5, 0);
    batch.put(3, 30, 0, 1, 1, 2, 1, 0.25, 0);
    batch.put(4, 40, 0, 1, 1, 3, 1, 1, 0);
    batch.flush();
    expect(batch.count).toBe(3);
    const matrices = batch.instanceMatrix.array as Float32Array;
    const cells = batch.geometry.getAttribute("spriteCell").array as Float32Array;
    expect([
      matrices[12],
      matrices[13],
      matrices[28],
      matrices[29],
      matrices[44],
      matrices[45],
    ]).toEqual([1, 10, 2, 20, 3, 30]);
    expect([cells[3], cells[7], cells[11]]).toEqual([1, 0.5, 0.25]);
  });

  it("takes the owned engine hook once in flush and writes no matrices in JavaScript", () => {
    const camera = new PerspectiveCamera();
    const light = new Vector3(0.4, 0.8, -0.3);
    const batch = new SpriteBatch3D({
      geometry: new PlaneGeometry(),
      material: new MeshBasicMaterial(),
      capacity: 4,
      columns: 2,
      rows: 2,
      sorted: true,
      light,
    });
    const seen: unknown[][] = [];
    Object.assign(batch, {
      [FILL_SPRITES_HOOK](this: unknown, ...args: unknown[]) {
        seen.push(args);
      },
    });
    batch.begin(camera);
    batch.put(1, 2, 3, 4, 5, 1, 2, 0.75, 0.5);
    expect(seen.length).toBe(0);
    batch.flush();
    expect(seen.length).toBe(1);
    const args = seen[0] as unknown[];
    expect(args.length).toBe(9);
    expect(args[1]).toBe(1);
    expect(args[2]).toBe(2);
    expect(args[3]).toBe(2);
    expect(args[4]).toBe(true);
    expect(args[5]).toBeInstanceOf(Float64Array);
    expect(args[6]).toBeInstanceOf(Float64Array);
    expect((args[7] as { array: Float32Array }).array.length).toBe(16);
    expect((args[8] as { array: Float32Array }).array.length).toBe(12);
  });

  it("keeps the order of more than 65,535 sorted sprites in one depth step", () => {
    const capacity = 70_000;
    const batch = new SpriteBatch3D({
      geometry: new PlaneGeometry(),
      material: new MeshBasicMaterial(),
      capacity,
      sorted: true,
    });
    batch.begin(new PerspectiveCamera());
    for (let index = 0; index < capacity; index += 1) batch.put(index, 0, 0, 1, 1, 0, 1, 1);
    batch.flush();
    const matrices = batch.instanceMatrix.array as Float32Array;
    expect([matrices[12], matrices[(capacity - 1) * 16 + 12]]).toEqual([0, capacity - 1]);
  });
});
