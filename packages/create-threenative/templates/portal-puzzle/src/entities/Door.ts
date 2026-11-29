import { CollisionShape3D, RigidBody3D } from "@threenative/physics";
import type { Mesh } from "three";
import { DOOR } from "../level.js";
import { createDoor } from "../render/props.js";
import type { GameCtx } from "./Fighter.js";
import { CUBE_LAYER, PLAYER_LAYER, WORLD_LAYER } from "./Player.js";

/**
 * The exit door: a slab that slides up into the lintel while the button is held, and back down
 * when it is let go. goldeneye-007-007 `door-state-machine`: the door holds an open fraction and
 * drives it toward the requested end with its own acceleration, deceleration and top speed
 * (src/game/propobj.c:13109). The speeds are game-owned: about 1.6 s from shut to open.
 */
const ACCEL = 2.5;
const DECEL = 2.5;
const MAX_SPEED = 0.9;
/** Raised this far, the slab clears a 1.8 m player: 0.62 of a 3 m door. */
export const PASSABLE = 0.62;

export class Door {
  readonly mesh: Mesh;
  readonly body: RigidBody3D;
  /** 0 shut, 1 fully open. */
  open = 0;
  #speed = 0;
  #direction = 0;

  constructor(ctx: GameCtx) {
    this.mesh = createDoor(DOOR.width, DOOR.height);
    this.mesh.position.set(DOOR.x, DOOR.height / 2, DOOR.z);
    ctx.add(this.mesh);
    this.body = new RigidBody3D({
      collisionLayer: WORLD_LAYER,
      collisionMask: PLAYER_LAYER | CUBE_LAYER,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.box(DOOR.width, DOOR.height, 0.3),
      type: "kinematic",
    });
  }

  /**
   * `wanted` is the requested end. `blocked` holds a closing door where it is: something stands
   * under the slab (game-owned, so the door never shuts on the player or the cube).
   */
  update(dt: number, wanted: boolean, blocked: boolean): void {
    const target = wanted ? 1 : 0;
    const direction = Math.sign(target - this.open);
    if (direction === 0 || (direction < 0 && blocked)) {
      this.#speed = 0;
      this.#direction = 0;
    } else {
      if (direction !== this.#direction) this.#speed = 0;
      this.#direction = direction;
      const remaining = Math.abs(target - this.open);
      const stopping = (this.#speed * this.#speed) / (2 * DECEL);
      this.#speed =
        stopping >= remaining
          ? Math.max(0.05, this.#speed - DECEL * dt)
          : Math.min(MAX_SPEED, this.#speed + ACCEL * dt);
      this.open = Math.max(0, Math.min(1, this.open + direction * this.#speed * dt));
    }
    this.mesh.position.y = DOOR.height / 2 + this.open * (DOOR.height - 0.1);
  }

  debug(): Record<string, unknown> {
    return { open: Math.round(this.open * 1000) / 1000 };
  }
}
