// Entity store (PRD-081): id -> replicated state for the game's renderer.
// Spawn, update and despawn are emitted once per real transition.

import { ServerClock } from "./clock.js";
import { INTERPOLATION_DELAY_MS, type Sample, interpolate } from "./interpolate.js";
import type { Transform, Vec3 } from "./types.js";

/** Wire entity id (`uint64`). */
export type EntityId = bigint;

/** Replicated state of one entity. */
export interface EntityState {
  readonly id: EntityId;
  /** Newest authoritative transform from channel 2, metres and radians. */
  readonly transform: Transform;
  /** Equipped appearance map, slot name -> appearance id (PRD-042). */
  readonly appearance: Readonly<Record<string, string>>;
}

export interface Entity {
  readonly id: EntityId;
  readonly state: EntityState;
  /** Rendered transform at local `nowMs`: 100 ms behind the newest snapshot. */
  renderTransform(nowMs: number): Transform;
}

export interface EntityEvents {
  spawn: Entity;
  update: Entity;
  despawn: EntityId;
}

export type EntityEvent = keyof EntityEvents;

/** Samples kept per entity (16 ticks = 800 ms, far more than the 100 ms buffer). */
const MAX_SAMPLES = 16;

function samePos(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function sameSlots(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
}

class StoredEntity implements Entity {
  readonly id: EntityId;
  private readonly clock: ServerClock;
  private pos: Vec3;
  private yaw: number;
  private appearance: Record<string, string>;
  private readonly samples: Sample[] = [];

  constructor(
    id: EntityId,
    clock: ServerClock,
    transform: Transform,
    appearance: Record<string, string>,
  ) {
    this.id = id;
    this.clock = clock;
    this.pos = { ...transform.pos };
    this.yaw = transform.yaw;
    this.appearance = { ...appearance };
  }

  get state(): EntityState {
    return {
      id: this.id,
      transform: { pos: { ...this.pos }, yaw: this.yaw },
      appearance: this.appearance,
    };
  }

  renderTransform(nowMs: number): Transform {
    const renderTick = this.clock.tickAt(nowMs - INTERPOLATION_DELAY_MS);
    return (
      interpolate(this.samples, renderTick, this.clock.tickMs) ?? {
        pos: { ...this.pos },
        yaw: this.yaw,
      }
    );
  }

  /**
   * Applies one snapshot step for this entity: the new authoritative
   * transform (null when the update carried none) and appearance map (null
   * when unchanged). Returns true when the entity changed.
   */
  apply(
    tick: number,
    transform: Transform | null,
    appearance: Record<string, string> | null,
  ): boolean {
    let changed = false;
    if (transform !== null && (!samePos(transform.pos, this.pos) || transform.yaw !== this.yaw)) {
      this.pos = { ...transform.pos };
      this.yaw = transform.yaw;
      changed = true;
    }
    if (appearance !== null && !sameSlots(this.appearance, appearance)) {
      this.appearance = { ...appearance };
      changed = true;
    }
    this.record(tick);
    return changed;
  }

  /** Anchors the interpolation buffer at this server tick. */
  private record(tick: number): void {
    const sample: Sample = { tick, pos: { ...this.pos }, yaw: this.yaw };
    const newest = this.samples[this.samples.length - 1];
    if (newest === undefined || tick > newest.tick) {
      this.samples.push(sample);
      if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    } else if (tick === newest.tick) {
      this.samples[this.samples.length - 1] = sample;
    }
  }
}

/**
 * Entities visible to a full-host world session, with their interpolation samples.
 *
 * @situation hold the entities a full-host world session can see
 * @requires npm i @threenative/backend
 * @example const entities = new EntityStore();
 */
export class EntityStore {
  readonly clock: ServerClock;
  private readonly entities = new Map<EntityId, StoredEntity>();
  private readonly listeners = new Map<EntityEvent, Set<(detail: unknown) => void>>();

  constructor(clock: ServerClock = new ServerClock()) {
    this.clock = clock;
  }

  on<E extends EntityEvent>(event: E, listener: (detail: EntityEvents[E]) => void): () => void {
    const listeners = this.listeners.get(event) ?? new Set<(detail: unknown) => void>();
    listeners.add(listener as (detail: unknown) => void);
    this.listeners.set(event, listeners);
    return () => {
      listeners.delete(listener as (detail: unknown) => void);
    };
  }

  get(id: EntityId): Entity | undefined {
    return this.entities.get(id);
  }

  get size(): number {
    return this.entities.size;
  }

  *values(): IterableIterator<Entity> {
    yield* this.entities.values();
  }

  /** A reliable channel 3 Spawn; a duplicate spawn emits nothing. */
  spawn(id: EntityId, transform: Transform, appearance: Record<string, string> = {}): void {
    if (this.entities.has(id)) return;
    const entity = new StoredEntity(id, this.clock, transform, appearance);
    this.entities.set(id, entity);
    this.emit("spawn", entity);
  }

  /**
   * One channel 2 snapshot step for `id`. Updates for entities that never
   * spawned are ignored: channel 3 owns creation.
   */
  update(
    id: EntityId,
    tick: number,
    transform: Transform | null,
    appearance: Record<string, string> | null,
  ): void {
    const entity = this.entities.get(id);
    if (entity === undefined) return;
    if (entity.apply(tick, transform, appearance)) {
      this.emit("update", entity);
    }
  }

  /** A reliable channel 3 Despawn; a duplicate despawn emits nothing. */
  despawn(id: EntityId): void {
    if (!this.entities.delete(id)) return;
    this.emit("despawn", id);
  }

  /** Clears every entity (reconnect): one despawn each, then fresh Spawns. */
  clear(): void {
    for (const id of [...this.entities.keys()]) this.despawn(id);
  }

  private emit<E extends EntityEvent>(event: E, detail: EntityEvents[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(detail);
  }
}
