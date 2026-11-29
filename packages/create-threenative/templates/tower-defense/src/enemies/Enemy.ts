import { type IPathFollow3DSample, PathFollow3D, SkeletalMesh3D } from "@threenative/core";
import { CollisionShape3D, type IPhysicsContext, RigidBody3D } from "@threenative/physics";
import {
  type AnimationAction,
  AnimationClip,
  type AnimationMixerEventMap,
  AnimationUtils,
  Box3,
  Group,
  LoopOnce,
  type Object3D,
  type Quaternion,
  QuaternionKeyframeTrack,
  SkinnedMesh,
  Vector3,
} from "three";
import { ENEMIES, type EnemyKind } from "../balance.js";
import { ENEMY_LAYER } from "../physics.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { enemyMaterial } from "../render/materials.js";
import { palette } from "../render/palette.js";
import { healthBar, trackedEnemy } from "../render/shapes.js";

/** Where a parked enemy waits: far below the board, where no tower's query can find it. */
const PARKED = new Vector3(0, -80, 0);
/** Render and collision scale at the overhead camera distance. */
const SIZE = 2;

/** Quaternius Universal Animation Library (CC0), in the shared combat mannequin. */
const CLIPS = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  standard: "Jog_Fwd_Loop",
  runner: "Sprint_Loop",
  hit: "Hit_Chest",
  death: "Death01",
} as const;

export interface IEnemyRig {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

const upperBodyHits = new WeakMap<AnimationClip, AnimationClip>();

/** Recoil the torso while the locomotion clip keeps the feet planted. */
function upperBodyHit(clips: readonly AnimationClip[]): AnimationClip {
  const source = clips.find((clip) => clip.name === CLIPS.hit);
  if (source === undefined) throw new Error(`Missing mannequin clip '${CLIPS.hit}'.`);
  const cached = upperBodyHits.get(source);
  if (cached !== undefined) return cached;

  const tracks = source.tracks
    .filter((track) => /^(?:spine_0[1-3]|neck_01|Head)\.quaternion$/u.test(track.name))
    .map(
      (track) => new QuaternionKeyframeTrack(track.name, track.times.slice(), track.values.slice()),
    );
  if (tracks.length === 0) throw new Error(`No torso tracks in mannequin clip '${CLIPS.hit}'.`);
  const hit = new AnimationClip(source.name, source.duration, tracks);
  AnimationUtils.makeClipAdditive(hit);
  upperBodyHits.set(source, hit);
  return hit;
}

/**
 * One walker. Built once per pool slot and reused: `reset` puts it back on the road at full health,
 * and being defeated or reaching the goal makes it untargetable. It follows the same
 * `PathFollow3D` curve the road is drawn from, so the enemy can never leave the road it is drawn on.
 */
export class Enemy {
  readonly entityId: string;
  readonly kind: EnemyKind;
  /** The root: position only. The model inside it turns to face the road. */
  readonly mesh = new Group();
  readonly tags = ["enemy", "hostile"];
  id: string;
  /** Where it fell, kept because it is parked the same instant. */
  readonly deathPoint = new Vector3();
  hp = 0;
  maxHp = 0;
  readonly #body: RigidBody3D;
  readonly #model: Object3D;
  readonly #modelGroundY: number;
  readonly animation?: SkeletalMesh3D;
  readonly #hit?: AnimationAction;
  readonly #bar: ReturnType<typeof healthBar>;
  readonly #path: PathFollow3D;
  readonly #sample: IPathFollow3DSample = {
    point: new Vector3(),
    progress: 0,
    tangent: new Vector3(0, 0, 1),
  };
  readonly #onDefeated: (enemy: Enemy) => void;
  readonly #onLeak: (enemy: Enemy) => void;
  #dead = true;
  #escaped = false;
  #slow = 1;
  #slowTimer = 0;
  #hitPlayed = "";
  #hitFinished = false;
  readonly #onHitFinished = ({ action }: AnimationMixerEventMap["finished"]): void => {
    if (action === this.#hit) this.#hitFinished = true;
  };

