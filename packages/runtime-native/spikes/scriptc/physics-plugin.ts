// Appended to the linked physics module by physicsEntry.
interface IBody {
  id: number;
}
interface IRegistration {
  body: IBody;
  collider: IBody;
  controller: IBody;
}
interface IState {
  grounded: boolean;
  groundBody?: IBody;
  groundCollider?: number;
  groundNormal: IVector;
}
export type IPhysicsBodyHandle = IBody;
export type PhysicsBody3D = CharacterBody3D | RigidBody3D;
type PhysicsNode = PhysicsBody3D | Area3D;
declare function physicsReadVelocity(world: bigint, id: number, out: Uint8Array): number;
declare function physicsVehicle(
  world: bigint,
  id: number,
  axis: number,
  x: number,
  y: number,
  z: number,
  wheels: Uint8Array,
): number;
declare function physicsVehicleState(world: bigint, id: number, out: Uint8Array): number;
declare function physicsVehicleInput(
  world: bigint,
  id: number,
  engine: number,
  brake: number,
  steering: number,
): boolean;
declare function physicsVehicleFriction(
  world: bigint,
  id: number,
  wheel: number,
  slip: number,
): boolean;
declare function physicsVehicleReset(
  world: bigint,
  id: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
): boolean;
declare function physicsShape(
  world: bigint,
  kind: number,
  mask: number,
  data: Uint8Array,
  hits: Uint8Array,
): number;
interface IShapeHit {
  entity?: string;
  body: IBody;
  position: IVector;
}
export type PhysicsDirectSpaceState3D = PlayerSimulation;
declare function physicsImpulse(world: bigint, id: number, x: number, y: number, z: number): number;
declare function physicsHeightfield(
  world: bigint,
  id: number,
  data: Uint8Array,
  rows: number,
  columns: number,
  x: number,
  y: number,
  z: number,
): boolean;
class PlayerSimulation extends ScriptwSimulation {
  applyBodyImpulse(id: number, value: IVector): void {
    if (physicsImpulse(this.world, id, value.x, value.y, value.z) !== 1)
      throw new Error("TN_SCRIPTW_IMPULSE");
  }
  setColliderShape(body: IBody, shape: IPhysicsShapeDescriptor): void {
    const h = shape.heights;
    const scale = shape.scale;
    if (
      shape.kind !== "heightfield" ||
      !h ||
      !scale ||
      !shape.rows ||
      !shape.columns ||
      !physicsHeightfield(
        this.world,
        body.id,
        new Uint8Array(h.buffer, h.byteOffset, h.byteLength),
        shape.rows,
        shape.columns,
        scale.x,
        scale.y,
        scale.z,
      )
    )
      throw new Error("TN_SCRIPTW_SET_HEIGHTFIELD");
  }
  readonly entities = new Map<number, string>();
  constructor(x: number, y: number, z: number) {
    super(x, y, z);
    this.vehicles = new Map<number, Float32Array>();
  }
  private vehicles: Map<number, Float32Array>;
  readBodyLinearVelocity(id: number): IVector {
    const out = new Float32Array(3);
    if (physicsReadVelocity(this.world, id, new Uint8Array(out.buffer)) !== 1)
      throw new Error("TN_NATIVE_PHYSICS_INVALID: read velocity");
    return { x: out[0] as number, y: out[1] as number, z: out[2] as number };
  }
  createVehicle(o: IPhysicsVehicleCreateOptions): number {
    const wheels = flattenVehicleWheels(o);
    const a = o.axle;
    const id = physicsVehicle(
      this.world,
      o.bodyId,
      o.forwardAxis,
      a.x,
      a.y,
      a.z,
      new Uint8Array(wheels.buffer),
    );
    if (id < 0) throw new Error("TN_NATIVE_PHYSICS_INVALID: vehicle");
    this.vehicles.set(id, new Float32Array(1 + o.wheels.length * PHYSICS_VEHICLE_WHEEL_STRIDE));
    return id;
  }
  override removeBody(id: number): void {
    super.removeBody(id);
    this.vehicles.delete(id);
    this.entities.delete(id);
  }
  setVehicleInput(id: number, o: IPhysicsVehicleInput): void {
    if (!physicsVehicleInput(this.world, id, o.engineForce, o.brake, o.steering))
      throw new Error("TN_NATIVE_PHYSICS_INVALID: vehicle input");
  }
  setVehicleWheelFriction(id: number, index: number, slip: number): void {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index > 4294967295 ||
      !physicsVehicleFriction(this.world, id, index, slip)
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: wheel friction");
  }
  resetVehicle(id: number, p: IVector, yaw: number): void {
    if (!physicsVehicleReset(this.world, id, p.x, p.y, p.z, yaw))
      throw new Error("TN_NATIVE_PHYSICS_INVALID: vehicle reset");
  }
  readVehicleState(id: number): IPhysicsVehicleState {
    const buffer = this.vehicles.get(id);
    if (
      !buffer ||
      physicsVehicleState(this.world, id, new Uint8Array(buffer.buffer)) !== buffer.length
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: vehicle state");
    return { speed: buffer[0] as number, wheels: buffer.subarray(1) };
  }
  intersectShape(query: IIntersectShapeOptions): IShapeHit[] {
    const shape = query.shape.descriptor;
    const kind =
      shape.kind === "box" ? 0 : shape.kind === "sphere" ? 1 : shape.kind === "capsule" ? 2 : -1;
    const mask = query.collisionMask ?? 65535;
    const limit = query.maxResults ?? 16;
    if (
      kind < 0 ||
      !Number.isInteger(mask) ||
      mask < 0 ||
      mask > 65535 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_PHYSICS_QUERY_RESULTS
    )
      throw new Error("TN_NATIVE_PHYSICS_INVALID: shape query");
    const p = query.position;
    const q = query.rotation ?? { x: 0, y: 0, z: 0, w: 1 };
    const data = new Float32Array([shape.x, shape.y, shape.z, p.x, p.y, p.z, q.x, q.y, q.z, q.w]);
    const out = new Float32Array(limit * 4);
    const ids = new Uint32Array(out.buffer);
    const n = physicsShape(
      this.world,
      kind,
      mask,
      new Uint8Array(data.buffer),
      new Uint8Array(out.buffer),
    );
    if (n < 0 || n > limit) throw new Error("TN_NATIVE_PHYSICS_INVALID: shape");
    const hits: IShapeHit[] = [];
    for (let i = 0; i < n * 4; i += 4)
      hits.push({
        body: { id: ids[i] as number },
        entity: this.entities.get(ids[i] as number),
        position: { x: out[i + 1] as number, y: out[i + 2] as number, z: out[i + 3] as number },
      });
    return hits;
  }
}
export class IPhysicsContext {
  completedSteps = 0;
  readonly directSpaceState: PlayerSimulation;
  private areas: Area3D[] = [];
  private readonly buoyancy = new Set<Buoyancy3D>();
  addBuoyancy(node: Buoyancy3D): void {
    this.buoyancy.add(node);
  }
  removeBuoyancy(node: Buoyancy3D): void {
    this.buoyancy.delete(node);
  }
  applyBodyForceAtPoint(id: number, v: IVector, p: IVector): void {
    this.directSpaceState.applyBodyForceAtPoint(id, v, p);
  }
  private nodes: PhysicsNode[] = [];
  private states = new Float32Array(0);
  private transforms = new Float32Array(0);
  private motion = new Float32Array(0);
  private characters = 0;
  constructor(world: PlayerSimulation) {
    this.directSpaceState = world;
  }
  createBody(o: IPhysicsBodyCreateOptions): IRegistration {
    const s = o.shape;
    let kind = -1;
    if (s.kind === "box") kind = 0;
    else if (s.kind === "sphere") kind = 1;
    else if (s.kind === "capsule") kind = 2;
    else if (s.kind === "trimesh") kind = 3;
    else if (s.kind === "heightfield") kind = 4;
    const type = o.type === "dynamic" ? 0 : o.type === "fixed" ? 1 : o.type === "kinematic" ? 2 : 3;
    const id = this.directSpaceState.createBody(
      type,
      kind,
      o.position.x,
      o.position.y,
      o.position.z,
      s.scale?.x ?? s.x,
      s.scale?.y ?? s.y,
      s.scale?.z ?? s.z,
      o.mass,
      o.rotation,
      s.collisionLayer,
      s.collisionMask,
      o.continuousCollision ?? false,
      o.sensor,
      kind === 4 ? s.heights : s.vertices,
      kind === 4 ? new Uint32Array([s.rows ?? 0, s.columns ?? 0]) : s.indices,
    );
    if (o.entity !== undefined) this.directSpaceState.entities.set(id, o.entity);
    const body: IBody = { id };
    return { body, collider: body, controller: body };
  }
  configureCharacter(id: number, o: IPhysicsCharacterOptions): void {
    this.directSpaceState.configureCharacter(
      id,
      o.offset,
      o.maxSlopeClimbAngle,
      o.autostep,
      o.snapToGround,
      o.oneWayLayers,
      o.pushesDynamicBodies ?? false,
    );
  }
  addArea(area: Area3D): void {
    this.areas.push(area);
    this.add(area);
  }
  removeArea(area: Area3D): void {
    this.remove(area);
    this.areas.splice(this.areas.indexOf(area), 1);
  }
  add(node: PhysicsNode): void {
    this.nodes.push(node);
  }
  remove(node: PhysicsNode): void {
    const i = this.nodes.indexOf(node);
    if (i < 0) throw new Error("TN_SCRIPTW_BODY");
    this.nodes.splice(i, 1);
  }
  get simulation(): IPhysicsContext {
    return this;
  }
  applyBodyImpulse(id: number, value: IVector): void {
    this.directSpaceState.applyBodyImpulse(id, value);
  }
  readBodyTransform(id: number) {
    const n = this.nodes.length;
    if (this.transforms.length < n * 8) this.transforms = new Float32Array(n * 8);
    const t = this.transforms;
    if (this.directSpaceState.readVisibleTransforms(t) !== n)
      throw new Error("TN_SCRIPTW_BODY_COUNT");
    for (let i = 0; i < n * 8; i += 8)
      if (t[i] === id)
        return {
          position: { x: t[i + 1], y: t[i + 2], z: t[i + 3] },
          rotation: { x: t[i + 4], y: t[i + 5], z: t[i + 6], w: t[i + 7] },
        };
    return undefined;
  }
  numBodies(): number {
    return this.nodes.length;
  }
  removeBody(id: number): void {
    this.directSpaceState.removeBody(id);
  }
  setBodyTransform(id: number, p: IVector): void {
    this.directSpaceState.setBodyTransform(id, p);
  }
  readBodyLinearVelocity(id: number): IVector {
    return this.directSpaceState.readBodyLinearVelocity(id);
  }
  applyBodyForce(id: number, v: IVector): void {
    this.directSpaceState.applyBodyForce(id, v);
  }
  setBodyLinearVelocity(id: number, v: IVector): void {
    this.directSpaceState.setBodyLinearVelocity(id, v);
  }
  // Scriptw drops the subclass hierarchy when a game does not construct vehicles.
  // Exclude the two other node types to narrow to a rigid body in either build.
  kinematicMotion(id: number): IVector | undefined {
    for (const node of this.nodes)
      if (
        !(node instanceof CharacterBody3D) &&
        !(node instanceof Area3D) &&
        node.body.id === id &&
        node.type === "kinematic"
      )
        return node.kinematicMotion();
    return undefined;
  }
  groundHolds(id: number): boolean {
    for (const node of this.nodes)
      if (node.body.id === id)
        return (
          !(node instanceof CharacterBody3D) && !(node instanceof Area3D) && node.type !== "dynamic"
        );
    return false;
  }
  readCharacterState(id: number): IState {
    const s = this.states;
    for (let i = 0; i < this.characters * 6; i += 6)
      if (s[i] === id) {
        const ground = s[i + 2] as number;
        return {
          grounded: s[i + 1] === 1,
          groundCollider: ground < 0 ? undefined : ground,
          groundBody: ground < 0 ? undefined : { id: ground },
          groundNormal: { x: s[i + 3] as number, y: s[i + 4] as number, z: s[i + 5] as number },
        };
      }
    throw new Error("TN_SCRIPTW_CHARACTER_STATE");
  }
  update(dt: number): void {
    const n = this.nodes.length;
    if (this.motion.length < n * 8) {
      this.transforms = new Float32Array(n * 8);
      this.motion = new Float32Array(n * 8);
      this.states = new Float32Array(n * 6);
    }
    let k = 0;
    for (const node of this.nodes)
      if (node instanceof Area3D || node instanceof CharacterBody3D || node.type === "kinematic") {
        node.writeKinematic(this.motion, k);
        k += 8;
      }
    for (const lift of this.buoyancy) lift.apply(dt);
    this.directSpaceState.step(dt, this.motion.subarray(0, k));
    this.completedSteps++;
    this.directSpaceState.drainEvents();
    this.characters = this.directSpaceState.readCharacterStates(this.states);
    if (this.directSpaceState.readVisibleTransforms(this.transforms) !== n)
      throw new Error("TN_SCRIPTW_BODY_COUNT");
    for (let i = 0; i < n; i++) {
      const node = this.nodes[i] as PhysicsNode;
      if (node.body.id !== this.transforms[i * 8]) throw new Error("TN_SCRIPTW_BODY_ORDER");
      if (node instanceof Area3D || node instanceof CharacterBody3D || node.type !== "fixed")
        node.applyTransform(this.transforms, i * 8);
    }
    if (this.areas.length) this.reconcileAreas();
  }
  private reconcileAreas(): void {
    const pairs = this.directSpaceState.readAreaIntersections();
    const bodies = new Map<number, PhysicsBody3D>();
    const inside = new Map<number, Map<number, PhysicsBody3D>>();
    for (const node of this.nodes) {
      if (node instanceof Area3D) inside.set(node.body.id, new Map<number, PhysicsBody3D>());
      else bodies.set(node.body.id, node);
    }
    for (let i = 0; i < pairs.length; i += 2) {
      const area = inside.get(pairs[i] as number);
      const id = pairs[i + 1] as number;
      const body = bodies.get(id);
      if (!area || !body) throw new Error("TN_SCRIPTW_AREA_BODY");
      area.set(id, body);
    }
    // Handlers may dispose or register an area during notification.
    for (const area of [...this.areas]) {
      const current = inside.get(area.body.id);
      if (!current) throw new Error("TN_SCRIPTW_AREA_MISSING");
      area.reconcileIntersections(current);
    }
  }
  exit(): void {
    while (this.nodes.length > 0) (this.nodes[this.nodes.length - 1] as PhysicsNode).dispose();
  }
}
export class PhysicsPlugin {
  readonly physics: IPhysicsContext;
  constructor(gravity: IVector) {
    this.physics = new IPhysicsContext(new PlayerSimulation(gravity.x, gravity.y, gravity.z));
  }
  update(dt: number): void {
    this.physics.update(dt);
  }
  exit(): void {
    this.physics.exit();
  }
  dispose(): void {
    this.exit();
    this.physics.directSpaceState.dispose();
  }
}
interface IOptions {
  gravity?: IVector;
}
export function rapier(options: IOptions = {}): PhysicsPlugin {
  return new PhysicsPlugin(options.gravity ?? { x: 0, y: -9.81, z: 0 });
}
function vectorRecord(v: Vector3): IVector {
  return { x: v.x, y: v.y, z: v.z };
}
function rotationRecord(q: Quaternion): IRotation {
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}
