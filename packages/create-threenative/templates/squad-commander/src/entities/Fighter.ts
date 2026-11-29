import { type ICtx, SkeletalMesh3D } from "@threenative/core";
import type { IPhysicsContext } from "@threenative/physics";
import { type AnimationClip, Box3, Group, MathUtils, type Object3D, type Vector3 } from "three";
import { type ISquadConventions, preparePlayerConventions } from "../conventions.js";
import type { GameState } from "../state.js";

export type GameCtx = ICtx<GameState, IPhysicsContext>;

/** What `ctx.assets.model("mannequin-combat.glb")` hands back. */
export interface IMannequin {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

export interface IFighterOptions {
  /** The capsule's half-extent, in metres. The figure's soles land one centimetre below it. */
  readonly halfExtent: number;
  /** Multiplies the whole figure, the capsule and the collider together — one knob for a bigger or smaller body. */
  readonly scale?: number;
  /** A small mesh the right hand holds. Omitted for a bare-handed fighter. */
  readonly weapon?: Object3D;
  /** The face the rig starts in. The model faces +Z; the level runs along -X to +X. */
  readonly facing?: number;
}

/**
 * The body every fighter in this game shares: the combat mannequin, its conventions, its facing,
 * and the one rule that decides which clip plays.
 *
 * The clips are named by the action, not by the file — `attack`, `idle`, `death` — and each
 * fighter maps those onto the clip names that suit it, so the leader who whistles and a follower
 * who hauls a load are the same code with two different tables. `requiredClips` fails the load
 * by name if the file does not carry one of them, so a renamed clip is a build failure, not a
 * figure that stands still.
 */
export abstract class Fighter {
  readonly mesh = new Group();
  readonly character: SkeletalMesh3D;
  /** The rigged root, offset so the soles meet the capsule. Gameplay animates and aims this. */
  readonly figure = new Group();
  /** Posed height of the figure as it stands in the world, metres, measured once at build. */
  readonly height: number;
  readonly conventions: ISquadConventions;
  #action = "";
  #actionRemaining = 0;
  readonly #clipDuration = new Map<string, number>();
  /** The last one-shot clip, the frames it advanced and the seconds it ran against the seconds its whole clip needs. */
  #oneShot = { clip: "", frames: 0, needed: 0, ran: 0 };

  protected constructor(
    ctx: GameCtx,
    model: IMannequin,
    protected readonly clips: Readonly<Record<string, string>>,
    options: IFighterOptions,
  ) {
    this.character = new SkeletalMesh3D({
      source: model.scene,
      clips: model.animations,
      requiredClips: Object.values(clips),
      strideRoot: this.mesh,
    });
    this.figure.add(this.character.root);
    // The conventions size the rig to a person in world space, so they run before the figure's own
    // scale: a third-size follower stays a third of the leader instead of being grown back.
    this.conventions = preparePlayerConventions(this.character.root, options.weapon);
    this.figure.scale.setScalar(options.scale ?? 1);
    // Limit downward correction to preserve the stock gait's flight phase on the flat field.
    this.conventions.groundSnap.maxRate = 0.5 * this.figure.scale.x;
    this.figure.rotation.y = options.facing ?? Math.PI;
    this.mesh.add(this.figure);
    for (const clip of model.animations) this.#clipDuration.set(clip.name, clip.duration);
    // Measured, not guessed: the figure sinks by the distance from its own origin to its lowest
    // posed point, so an asset authored feet-down and one authored mid-stride both land on the
    // floor. Measured before the body is placed, while the mesh is still at the origin.
    const posed = new Box3().setFromObject(this.figure, true);
    const soles = posed.min.y;
    this.height = posed.max.y - soles;
    this.figure.position.y = -options.halfExtent - 0.01 - soles;
    this.character.root.traverse((object) => {
      object.castShadow = true;
    });
    this.play("idle", { fade: 0 });
    ctx.add(this.mesh);
  }

  /**
   * The locomotion pair `animateRig` picks from. A stance swaps them — crouched, the walk is the
   * crouch walk — so stance never needs its own animation code path.
   */
  protected walkAction = "walk";
  protected idleAction = "idle";

