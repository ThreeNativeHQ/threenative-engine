// The hero's body: the combat mannequin, its conventions, and the one place a clip is chosen to play.
import { SkeletalMesh3D } from "@threenative/core";
import {
  type AnimationClip,
  Box3,
  Group,
  MeshStandardMaterial,
  type Object3D,
  type SkinnedMesh,
} from "three";
import { type IKitConventions, preparePlayerConventions } from "../conventions.js";

/** What `ctx.assets.model("mannequin-combat.glb")` hands back. */
export interface IMannequin {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

/** Every mechanic state, by the Quaternius UAL clip it plays. */
export const CLIPS = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  run: "Jog_Fwd_Loop",
  jumpStart: "Jump_Start",
  fall: "Jump_Loop",
  land: "Jump_Land",
  spin: "Sword_Attack",
  hit: "Hit_Chest",
  death: "Death01",
  launchHold: "Crouch_Idle_Loop",
} as const;
export type Clip = (typeof CLIPS)[keyof typeof CLIPS];
const LOOPS: ReadonlySet<Clip> = new Set([
  CLIPS.idle,
  CLIPS.walk,
  CLIPS.run,
  CLIPS.fall,
  CLIPS.launchHold,
]);

export class HeroRig {
  /** The rig holder: a spin turns it a full turn about the local up axis. */
  readonly figure = new Group();
  readonly character: SkeletalMesh3D;
  readonly conventions: IKitConventions;
  #clip: Clip = CLIPS.idle;
  /** Seconds the current one-shot keeps locomotion off the rig. */
  #hold = 0;
  readonly #durations = new Map<string, number>();
  /** The last one-shot: its clip, frames advanced, seconds run and seconds it needs. */
  #oneShot = { clip: "", frames: 0, needed: 0, ran: 0 };

  /** `body` is the object gameplay moves: stride sync measures the ground it covers. */
  constructor(model: IMannequin, body: Object3D) {
    this.character = new SkeletalMesh3D({
      source: model.scene,
      clips: model.animations,
      requiredClips: Object.values(CLIPS),
      strideRoot: body,
    });
    for (const clip of model.animations) this.#durations.set(clip.name, clip.duration);
    this.figure.add(this.character.root);
    body.add(this.figure);
    this.conventions = preparePlayerConventions(this.character.root);
    // Measured, not guessed: the soles land on the ground whatever the rig's own origin.
    this.figure.position.y = -new Box3().setFromObject(this.figure, true).min.y;
    const suit = new MeshStandardMaterial({ color: 0xe8e4dc, roughness: 0.5 });
    this.character.root.traverse((object) => {
      object.castShadow = true;
      const skinned = object as SkinnedMesh;
      if (skinned.isSkinnedMesh === true) skinned.material = suit;
    });
    this.character.play(CLIPS.idle, { fade: 0 });
  }

  get clip(): Clip {
    return this.#clip;
  }

  /** True while a one-shot holds the rig. */
  get holding(): boolean {
    return this.#hold > 0;
  }

  /** What `assert.animation[]` reads: the last one-shot and whether its whole clip played. */
  get animation(): { current: string; finished: boolean; advancedFrames: number } {
    const { clip, frames, needed, ran } = this.#oneShot;
    return {
      advancedFrames: frames,
      current: clip === "" ? this.#clip : clip,
      finished: clip !== "" && ran >= needed - 1e-6,
    };
  }

  /** Play a clip; a one-shot with a `hold` is re-timed so the whole clip plays inside it. */
  play(clip: Clip, hold = 0): void {
    if (hold > 0) this.#hold = hold;
    if (this.#clip === clip && hold === 0) return;
    this.#clip = clip;
    if (LOOPS.has(clip)) {
      this.character.play(clip, { fade: 0.12, mode: "loop" });
      return;
    }
    const duration = this.#durations.get(clip) ?? 0;
    const speed = hold > 0 && duration > 0 ? duration / hold : 1;
    this.character.play(clip, { fade: 0.08, mode: "once", speed });
    this.#oneShot = { clip, frames: 0, needed: duration / speed, ran: 0 };
  }

  update(dt: number): void {
    this.#hold = Math.max(0, this.#hold - dt);
    if (this.#oneShot.clip === this.#clip && this.#oneShot.ran < this.#oneShot.needed) {
      this.#oneShot.frames += 1;
      this.#oneShot.ran += dt;
    }
    this.character.update(dt);
  }
}
