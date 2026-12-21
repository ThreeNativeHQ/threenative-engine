// Linked only by the opt-in scriptw player. Web and V8 use the normal package entry.
declare function physicsCreate(x: number, y: number, z: number): bigint;
declare function physicsDestroy(world: bigint): void;
declare function physicsBody(
  world: bigint,
  id: number,
  type: number,
  shape: number,
  data: Uint8Array,
  vertices: Uint8Array,
  indices: Uint8Array,
): boolean;
declare function physicsTeleport(
  world: bigint,
  id: number,
  x: number,
  y: number,
  z: number,
): boolean;
declare function physicsPointForce(
  world: bigint,
  id: number,
  x: number,
  y: number,
  z: number,
  px: number,
  py: number,
  pz: number,
): number;
declare function physicsForce(world: bigint, id: number, x: number, y: number, z: number): number;
declare function physicsVelocity(
  world: bigint,
  id: number,
  x: number,
  y: number,
  z: number,
): number;
declare function physicsRemove(world: bigint, id: number): boolean;
declare function physicsRay(
  world: bigint,
  x: number,
  y: number,
  z: number,
  tx: number,
  ty: number,
  tz: number,
  mask: number,
  inside: boolean,
  out: Uint8Array,
): number;
declare function physicsCharacter(
  world: bigint,
  id: number,
  offset: number,
  slope: number,
  autostep: boolean,
  height: number,
  width: number,
  dynamic: boolean,
  snap: boolean,
  distance: number,
  layers: number,
  pushes: boolean,
): boolean;
declare function physicsAreas(world: bigint, out: Uint8Array): number;
declare function physicsDrain(world: bigint, events: Uint8Array): number;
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

interface IVector {
  x: number;
  y: number;
  z: number;
}
interface IRotation extends IVector {
  w: number;
}
interface IAutoStep {
  maxHeight: number;
  minWidth: number;
  includeDynamicBodies: boolean;
}
interface IRay {
  from: IVector;
  to: IVector;
  collisionMask?: number;
  hitFromInside?: boolean;
}
interface IRayHit {
  body: { id: number };
  position: IVector;
  normal: IVector;
  distance: number;
}
const empty = new Uint8Array(0);
const rayOutput = new Float32Array(8);
const rayBytes = new Uint8Array(rayOutput.buffer);
export class ScriptwSimulation {
  private world: bigint;
  private nextId = 0;
  private areaPairs = new Uint32Array(32);
  private eventBytes = new Uint8Array(64 * 4 * 4);
  private validId(id: number): boolean {
    return Number.isInteger(id) && id >= 0 && id < this.nextId;
  }
  constructor(x: number, y: number, z: number) {
    this.world = physicsCreate(x, y, z);
    if (this.world === 0n) throw new Error("TN_NATIVE_PHYSICS_INVALID: gravity or Rapier version");
  }

