// A monster: the same mannequin in rust red. It sleeps until the player is near, then walks one
// tile each turn and strikes from the next tile. The turn logic lives in `scenes/Play.ts`.
import { dress, monsterMaterial } from "../render/props.js";
import { Actor } from "./Actor.js";
import type { GameCtx, IMannequin } from "./Fighter.js";

const CLIPS = {
  idle: "Idle_Loop",
  walk: "Jog_Fwd_Loop",
  attack: "Punch_Cross",
  hit: "Hit_Head",
  death: "Death01",
} as const;

export const MONSTER_STRIKE_SECONDS = 0.5;
const CORPSE_SECONDS = 1.4;

export class Monster extends Actor {
  hp: number;
  dead = false;
  #corpse = 0;

  constructor(ctx: GameCtx, model: IMannequin, hp: number) {
    super(ctx, model, CLIPS);
    dress(this.character.root, monsterMaterial);
    this.hp = hp;
  }

  strike(target: Actor): void {
    this.faceToward(target.tile);
    this.play("attack", { fade: 0.05, fit: true, hold: MONSTER_STRIKE_SECONDS });
  }

  flinch(): void {
    this.play("hit", { fade: 0.04, hold: 0.3 });
  }

  die(): void {
    this.dead = true;
    this.play("death", { fade: 0.06, hold: Number.POSITIVE_INFINITY });
  }

  /** Advance one frame; a corpse lies a moment, then leaves the floor. Returns false once gone. */
  update(dt: number): boolean {
    if (!this.dead) {
      this.tick(dt);
      return true;
    }
    this.tickStill(dt);
    this.#corpse += dt;
    return this.#corpse < CORPSE_SECONDS;
  }
}