  /** The one clip currently playing, by the clip name in the file. */
  get action(): string {
    return this.#action;
  }

  /**
   * What the playtest bridge reads off a registered entity, and what `assert.animation[]` bounds:
   * the last one-shot action (swing, cast, roll, death; a flinch is a reaction, not an action) and
   * whether it ran its whole clip before locomotion or another action took the rig over. The rig's
   * own clip is the locomotion loop by then, so the one-shot is kept until the next one starts.
   */
  get animation(): { advancedFrames: number; current: string; finished: boolean } {
    const { clip, frames, needed, ran } = this.#oneShot;
    return {
      advancedFrames: frames,
      current: clip === "" ? (this.character.current ?? "") : clip,
      finished: clip !== "" && ran >= needed - 1e-6,
    };
  }

  /**
   * Start a clip and return the rate it plays at. `hold` is how long a one-shot keeps the fighter
   * out of its locomotion loop; the caller that owns the state machine decides when the action
   * ends, not the clip. `fit` speeds the clip up so the whole clip plays inside `hold`.
   */
  play(
    action: string,
    options: { readonly fade?: number; readonly fit?: boolean; readonly hold?: number } = {},
  ): number {
    const clip = this.clips[action];
    if (clip === undefined) throw new Error(`Unknown fighter action '${action}'.`);
    this.#action = action;
    this.#actionRemaining = options.hold ?? 0;
    const duration = this.#clipDuration.get(clip) ?? 0;
    const speed =
      options.fit === true && this.#actionRemaining > 0 && duration > 0
        ? duration / this.#actionRemaining
        : undefined;
    this.character.play(clip, {
      fade: options.fade ?? 0.15,
      mode: this.#actionRemaining > 0 ? "once" : "loop",
      ...(speed === undefined ? {} : { speed }),
    });
    // A flinch is a reaction to an enemy, not an action the fighter chose: it never replaces the record.
    if (this.#actionRemaining > 0 && action !== "hit")
      this.#oneShot = { clip, frames: 0, needed: duration / (speed ?? 1), ran: 0 };
    return speed ?? 1;
  }

  /** Seconds the clip behind an action lasts at rate 1; 0 for an unknown action. */
  clipLength(action: string): number {
    const clip = this.clips[action];
    return clip === undefined ? 0 : (this.#clipDuration.get(clip) ?? 0);
  }

  /** True while a one-shot is still holding; locomotion waits for it. */
  get busy(): boolean {
    return this.#actionRemaining > 0;
  }

  /**
   * Turn toward a heading, play the locomotion clip the body is really doing, and advance the rig.
   *
   * `speed` is horizontal ground speed in m/s, so the clip is chosen from the body rather than
   * from the stick, and `AnimationPlayer`'s stride sync re-times it to the ground actually covered.
   */
  protected animateRig(dt: number, heading: number | undefined, speed: number): void {
    if (this.#actionRemaining > 0 && this.#action !== "hit") {
      this.#oneShot.frames += 1;
      this.#oneShot.ran += Math.min(dt, this.#actionRemaining);
    }
    this.#actionRemaining = Math.max(0, this.#actionRemaining - dt);
    if (heading !== undefined && speed > 0.05) {
      const turn = MathUtils.euclideanModulo(
        heading - this.figure.rotation.y + Math.PI,
        Math.PI * 2,
      );
      this.figure.rotation.y += (turn - Math.PI) * Math.min(1, dt * 12);
    }
    if (this.#actionRemaining === 0)
      this.play(speed > 0.05 ? this.walkAction : this.idleAction, { fade: 0.2 });
    this.character.update(dt);
  }

  /**
   * Keep a corpse's rig advancing. A dead body has no locomotion to pick from, and a rig whose
   * `update` is never called freezes mid-clip with its bones half-dragged toward the next pose.
   */
  protected animateStill(dt: number): void {
    this.character.update(dt);
  }

  /** The unit vector the figure faces, written into a scratch vector. */
  facingVector(out: Vector3): void {
    out.set(Math.sin(this.figure.rotation.y), 0, Math.cos(this.figure.rotation.y));
  }
}
