import {
  CircleGeometry,
  type ColorRepresentation,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  RingGeometry,
  Vector2,
} from "three";
import { palette } from "./palette.js";

const MOVE_RADIUS = 72;
const KNOB_RADIUS = 28;
const BUTTON_RADIUS = 58;
const EDGE = 36;

type TouchRole = "ability" | "attack" | "move" | "use" | "look";

/** The knob's next point: `update` runs every frame, so it uses one instance. */
const knobPosition = new Vector2();

export interface ITouchPointer {
  readonly pointerType?: string;
  readonly position: Vector2;
}

interface ITouchPointerEdge {
  readonly pointerType?: string;
  readonly position: Vector2;
  readonly type: string;
}

export interface ITouchViewport {
  readonly height: number;
  readonly width: number;
}

export interface ITouchInput {
  readonly abilityPressed: boolean;
  readonly attackPressed: boolean;
  /** The use button went down this frame. */
  readonly usePressed: boolean;
  readonly move: Vector2;
  readonly look: Vector2;
}

function overlayMaterial(color: ColorRepresentation, opacity: number): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color,
    depthTest: false,
    depthWrite: false,
    opacity,
    transparent: true,
  });
}

function ringMesh(radius: number, material: MeshBasicMaterial): Mesh {
  return new Mesh(new RingGeometry(radius - 5, radius, 32), material);
}

function place(mesh: Mesh, point: Vector2): void {
  mesh.position.set(point.x, point.y, 0);
}

function controlPoint(size: ITouchViewport, name: "ability" | "attack" | "move" | "use"): Vector2 {
  const edge = MathUtils.clamp(size.width / 2 - MOVE_RADIUS - BUTTON_RADIUS, 0, EDGE);
  if (name === "move") return new Vector2(MOVE_RADIUS + edge, size.height - MOVE_RADIUS - edge);
  const compact = size.width < 484;
  const yOffset = name === "ability" || (compact && name === "use") ? BUTTON_RADIUS * 2 + EDGE : 0;
  // Put the third ring on the upper row when it would overlap the stick.
  const xOffset = name === "use" ? BUTTON_RADIUS * 2 + EDGE : 0;
  return new Vector2(
    size.width - BUTTON_RADIUS - edge - xOffset,
    size.height - BUTTON_RADIUS - edge - yOffset,
  );
}

