import { SkeletalMesh3D } from "@threenative/core";
import { type AnimationClip, Box3, Group, Mesh, type Object3D } from "three";
import { terrainHeight } from "../sim/terrain.js";
import type { IEntity, IPoint } from "../sim/types.js";

export interface IMannequin {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

const CLIPS = {
  idle: "Idle_Loop",
  run: "Jog_Fwd_Loop",
  attack: "Rifle_Shoot",
  repair: "Interact",
  hit: "Hit_Chest",
  death: "Death01",
} as const;
const REQUIRED_CLIPS = Object.values(CLIPS);
const LOOP = { fade: 0.09 } as const;
const ONCE = { fade: 0.09, mode: "once" } as const;

export class Infantry {
  readonly body = new Group();
  readonly rig: SkeletalMesh3D;
  #hp: number;
  #flash = 0;
  #deathTime = 0;
  #moved = false;

  constructor(source: IMannequin, entity: IEntity, material: Mesh["material"]) {
    this.#hp = entity.hp;
    this.rig = new SkeletalMesh3D({
      source: source.scene,
      clips: source.animations,
      requiredClips: REQUIRED_CLIPS,
      strideRoot: this.body,
      size: { metres: 1.9, axis: "height" },
    });
    this.rig.root.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.material = material;
      object.castShadow = true;
    });
    this.rig.root.rotation.y = Math.PI;
    this.body.add(this.rig.root);
    // Measure in-place stride on the rules clock, before a move pays for the first pose sample.
    for (const clip of REQUIRED_CLIPS) {
      this.rig.play(clip, { fade: 0 });
      void this.rig.stride;
    }
    this.rig.play(CLIPS.idle, { fade: 0 });
    this.rig.mixer.update(0);
    this.rig.root.position.y -= new Box3().setFromObject(this.rig.root, true).min.y;
  }

  sync(entity: IEntity, pose: IPoint & { angle: number }, dt: number): void {
    const distance = Math.hypot(pose.x - this.body.position.x, pose.z - this.body.position.z);
    const moving = this.#moved && dt > 0 && distance / dt > 0.2;
    if (!this.#moved || distance > 0) {
      this.body.position.set(pose.x, terrainHeight(pose.x, pose.z), pose.z);
    }
    if (this.body.rotation.y !== pose.angle) this.body.rotation.y = pose.angle;
    const hit = entity.hp < this.#hp;
    const acted = entity.flash > this.#flash;
    this.#hp = entity.hp;
    this.#flash = entity.flash;
    this.#moved = true;
    const current = this.rig.current;
    if (moving) {
      if (current !== CLIPS.run) this.rig.play(CLIPS.run, LOOP);
    } else if (hit) {
      this.rig.play(CLIPS.hit, ONCE);
    } else if (acted) {
      this.rig.play(entity.type === "medic" ? CLIPS.repair : CLIPS.attack, ONCE);
    } else if (current === CLIPS.run || this.rig.finished) {
      this.rig.play(CLIPS.idle, LOOP);
    }
    this.rig.update(dt);
  }

  die(seconds: number): void {
    this.#deathTime = seconds;
    this.rig.play(CLIPS.death, ONCE);
  }

  advanceDeath(dt: number): boolean {
    this.#deathTime -= dt;
    this.rig.update(dt);
    return this.#deathTime > 0;
  }

  dispose(): void {
    this.rig.dispose();
    this.body.removeFromParent();
  }
}

export function isInfantry(entity: IEntity): boolean {
  return entity.type === "ranger" || entity.type === "medic";
}

export const infantryDeathClip = CLIPS.death;
