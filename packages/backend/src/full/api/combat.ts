// Combat (PRD-041, PRD-082): targeting, casts and the server's combat events on
// reliable channel 3. Every event carries the server tick, so a game orders its
// effects with snapshots.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  AuraUpdateSchema,
  CastAbilitySchema,
  CastOutcome,
  CastResultSchema,
  CastStartSchema,
  DeathSchema,
  HealthChangeSchema,
  HitOutcome,
  SelectTargetSchema,
  StopCastSchema,
} from "../gen/combat_pb.js";
import type { EntityId } from "../world/store.js";
import { Emitter } from "./events.js";
import { GAMEPLAY_CHANNEL, type PendingEvent, encodeFrame } from "./frame.js";

export { CastOutcome, HitOutcome };

export interface CastStartEvent {
  tick: number;
  caster: EntityId;
  ability: string;
  /** 0 for self and area casts. */
  target: EntityId;
  /** Server tick the cast ends on. */
  endsAt: number;
}

export interface CastResultEvent {
  tick: number;
  caster: EntityId;
  ability: string;
  outcome: CastOutcome;
  /** Failure reason when outcome is FAILED, for example "cooldown". */
  error: string;
}

export interface HealthEvent {
  tick: number;
  source: EntityId;
  target: EntityId;
  /** Positive amount; `damage` carries how much health was lost. */
  amount: number;
  outcome: HitOutcome;
}

export interface AuraEvent {
  tick: number;
  target: EntityId;
  aura: string;
  /** 0 means the aura expired. */
  stacks: number;
}

export interface DeathEvent {
  tick: number;
  entity: EntityId;
  /** 0 when nothing killed it. */
  killer: EntityId;
}

export interface CombatEvents {
  castStart: CastStartEvent;
  castResult: CastResultEvent;
  damage: HealthEvent;
  heal: HealthEvent;
  auraApplied: AuraEvent;
  death: DeathEvent;
}

const PREFIX = "mmo.combat.";

/**
 * Combat channel of a joined full-host session: casts and hit, aura and death events.
 *
 * @situation cast abilities and react to hits, auras and deaths from the full host
 * @requires npm i @threenative/backend
 * @example session.combat.on("death", (event) => console.log(event));
 */
export class Combat extends Emitter<CombatEvents> {
  private readonly send: (channel: number, data: Uint8Array) => void;

  constructor(send: (channel: number, data: Uint8Array) => void) {
    super();
    this.send = send;
  }

  /** Selects the entity to cast on. The server checks range and sight. */
  selectTarget(entity: EntityId): void {
    this.write(
      "SelectTarget",
      toBinary(SelectTargetSchema, create(SelectTargetSchema, { entity })),
    );
  }

  /** Starts `abilityId` on the selected target (or self for self casts). */
  cast(abilityId: string): void {
    this.write(
      "CastAbility",
      toBinary(CastAbilitySchema, create(CastAbilitySchema, { ability: abilityId })),
    );
  }

  /** Interrupts the current cast. */
  stopCast(): void {
    this.write("StopCast", toBinary(StopCastSchema, create(StopCastSchema)));
  }

  /** Decodes one server frame into events; `undefined` when it is not combat. */
  handle(type: string, frameTick: number, payload: Uint8Array): PendingEvent[] | undefined {
    if (!type.startsWith(PREFIX)) return undefined;
    try {
      switch (type.slice(PREFIX.length)) {
        case "CastStart": {
          const message = fromBinary(CastStartSchema, payload);
          const detail: CastStartEvent = {
            tick: Number(message.tick) || frameTick,
            caster: message.caster,
            ability: message.ability,
            target: message.target,
            endsAt: Number(message.endsAt),
          };
          return [{ tick: detail.tick, emit: () => this.emit("castStart", detail) }];
        }
        case "CastResult": {
          const message = fromBinary(CastResultSchema, payload);
          const detail: CastResultEvent = {
            tick: Number(message.tick) || frameTick,
            caster: message.caster,
            ability: message.ability,
            outcome: message.outcome,
            error: message.error,
          };
          return [{ tick: detail.tick, emit: () => this.emit("castResult", detail) }];
        }
        case "HealthChange": {
          const message = fromBinary(HealthChangeSchema, payload);
          const tick = Number(message.tick) || frameTick;
          const health = {
            tick,
            source: message.source,
            target: message.target,
            outcome: message.outcome,
          };
          if (message.amount < 0) {
            const detail: HealthEvent = { ...health, amount: -message.amount };
            return [{ tick, emit: () => this.emit("damage", detail) }];
          }
          if (message.amount > 0) {
            const detail: HealthEvent = { ...health, amount: message.amount };
            return [{ tick, emit: () => this.emit("heal", detail) }];
          }
          return [];
        }
        case "AuraUpdate": {
          const message = fromBinary(AuraUpdateSchema, payload);
          const detail: AuraEvent = {
            tick: Number(message.tick) || frameTick,
            target: message.target,
            aura: message.aura,
            stacks: message.stacks,
          };
          return [
            {
              tick: detail.tick,
              emit: () => this.emit("auraApplied", detail),
            },
          ];
        }
        case "Death": {
          const message = fromBinary(DeathSchema, payload);
          const detail: DeathEvent = {
            tick: Number(message.tick) || frameTick,
            entity: message.entity,
            killer: message.killer,
          };
          return [{ tick: detail.tick, emit: () => this.emit("death", detail) }];
        }
        default:
          return undefined;
      }
    } catch {
      // A malformed payload is ignored, like the world ignores bad frames.
      return [];
    }
  }

  private write(message: string, payload: Uint8Array): void {
    this.send(GAMEPLAY_CHANNEL, encodeFrame(`${PREFIX}${message}`, payload));
  }
}
