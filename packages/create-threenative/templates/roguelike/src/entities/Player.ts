// The player: one body on the grid. It steps, strikes the tile it faces, picks up, takes the stairs,
// flinches and falls. The clips are `assets/mannequin-combat.glb`'s (Quaternius Universal Animation
// Library), named here by what the turn is doing. The turn logic lives in `scenes/Play.ts`.
import { dress, playerMaterial } from "../render/props.js";
import { Actor } from "./Actor.js";
import type { GameCtx, IMannequin } from "./Fighter.js";

const CLIPS = {
  idle: "Idle_Loop",
  walk: "Jog_Fwd_Loop",
  attack: "Punch_Jab",
  take: "PickUp_Table",
  stairs: "Interact",
  hit: "Hit_Chest",
  death: "Death01",
} as const;

/** What each turn action holds the rig for, seconds. */
// One tile in half a second keeps the planted sole within the stride-slip bound.
export const STEP_SECONDS = 0.5;
export const ATTACK_SECONDS = 0.5;
export const TAKE_SECONDS = 0.5;
export const HIT_SECONDS = 0.33;

export class Player extends Actor {
  dead = false;
  hp = 0;
  maxHp = 0;

  constructor(ctx: GameCtx, model: IMannequin) {
    super(ctx, model, CLIPS);
    dress(this.character.root, playerMaterial);
  }

  attack(): void {
    this.play("attack", { fade: 0.05, fit: true, hold: ATTACK_SECONDS });
  }

  take(): void {
    this.play("take", { fade: 0.05, fit: true, hold: TAKE_SECONDS });
  }

  /** The stairs: the interact clip plays while the floor changes. */
  descend(seconds: number): void {
    this.play("stairs", { fade: 0.1, fit: true, hold: seconds });
  }

  flinch(): void {
    this.play("hit", { fade: 0.04, hold: HIT_SECONDS });
  }

  die(): void {
    this.dead = true;
    this.play("death", { fade: 0.06, hold: Number.POSITIVE_INFINITY });
  }

  /** Stand up for a new run. */
  revive(): void {
    this.dead = false;
    this.endAction();
    this.play("idle", { fade: 0 });
  }

  update(dt: number): void {
    if (this.dead) this.tickStill(dt);
    else this.tick(dt);
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      animation: this.animation,
      clip: this.character.current ?? "",
      dead: this.dead,
      hp: this.hp,
      position: this.mesh.position.toArray(),
      tile: [this.tile.x, this.tile.y],
    };
  }
}