  constructor(options: {
    readonly id: string;
    readonly kind: EnemyKind;
    /** Optional when exercising route and physics without a render model. */
    readonly mannequin?: IEnemyRig;
    readonly points: readonly Vector3[];
    readonly physics: IPhysicsContext;
    readonly onDefeated: (enemy: Enemy) => void;
    readonly onLeak: (enemy: Enemy) => void;
  }) {
    this.entityId = options.id;
    this.id = options.id;
    this.kind = options.kind;
    this.#onDefeated = options.onDefeated;
    this.#onLeak = options.onLeak;
    const definition = ENEMIES[options.kind];
    this.#path = new PathFollow3D({ points: options.points, speed: definition.speed });
    const mannequin = options.mannequin;
    const humanoid = options.kind === "skitter" || options.kind === "runner";
    const height = definition.scale * SIZE;
    if (humanoid && mannequin !== undefined) {
      const move = options.kind === "runner" ? CLIPS.runner : CLIPS.standard;
      const requiredClips = [CLIPS.idle, CLIPS.walk, move, CLIPS.death];
      const animation = new SkeletalMesh3D({
        source: mannequin.scene,
        clips: mannequin.animations.filter((clip) =>
          requiredClips.some((name) => name === clip.name),
        ),
        requiredClips,
        size: { metres: height, axis: "height" },
        strideRoot: this.mesh,
      });
      this.animation = animation;
      this.#hit = animation.mixer
        .clipAction(upperBodyHit(mannequin.animations))
        .setLoop(LoopOnce, 1);
      const material = enemyMaterial(options.kind);
      animation.root.traverse((child) => {
        if (child instanceof SkinnedMesh) child.material = material;
      });
      animation.play(CLIPS.idle);
      animation.root.position.y = 0.01 - new Box3().setFromObject(animation.root, true).min.y;
      this.#model = animation.root;
    } else {
      this.#model = humanoid ? new Group() : trackedEnemy(options.kind);
      this.#model.scale.setScalar(height);
    }
    this.#modelGroundY = this.#model.position.y;
    this.mesh.add(this.#model);
    this.#bar = healthBar(options.kind === "titan" ? 2.1 : 1.25);
    this.#bar.group.position.y = 1.35 * definition.scale * SIZE + 0.45;
    this.#bar.group.visible = false;
    this.mesh.add(this.#bar.group);
    this.mesh.visible = false;
    this.mesh.position.copy(PARKED);
    this.#body = new RigidBody3D({
      collisionLayer: ENEMY_LAYER,
      collisionMask: 0,
      entity: this.entityId,
      object: this.mesh,
      physics: options.physics,
      shape: CollisionShape3D.sphere(0.5 * definition.scale * SIZE),
      type: "kinematic",
    });
  }

  get dead(): boolean {
    return this.#dead;
  }

  get escaped(): boolean {
    return this.#escaped;
  }

  /** On the road and fighting: neither killed nor arrived. */
  get active(): boolean {
    return !this.#dead && !this.#escaped;
  }

  /** Metres walked along the road. "First" targeting is the largest of these. */
  get progress(): number {
    return this.#path.progress;
  }

  get position(): Vector3 {
    return this.mesh.position;
  }

  get chilled(): boolean {
    return this.#slow < 1;
  }

  /** Show the first incoming walker before launch without adding a combat target. */
  preview(): void {
    this.mesh.visible = true;
    this.#place(this.#path.sample(0, this.#sample));
  }

