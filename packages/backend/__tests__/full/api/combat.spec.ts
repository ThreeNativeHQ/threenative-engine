import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { Combat } from "../../../src/full/api/combat.js";
import { GAMEPLAY_CHANNEL, decodeFrame } from "../../../src/full/api/frame.js";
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
} from "../../../src/full/gen/combat_pb.js";

function harness() {
  const sent: { channel: number; data: Uint8Array }[] = [];
  const combat = new Combat((channel, data) => sent.push({ channel, data }));
  return { sent, combat };
}

function sentFrame(sent: { channel: number; data: Uint8Array }[]) {
  const last = sent[sent.length - 1];
  if (last === undefined) throw new Error("nothing sent");
  expect(last.channel).toBe(GAMEPLAY_CHANNEL);
  const frame = decodeFrame(last.data);
  if (frame === undefined) throw new Error("not a gameplay frame");
  return frame;
}

describe("combat API (PRD-082 AC-1)", () => {
  it("sends SelectTarget, CastAbility and StopCast on channel 3", () => {
    const { sent, combat } = harness();
    combat.selectTarget(99n);
    const target = sentFrame(sent);
    expect(target.type).toBe("mmo.combat.SelectTarget");
    expect(fromBinary(SelectTargetSchema, target.payload).entity).toBe(99n);

    combat.cast("slash");
    const cast = sentFrame(sent);
    expect(cast.type).toBe("mmo.combat.CastAbility");
    expect(fromBinary(CastAbilitySchema, cast.payload).ability).toBe("slash");

    combat.stopCast();
    const stop = sentFrame(sent);
    expect(stop.type).toBe("mmo.combat.StopCast");
    fromBinary(StopCastSchema, stop.payload);
  });

  it("decodes every server combat event with its tick", () => {
    const { combat } = harness();
    const events: { name: string; tick: number; detail: unknown }[] = [];
    combat.on("castStart", (e) => events.push({ name: "castStart", tick: e.tick, detail: e }));
    combat.on("castResult", (e) => events.push({ name: "castResult", tick: e.tick, detail: e }));
    combat.on("damage", (e) => events.push({ name: "damage", tick: e.tick, detail: e }));
    combat.on("heal", (e) => events.push({ name: "heal", tick: e.tick, detail: e }));
    combat.on("auraApplied", (e) => events.push({ name: "auraApplied", tick: e.tick, detail: e }));
    combat.on("death", (e) => events.push({ name: "death", tick: e.tick, detail: e }));

    const emit = (type: string, payload: Uint8Array, tick: number) => {
      const pending = combat.handle(`mmo.combat.${type}`, tick, payload);
      expect(pending).toHaveLength(1);
      expect(pending?.[0]?.tick).toBe(tick);
      for (const event of pending ?? []) event.emit();
    };

    emit(
      "CastStart",
      toBinary(
        CastStartSchema,
        create(CastStartSchema, {
          tick: 10n,
          caster: 1n,
          ability: "fireball",
          target: 2n,
          endsAt: 40n,
        }),
      ),
      10,
    );
    emit(
      "CastResult",
      toBinary(
        CastResultSchema,
        create(CastResultSchema, {
          tick: 40n,
          caster: 1n,
          ability: "fireball",
          outcome: CastOutcome.COMPLETED,
        }),
      ),
      40,
    );
    emit(
      "HealthChange",
      toBinary(
        HealthChangeSchema,
        create(HealthChangeSchema, {
          tick: 40n,
          source: 1n,
          target: 2n,
          amount: -25,
          outcome: HitOutcome.CRIT,
        }),
      ),
      40,
    );
    emit(
      "HealthChange",
      toBinary(
        HealthChangeSchema,
        create(HealthChangeSchema, {
          tick: 41n,
          source: 1n,
          target: 1n,
          amount: 7,
          outcome: HitOutcome.HIT,
        }),
      ),
      41,
    );
    emit(
      "AuraUpdate",
      toBinary(
        AuraUpdateSchema,
        create(AuraUpdateSchema, {
          tick: 42n,
          target: 2n,
          aura: "burn",
          stacks: 2,
        }),
      ),
      42,
    );
    emit(
      "Death",
      toBinary(DeathSchema, create(DeathSchema, { tick: 43n, entity: 2n, killer: 1n })),
      43,
    );

    expect(events.map((e) => e.name)).toEqual([
      "castStart",
      "castResult",
      "damage",
      "heal",
      "auraApplied",
      "death",
    ]);
    expect(events[0]?.detail).toEqual({
      tick: 10,
      caster: 1n,
      ability: "fireball",
      target: 2n,
      endsAt: 40,
    });
    expect(events[1]?.detail).toMatchObject({
      tick: 40,
      outcome: CastOutcome.COMPLETED,
    });
    expect(events[2]?.detail).toEqual({
      tick: 40,
      source: 1n,
      target: 2n,
      amount: 25,
      outcome: HitOutcome.CRIT,
    });
    expect(events[3]?.detail).toMatchObject({ amount: 7 });
    expect(events[4]?.detail).toMatchObject({ aura: "burn", stacks: 2 });
    expect(events[5]?.detail).toMatchObject({ entity: 2n, killer: 1n });
  });

  it("ignores a zero health change and malformed frames", () => {
    const { combat } = harness();
    expect(
      combat.handle(
        "mmo.combat.HealthChange",
        5,
        toBinary(HealthChangeSchema, create(HealthChangeSchema, { tick: 5n, amount: 0 })),
      ),
    ).toEqual([]);
    expect(combat.handle("mmo.combat.CastStart", 5, new Uint8Array([0xff]))).toEqual([]);
  });

  it("does not claim frames of other types", () => {
    const { combat } = harness();
    expect(combat.handle("mmo.gameplay.Ping", 0, new Uint8Array())).toBeUndefined();
    expect(combat.handle("mmo.combat.Unknown", 0, new Uint8Array())).toBeUndefined();
  });
});