export class TouchControls {
  readonly root = new Group();
  readonly object = this.root;
  #camera: PerspectiveCamera;
  #input: {
    abilityPressed: boolean;
    attackPressed: boolean;
    usePressed: boolean;
    move: Vector2;
    look: Vector2;
  } = {
    abilityPressed: false,
    attackPressed: false,
    usePressed: false,
    move: new Vector2(),
    look: new Vector2(),
  };
  #wasAbility = false;
  #wasAttack = false;
  #wasUse = false;
  #moveAnchor = new Vector2();
  #movePointer: number | undefined;
  #roles = new Map<number, TouchRole>();
  #lookPointer: number | undefined;
  #lookPosition = new Vector2();
  #resting = new Vector2();
  #abilityCenter = new Vector2();
  #attackCenter = new Vector2();
  #useCenter = new Vector2();
  #lastWidth = -1;
  #lastHeight = -1;
  #moveBase: Mesh;
  #moveKnob: Mesh;
  #ability: Mesh;
  #attack: Mesh;
  #use: Mesh;
  #idleMaterial: MeshBasicMaterial;
  #activeMaterial: MeshBasicMaterial;

  constructor(camera: PerspectiveCamera) {
    this.#camera = camera;
    this.#idleMaterial = overlayMaterial(palette.structure, 0.35);
    this.#activeMaterial = overlayMaterial(palette.accent, 0.6);
    this.#moveBase = ringMesh(MOVE_RADIUS, this.#idleMaterial);
    this.#moveKnob = new Mesh(new CircleGeometry(KNOB_RADIUS, 24), this.#activeMaterial);
    this.#ability = ringMesh(BUTTON_RADIUS, this.#idleMaterial);
    this.#attack = ringMesh(BUTTON_RADIUS, this.#idleMaterial);
    this.#use = ringMesh(BUTTON_RADIUS, this.#idleMaterial);
    this.root.add(this.#moveBase, this.#moveKnob, this.#ability, this.#attack, this.#use);
    this.root.renderOrder = 10_001;
    camera.add(this.root);
  }

  update(
    pointers: ReadonlyMap<number, ITouchPointer>,
    size: ITouchViewport,
    edges: ReadonlyMap<number, readonly ITouchPointerEdge[]>,
  ): ITouchInput {
    this.#ensureLayout(size);
    for (const id of this.#roles.keys()) {
      if (!pointers.has(id)) this.#roles.delete(id);
    }
    let attack = false;
    let ability = false;
    let use = false;
    let movement: ITouchPointer | undefined;
    let movePointer: number | undefined;
    this.#input.look.set(0, 0);
    if (this.#lookPointer !== undefined && !pointers.has(this.#lookPointer))
      this.#lookPointer = undefined;
    for (const [id, pointer] of pointers) {
      if (pointer.pointerType !== "touch") continue;
      const down = edges.get(id)?.find(({ type }) => type === "down");
      const origin = down?.position ?? pointer.position;
      const role =
        down === undefined
          ? (this.#roles.get(id) ?? this.#roleAt(origin, size))
          : this.#roleAt(origin, size);
      this.#roles.set(id, role);
      if (role === "attack") attack = true;
      if (role === "ability") ability = true;
      if (role === "use") use = true;
      if (role === "move" && movement === undefined) {
        movement = pointer;
        movePointer = id;
        if (down !== undefined || this.#movePointer !== id) this.#moveAnchor.copy(origin);
      }
      if (role === "look") {
        if (this.#lookPointer === undefined || (this.#lookPointer === id && down !== undefined)) {
          this.#lookPointer = id;
          this.#lookPosition.copy(origin);
        }
        if (this.#lookPointer === id) {
          this.#input.look.subVectors(pointer.position, this.#lookPosition);
          this.#lookPosition.copy(pointer.position);
        }
      }
    }

    if (movement === undefined) {
      this.#input.move.set(0, 0);
    } else {
      this.#input.move.set(
        MathUtils.clamp((movement.position.x - this.#moveAnchor.x) / MOVE_RADIUS, -1, 1),
        MathUtils.clamp((this.#moveAnchor.y - movement.position.y) / MOVE_RADIUS, -1, 1),
      );
    }

    this.#movePointer = movePointer;
    knobPosition
      .copy(this.#input.move)
      .clampLength(0, 1)
      .multiplyScalar(MOVE_RADIUS - KNOB_RADIUS);
    knobPosition.y *= -1;
    knobPosition.add(this.#resting);
    place(this.#moveKnob, knobPosition);
    this.#ability.material = ability ? this.#activeMaterial : this.#idleMaterial;
    this.#attack.material = attack ? this.#activeMaterial : this.#idleMaterial;
    this.#use.material = use ? this.#activeMaterial : this.#idleMaterial;
    this.#input.abilityPressed = ability && !this.#wasAbility;
    this.#input.attackPressed = attack && !this.#wasAttack;
    this.#wasAbility = ability;
    this.#wasAttack = attack;
    this.#input.usePressed = use && !this.#wasUse;
    this.#wasUse = use;
    // A contact can start and end between input ticks. The down edge still presses its ring.
    for (const batch of edges.values()) {
      for (const edge of batch) {
        if (edge.type !== "down" || edge.pointerType !== "touch") continue;
        const role = this.#roleAt(edge.position, size);
        if (role === "attack") this.#input.attackPressed = true;
        if (role === "ability") this.#input.abilityPressed = true;
        if (role === "use") this.#input.usePressed = true;
      }
    }
    this.#layout(size);
    return this.#input;
  }

  debug(): Record<string, unknown> {
    return {
      ability: this.#wasAbility,
      attack: this.#wasAttack,
      use: this.#wasUse,
      move: this.#input.move.toArray(),
    };
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const child of this.root.children) {
      if (child instanceof Mesh) child.geometry.dispose();
    }
    this.#idleMaterial.dispose();
    this.#activeMaterial.dispose();
  }

  #ensureLayout(size: ITouchViewport): void {
    if (size.width === this.#lastWidth && size.height === this.#lastHeight) return;
    this.#lastWidth = size.width;
    this.#lastHeight = size.height;
    this.#resting.copy(controlPoint(size, "move"));
    this.#abilityCenter.copy(controlPoint(size, "ability"));
    this.#attackCenter.copy(controlPoint(size, "attack"));
    this.#useCenter.copy(controlPoint(size, "use"));
  }

  #layout(size: ITouchViewport): void {
    const worldHeight = 2 * Math.tan(MathUtils.degToRad(this.#camera.fov / 2));
    const pixels = worldHeight / Math.max(1, size.height);
    this.root.position.set(-(size.width * pixels) / 2, worldHeight / 2, -1);
    this.root.scale.set(pixels, -pixels, 1);
    place(this.#moveBase, this.#resting);
    place(this.#ability, this.#abilityCenter);
    place(this.#attack, this.#attackCenter);
    place(this.#use, this.#useCenter);
  }

  #roleAt(position: Vector2, size: ITouchViewport): TouchRole {
    if (position.distanceToSquared(this.#resting) <= MOVE_RADIUS ** 2) return "move";
    const radiusSquared = BUTTON_RADIUS ** 2;
    if (position.distanceToSquared(this.#attackCenter) <= radiusSquared) return "attack";
    if (position.distanceToSquared(this.#abilityCenter) <= radiusSquared) return "ability";
    if (position.distanceToSquared(this.#useCenter) <= radiusSquared) return "use";
    return position.x < size.width * 0.5 ? "move" : "look";
  }
}
