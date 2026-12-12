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
export class IPhysicsContext {
  readonly directSpaceState: ScriptwSimulation;
  private areas: Area3D[] = [];
  private nodes: PhysicsNode[] = [];
  private states = new Float32Array(0);
  private transforms = new Float32Array(0);
  private motion = new Float32Array(0);
  private characters = 0;
  constructor(world: ScriptwSimulation) {
    this.directSpaceState = world;
  }
  createBody(o: IPhysicsBodyCreateOptions): IRegistration {
    const s = o.shape;
    let kind = -1;
    if (s.kind === "box") kind = 0;
    else if (s.kind === "sphere") kind = 1;
    else if (s.kind === "capsule") kind = 2;
    else if (s.kind === "trimesh") kind = 3;
    const type = o.type === "dynamic" ? 0 : o.type === "fixed" ? 1 : o.type === "kinematic" ? 2 : 3;
    const id = this.directSpaceState.createBody(
      type,
      kind,
      o.position.x,
      o.position.y,
      o.position.z,
      s.x,
      s.y,
      s.z,
      o.mass,
      o.rotation,
      s.collisionLayer,
      s.collisionMask,
      o.continuousCollision ?? false,
      o.sensor,
      s.vertices,
      s.indices,
    );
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
  numBodies(): number {
    return this.nodes.length;
  }
  removeBody(id: number): void {
    this.directSpaceState.removeBody(id);
  }
  setBodyTransform(id: number, p: IVector): void {
    this.directSpaceState.setBodyTransform(id, p);
  }
  setBodyLinearVelocity(id: number, v: IVector): void {
    this.directSpaceState.setBodyLinearVelocity(id, v);
  }
  kinematicMotion(id: number): IVector | undefined {
    for (const node of this.nodes)
      if (node instanceof RigidBody3D && node.body.id === id && node.type === "kinematic")
        return node.kinematicMotion();
    return undefined;
  }
  groundHolds(id: number): boolean {
    for (const node of this.nodes)
      if (node.body.id === id) return node instanceof RigidBody3D && node.type !== "dynamic";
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
    if (this.transforms.length < n * 8) {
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
    this.directSpaceState.step(dt, this.motion.subarray(0, k));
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
    this.physics = new IPhysicsContext(new ScriptwSimulation(gravity.x, gravity.y, gravity.z));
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
