import { CollisionShape3D, RigidBody3D } from "@threenative/physics";
import { type Mesh, Vector3 } from "three";
import { CUBE_SPAWN } from "../level.js";
import { createCube } from "../render/props.js";
import type { GameCtx } from "./Fighter.js";
import { CUBE_LAYER, type Player, WORLD_LAYER } from "./Player.js";

export const CUBE_SIZE = 0.5;
const HALF = CUBE_SIZE / 2;
/** Game-owned: a 20 kg cube, inside the hand-carry limit below. */
export const CUBE_MASS = 20;
/**
 * The hand-carry limits. half-life-2 `hand-pickup-throw`: at most 35 kg and no longer than 128
 * units on any axis (src/game/server/hl2/hl2_player.cpp:3162); 128 units is 3.25 m at 1 inch a unit.
 */
export const CARRY_LIMIT = { kilograms: 35, metres: 128 * 0.0254 } as const;
/** How far the player reaches for the cube, and where the hands hold it. Game-owned. */
export const PICKUP_REACH = 1.6;
const HOLD_DISTANCE = 1.05;
const HOLD_HEIGHT = 0.15;
/** Closer than this to a wall and the hold breaks: the cube drops (half-life-2 drop-on-error). */
const HOLD_MIN = 0.55;

export function canCarry(kilograms: number, size: number): boolean {
  return kilograms <= CARRY_LIMIT.kilograms && size <= CARRY_LIMIT.metres;
}

/**
 * The cube is a kinematic box: the scene moves it, the player bumps into it. Free, it falls under
 * gravity and rests on the first floor below; carried, it rides in front of the player's chest.
 */
export class Cube {
  readonly mesh: Mesh;
  readonly body: RigidBody3D;
  readonly velocity = new Vector3();
  /** Where the cube starts, and where a fall sends it back. */
  readonly home = CUBE_SPAWN;
  held = false;
  resets = 0;
  drops = 0;
  sincePass = 10;
  readonly #from = new Vector3();
  readonly #to = new Vector3();

  constructor(ctx: GameCtx) {
    this.mesh = createCube(CUBE_SIZE);
    this.mesh.position.set(CUBE_SPAWN.x, HALF, CUBE_SPAWN.z);
    ctx.add(this.mesh);
    this.body = new RigidBody3D({
      collisionLayer: CUBE_LAYER,
      collisionMask: WORLD_LAYER,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.box(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE),
      type: "kinematic",
    });
  }

  get resting(): boolean {
    return !this.held && this.velocity.lengthSq() === 0;
  }

  /**
   * Carry: ride at the hold point in front of the player along the lens heading. A wall between
   * the chest and the hold point pulls the cube in; too close and the hold breaks. `throughPortal`
   * says whether a hit point lies in an open portal, which a carried cube passes into.
   */
  carry(
    ctx: GameCtx,
    player: Player,
    cameraYaw: number,
    throughPortal: (point: Vector3) => boolean,
  ): void {
    const chest = this.#from.copy(player.mesh.position);
    chest.y += HOLD_HEIGHT;
    const ahead = this.#to.set(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    const want = chest.clone().addScaledVector(ahead, HOLD_DISTANCE + HALF);
    const hit = ctx.physics.directSpaceState.intersectRay({
      collisionMask: WORLD_LAYER,
      from: chest,
      to: want,
    });
    let reach = HOLD_DISTANCE;
    if (
      hit !== undefined &&
      !throughPortal(new Vector3(hit.position.x, hit.position.y, hit.position.z))
    )
      reach = hit.distance - HALF - 0.05;
    if (reach < HOLD_MIN) {
      this.drop();
      return;
    }
    this.mesh.position.copy(chest).addScaledVector(ahead, reach);
    this.mesh.rotation.y = cameraYaw;
    this.velocity.set(0, 0, 0);
  }

  drop(): void {
    if (!this.held) return;
    this.held = false;
    this.drops += 1;
    this.velocity.set(0, -0.01, 0);
  }

  /** Fall under gravity onto the first floor below; nothing to do while resting or held. */
  fall(ctx: GameCtx, dt: number, gravity: number): void {
    this.sincePass += dt;
    if (this.held || this.velocity.lengthSq() === 0) return;
    this.velocity.y -= gravity * dt;
    const next = this.#to.copy(this.mesh.position).addScaledVector(this.velocity, dt);
    // The floor under the cube, probed from its centre down past the step.
    const from = this.#from.copy(this.mesh.position);
    const below = ctx.physics.directSpaceState.intersectRay({
      collisionMask: WORLD_LAYER,
      from,
      to: { x: next.x, y: next.y - HALF, z: next.z },
    });
    if (below !== undefined && this.velocity.y <= 0 && below.normal.y > 0.7) {
      this.mesh.position.set(below.position.x, below.position.y + HALF, below.position.z);
      this.velocity.set(0, 0, 0);
      return;
    }
    // A wall in the way stops the sideways part of the motion.
    const sideways = Math.abs(this.velocity.x) + Math.abs(this.velocity.z) > 1e-4;
    const side = sideways
      ? ctx.physics.directSpaceState.intersectRay({
          collisionMask: WORLD_LAYER,
          from,
          to: {
            x: next.x + Math.sign(this.velocity.x) * HALF,
            y: from.y,
            z: next.z + Math.sign(this.velocity.z) * HALF,
          },
        })
      : undefined;
    if (side !== undefined && Math.abs(side.normal.y) < 0.5) {
      this.velocity.x = 0;
      this.velocity.z = 0;
      next.x = this.mesh.position.x;
      next.z = this.mesh.position.z;
    }
    this.mesh.position.copy(next);
  }

  /** Back to the start spot after a fall, as the level contents respawn on a reset. */
  respawn(): void {
    this.held = false;
    this.velocity.set(0, 0, 0);
    this.mesh.position.set(this.home.x, HALF, this.home.z);
    this.mesh.rotation.set(0, 0, 0);
    this.resets += 1;
  }

  debug(): Record<string, unknown> {
    return {
      held: this.held,
      position: this.mesh.position.toArray().map((value) => Math.round(value * 100) / 100),
      resets: this.resets,
    };
  }
}
