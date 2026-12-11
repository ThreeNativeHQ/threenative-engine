// Linked only by the opt-in scriptw player. Web and V8 use the normal package entry.
declare function physicsCreate(x: number, y: number, z: number): bigint;
declare function physicsDestroy(world: bigint): void;
declare function physicsBody(
  world: bigint,
  id: number,
  type: number,
  shape: number,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  mass: number,
): boolean;
declare function physicsCharacter(
  world: bigint,
  id: number,
  offset: number,
  slope: number,
): boolean;
declare function physicsStep(world: bigint, dt: number, input: Uint8Array): boolean;
declare function physicsTransforms(world: bigint, out: Uint8Array): number;
declare function physicsCharacters(world: bigint, out: Uint8Array): number;
declare function physicsContacts(
  world: bigint,
  target: number,
  ids: Uint8Array,
  out: Uint8Array,
): number;

function count(n: number): number {
  if (n < 0) throw new Error("TN_NATIVE_PHYSICS_INVALID: invalid target or short output buffer");
  return n;
}

export class ScriptwSimulation {
  private world: bigint;
  private nextId = 0;
  constructor(x: number, y: number, z: number) {
    this.world = physicsCreate(x, y, z);
    if (this.world === 0n) throw new Error("TN_NATIVE_PHYSICS_INVALID: gravity or Rapier version");
  }

  // Types 0…3 are dynamic, fixed, kinematic and character. Shapes 0…2 are box (half extents), sphere (radius) and capsule (half-height, radius).
  createBody(
    type: number,
    shape: number,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    mass: number,
  ): number {
    const id = this.nextId;
    if (
      id > 16777215 ||
      !Number.isInteger(type) ||
      !Number.isInteger(shape) ||
      type < 0 ||
      type > 3 ||
      shape < 0 ||
      shape > 2 ||
      !physicsBody(this.world, id, type, shape, x, y, z, sx, sy, sz, mass)
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: body");
    this.nextId++;
    return id;
  }
  configureCharacter(id: number, offset: number, slope: number): void {
    if (
      !Number.isInteger(id) ||
      id < 0 ||
      id >= this.nextId ||
      !physicsCharacter(this.world, id, offset, slope)
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: character");
  }
  step(dt: number, input: Float32Array): void {
    if (
      !physicsStep(this.world, dt, new Uint8Array(input.buffer, input.byteOffset, input.byteLength))
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: step");
  }
  readVisibleTransforms(out: Float32Array): number {
    return count(
      physicsTransforms(this.world, new Uint8Array(out.buffer, out.byteOffset, out.byteLength)),
    );
  }
  readCharacterStates(out: Float32Array): number {
    return count(
      physicsCharacters(this.world, new Uint8Array(out.buffer, out.byteOffset, out.byteLength)),
    );
  }
  readContacts(target: number, ids: Uint32Array, out: Float32Array): number {
    if (!Number.isInteger(target) || target < 0 || target >= this.nextId)
      throw new Error("TN_NATIVE_PHYSICS_INVALID: contact target");
    return count(
      physicsContacts(
        this.world,
        target,
        new Uint8Array(ids.buffer, ids.byteOffset, ids.byteLength),
        new Uint8Array(out.buffer, out.byteOffset, out.byteLength),
      ),
    );
  }
  dispose(): void {
    if (this.world !== 0n) physicsDestroy(this.world);
    this.world = 0n;
  }
}

export function rapier(x: number, y: number, z: number): ScriptwSimulation {
  return new ScriptwSimulation(x, y, z);
}