  // Types 0…3 are dynamic, fixed, kinematic and character. Shapes 0…4 are box (half extents), sphere (radius), capsule (half-height, radius) trimesh and heightfield (heights, [rows, columns], scale).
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
    rotation: IRotation = { x: 0, y: 0, z: 0, w: 1 },
    layer = 1,
    mask = 65535,
    ccd = false,
    sensor = false,
    vertices?: Float32Array,
    indices?: Uint32Array,
  ): number {
    const id = this.nextId;
    if (
      id > 16777215 ||
      !Number.isInteger(type) ||
      !Number.isInteger(shape) ||
      type < 0 ||
      type > 3 ||
      shape < 0 ||
      shape > 4 ||
      !Number.isInteger(layer) ||
      layer < 0 ||
      layer > 65535 ||
      !Number.isInteger(mask) ||
      mask < 0 ||
      mask > 65535 ||
      (shape === 3 && (vertices === undefined || indices === undefined)) ||
      (shape === 4 && (type !== 1 || vertices === undefined || indices?.length !== 2)) ||
      !physicsBody(
        this.world,
        id,
        type,
        shape,
        new Uint8Array(
          new Float32Array([
            x,
            y,
            z,
            sx,
            sy,
            sz,
            mass,
            rotation.x,
            rotation.y,
            rotation.z,
            rotation.w,
            layer,
            mask,
            ccd ? 1 : 0,
            sensor ? 1 : 0,
          ]).buffer,
        ),
        vertices === undefined
          ? empty
          : new Uint8Array(vertices.buffer, vertices.byteOffset, vertices.byteLength),
        indices === undefined
          ? empty
          : new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength),
      )
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: body");
    this.nextId++;
    return id;
  }
  configureCharacter(
    id: number,
    offset: number,
    slope: number,
    autostep?: IAutoStep,
    snap?: number,
    layers = 0,
    pushes = false,
  ): void {
    if (
      !this.validId(id) ||
      !Number.isInteger(layers) ||
      layers < 0 ||
      layers > 65535 ||
      !physicsCharacter(
        this.world,
        id,
        offset,
        slope,
        autostep !== undefined,
        autostep?.maxHeight ?? 0,
        autostep?.minWidth ?? 0,
        autostep?.includeDynamicBodies ?? false,
        snap !== undefined,
        snap ?? 0,
        layers,
        pushes,
      )
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: character");
  }
  setBodyTransform(id: number, p: IVector): void {
    if (!this.validId(id) || !physicsTeleport(this.world, id, p.x, p.y, p.z))
      throw new Error("TN_NATIVE_PHYSICS_INVALID: teleport");
  }
  applyBodyForceAtPoint(id: number, v: IVector, p: IVector): void {
    if (!this.validId(id) || physicsPointForce(this.world, id, v.x, v.y, v.z, p.x, p.y, p.z) !== 1)
      throw new Error("TN_NATIVE_PHYSICS_INVALID: force at point");
  }
  applyBodyForce(id: number, v: IVector): void {
    if (!this.validId(id) || physicsForce(this.world, id, v.x, v.y, v.z) !== 1)
      throw new Error("TN_NATIVE_PHYSICS_INVALID: force");
  }
  setBodyLinearVelocity(id: number, v: IVector): void {
    if (!this.validId(id) || physicsVelocity(this.world, id, v.x, v.y, v.z) !== 1)
      throw new Error("TN_NATIVE_PHYSICS_INVALID: velocity");
  }
  removeBody(id: number): void {
    if (!this.validId(id) || !physicsRemove(this.world, id))
      throw new Error("TN_NATIVE_PHYSICS_INVALID: remove");
  }
  intersectRay(query: IRay): IRayHit | undefined {
    const a = query.from;
    const b = query.to;
    const mask = query.collisionMask ?? 65535;
    if (!Number.isInteger(mask) || mask < 0 || mask > 65535)
      throw new Error("TN_NATIVE_PHYSICS_INVALID: ray mask");
    const hit = physicsRay(
      this.world,
      a.x,
      a.y,
      a.z,
      b.x,
      b.y,
      b.z,
      mask,
      query.hitFromInside ?? false,
      rayBytes,
    );
    if (hit < 0) throw new Error("TN_NATIVE_PHYSICS_INVALID: ray");
    if (!hit) return undefined;
    return {
      body: { id: rayOutput[0] as number },
      position: { x: rayOutput[1] as number, y: rayOutput[2] as number, z: rayOutput[3] as number },
      normal: { x: rayOutput[4] as number, y: rayOutput[5] as number, z: rayOutput[6] as number },
      distance: rayOutput[7] as number,
    };
  }
  step(dt: number, input: Float32Array): void {
    if (
      !physicsStep(this.world, dt, new Uint8Array(input.buffer, input.byteOffset, input.byteLength))
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: step");
  }
  // This player exposes contact queries. Drain unused transition notifications each step.
  drainEvents(): void {
    for (let attempt = 0; attempt < 12; attempt++) {
      if (physicsDrain(this.world, this.eventBytes) >= 0) return;
      this.eventBytes = new Uint8Array(this.eventBytes.length * 2);
    }
    throw new Error("TN_NATIVE_PHYSICS_INVALID: collision event capacity");
  }
  readAreaIntersections(): Uint32Array {
    for (let attempt = 0; attempt < 16; attempt++) {
      const pairs = physicsAreas(this.world, new Uint8Array(this.areaPairs.buffer));
      if (pairs >= 0) return this.areaPairs.subarray(0, pairs * 2);
      this.areaPairs = new Uint32Array(this.areaPairs.length * 2);
    }
    throw new Error("TN_NATIVE_PHYSICS_INVALID: area intersection capacity");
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
    if (!this.validId(target)) throw new Error("TN_NATIVE_PHYSICS_INVALID: contact target");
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