  reset(id: string, hp: number): void {
    this.id = id;
    this.hp = this.maxHp = hp;
    this.#dead = false;
    this.#escaped = false;
    this.#slow = 1;
    this.#slowTimer = 0;
    this.#hitPlayed = "";
    this.#stopHit();
    this.animation?.stop();
    this.animation?.play(CLIPS.idle);
    this.#path.progressTo(0);
    this.#bar.group.visible = false;
    this.#bar.fill.scale.x = 1;
    // A walker that died chilled comes back unchilled, so its bar must lose the chill tint too.
    this.#bar.fillMaterial.color.setHex(palette.effects.barFull);
    this.#model.position.set(0, this.#modelGroundY, 0);
    if (this.#model.parent === null) this.mesh.add(this.#model);
    this.mesh.visible = true;
    this.#place(this.#path.sample(0, this.#sample));
  }

  takeDamage(amount: number): void {
    if (!this.active) return;
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enemy damage must be positive.");
    this.hp = Math.max(0, this.hp - amount);
    this.#bar.group.visible = true;
    this.#bar.fill.scale.x = this.hp / this.maxHp;
    if (this.hp > 0) {
      this.#playHit();
      return;
    }
    this.#dead = true;
    this.deathPoint.copy(this.mesh.position).setY(0.5);
    this.#bar.group.visible = false;
    this.#stopHit();
    if (this.animation === undefined) {
      this.#retire();
    } else {
      // The physics root parks immediately. Keep the render child over the fall site.
      this.#model.position.set(this.deathPoint.x, this.#modelGroundY - PARKED.y, this.deathPoint.z);
      this.mesh.position.copy(PARKED);
      this.animation.play(CLIPS.death, { mode: "once", fade: 0.07 });
    }
    this.#onDefeated(this);
    emitPlaytestEvent({ entity: this.id, name: "defeated" });
  }

  /** Slows the walker to `multiplier` of its speed for `seconds`. The strongest chill wins. */
  chill(multiplier: number, seconds: number): void {
    if (!this.active) return;
    this.#slow = this.#slowTimer > 0 ? Math.min(this.#slow, multiplier) : multiplier;
    this.#slowTimer = seconds;
    this.#bar.fillMaterial.color.setHex(palette.effects.barChilled);
  }

  /** Turns the health bar to face the camera. The root never rotates, so the camera's own turn is right. */
  faceCamera(quaternion: Quaternion): void {
    if (this.hp < this.maxHp) this.#bar.group.quaternion.copy(quaternion);
  }

  update(dt: number): void {
    if (!this.active) {
      if (this.mesh.visible && this.animation !== undefined) {
        this.animation.update(dt);
        if (this.animation.current === CLIPS.death && this.animation.finished) this.#retire();
      }
      return;
    }
    if (this.#slowTimer > 0) {
      this.#slowTimer -= dt;
      if (this.#slowTimer <= 0) {
        this.#slow = 1;
        this.#bar.fillMaterial.color.setHex(palette.effects.barFull);
      }
    }
    this.#path.speed = ENEMIES[this.kind].speed * this.#slow;
    this.#place(this.#path.advance(dt, this.#sample));
    this.#updateMovementPose(dt);
    if (!this.#path.completed) return;
    this.#escaped = true;
    this.#retire();
    this.#onLeak(this);
    emitPlaytestEvent({ entity: this.id, name: "leaked" });
  }

  /** The bar wears the chill tint exactly while the walker is chilled. */
  get barTintMatches(): boolean {
    const tinted = this.#bar.fillMaterial.color.getHex() === palette.effects.barChilled;
    return tinted === this.chilled;
  }

  debug(): Record<string, unknown> {
    return {
      barTintMatches: this.barTintMatches,
      hp: this.hp,
      hitClip: this.#hitPlayed,
      kind: this.kind,
      position: this.mesh.position.toArray(),
      progress: this.#path.progress,
    };
  }

  dispose(): void {
    this.#stopHit();
    this.animation?.dispose();
    this.#body.dispose();
    this.mesh.removeFromParent();
  }

  #retire(): void {
    // A parked armature has no render work. Keep it off the scene's matrix walk until reuse.
    this.#model.removeFromParent();
    this.mesh.visible = false;
    this.mesh.position.copy(PARKED);
  }

  #updateMovementPose(dt: number): void {
    const animation = this.animation;
    if (animation === undefined) return;
    const movingClip = this.kind === "runner" ? CLIPS.runner : CLIPS.standard;
    const clip = this.chilled ? CLIPS.walk : movingClip;
    if (animation.current !== clip) animation.play(clip, { fade: 0.1 });
    animation.update(dt);
    if (this.#hit?.isRunning() === true && this.#hit.time > 0)
      this.#hitPlayed = this.#hit.getClip().name;
    if (this.#hitFinished) this.#stopHit();
  }

  #playHit(): void {
    if (this.#hit === undefined || this.animation === undefined) return;
    // While recoil contributes, listen for its end so the mixer evaluates both active actions.
    this.animation.mixer.addEventListener("finished", this.#onHitFinished);
    this.#hitFinished = false;
    this.#hit.reset().play();
  }

  #stopHit(): void {
    this.animation?.mixer.removeEventListener("finished", this.#onHitFinished);
    this.#hit?.stop();
    this.#hitFinished = false;
  }

  #place(sample: IPathFollow3DSample): void {
    this.mesh.position.copy(sample.point).setY(0);
    this.#model.rotation.y = Math.atan2(sample.tangent.x, sample.tangent.z);
  }
}
