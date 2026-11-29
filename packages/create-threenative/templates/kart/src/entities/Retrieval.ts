import type { ICourse } from "../track/Course.js";
import type { Kart } from "./Kart.js";

/** Metres per MK64 world unit at the kit's speed scale: its 5.89 units a tick is the kit's 24 m/s. */
const UNIT = 24 / (5.89 * 60);

/**
 * Out-of-bounds retrieval: a kart far below the surface is held, lifted, faded out, set back on
 * the path at its last checkpoint and faded in. Counts are MK64's updates at 60 Hz, distances its
 * units in metres (`mk64: src/effects.c:1844-1965`, `src/player_controller.c:1857`).
 */
export const RETRIEVE = {
  /** A kart this far from the course, and below the surface, is out of bounds (`player_controller.c:1858`). */
  distance: 600 * UNIT,
  /** Updates the kart is held before the lift starts (`effects.c:1862`). */
  hold: 0x3c,
  /** The lift closes 1.2% of the gap a tick toward 100 units above the surface (`effects.c:1868`). */
  liftRate: 0.012,
  liftTarget: 100 * UNIT,
  /** The fade begins once the kart has cleared 40 units above the surface (`effects.c:1868`). */
  clear: 40 * UNIT,
  /** Alpha 0..255 moves 8 a tick, out then in (`effects.c:1895`, `:1911`). */
  fadeStep: 8,
  /** The kart settles to 2 units above its ground, closing 4% a tick (`effects.c:1939`, `:1950`). */
  settle: 2 * UNIT,
  settleRate: 0.04,
} as const;

export type RetrievePhase = "none" | "hold" | "lift" | "fadeOut" | "fadeIn";

/**
 * One kart's retrieval. `Race.ts` asks `outOfBounds` each racing tick before it steps the kart,
 * and while `active` it calls `update` instead of `Kart.step`. Not ported: a released kart still
 * at 0.9 of top speed is spun out (`effects.c:1965`), because a retrieved kart leaves at rest.
 */
export class Retrieval {
  phase: RetrievePhase = "none";
  /** 255 is drawn whole, 0 is gone. */
  alpha = 255;
  count = 0;
  /** The path sample the last retrieval put the kart on, and whether it was its last checkpoint. */
  placedAt = -1;
  atCheckpoint = 0;
  /** Checkpoints the kart had passed when it was retrieved. */
  passedBefore = 0;
  #held = 0;
  #surface = 0;

  get active(): boolean {
    return this.phase !== "none";
  }

  /** Below the surface and more than 600 units from the course. */
  outOfBounds(kart: Kart): boolean {
    const i = kart.index;
    const course = kart.course;
    const road = course.heightAt(i, kart.x, kart.z);
    if (kart.y >= road) return false;
    return (
      Math.hypot(
        kart.x - (course.x[i] ?? 0),
        kart.y - (course.y[i] ?? 0),
        kart.z - (course.z[i] ?? 0),
      ) > RETRIEVE.distance
    );
  }

  begin(kart: Kart, passed: number): void {
    kart.halt();
    this.phase = "hold";
    this.count += 1;
    this.#held = 0;
    this.passedBefore = passed;
    this.#surface = kart.course.heightAt(kart.index, kart.x, kart.z);
  }

  /**
   * One tick. `checkpoint` is the path sample of the last checkpoint passed, where the kart goes
   * back. Returns true on the tick the kart is placed, so the race can re-read its racer.
   */
  update(kart: Kart, course: ICourse, checkpoint: number, dt: number): boolean {
    const ticks = dt * 60;
    const r = RETRIEVE;
    let placed = false;
    if (this.phase === "hold") {
      this.#held += ticks;
      if (this.#held >= r.hold) this.phase = "lift";
    } else if (this.phase === "lift") {
      kart.y += (this.#surface + r.liftTarget - kart.y) * (1 - (1 - r.liftRate) ** ticks);
      if (kart.y >= this.#surface + r.clear) this.phase = "fadeOut";
    } else if (this.phase === "fadeOut") {
      this.alpha = Math.max(0, this.alpha - r.fadeStep * ticks);
      if (this.alpha === 0) {
        kart.place(checkpoint, 0);
        this.placedAt = kart.index;
        this.atCheckpoint = kart.index === course.wrap(checkpoint) ? 1 : 0;
        // Back on the path, above the ground it will settle onto.
        kart.y = course.heightAt(kart.index, kart.x, kart.z) + r.liftTarget;
        this.phase = "fadeIn";
        placed = true;
      }
    } else if (this.phase === "fadeIn") {
      const ground = course.heightAt(kart.index, kart.x, kart.z) + r.settle;
      kart.y += (ground - kart.y) * (1 - (1 - r.settleRate) ** ticks);
      this.alpha = Math.min(255, this.alpha + r.fadeStep * ticks);
      if (this.alpha === 255) {
        // Released: the kart falls the rest of the way under its own gravity.
        kart.airborne = true;
        kart.vy = 0;
        this.phase = "none";
      }
    }
    return placed;
  }
}
