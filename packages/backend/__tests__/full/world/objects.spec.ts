import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { GAMEPLAY_CHANNEL, decodeFrame } from "../../../src/full/api/frame.js";
import { ObjectCommandSchema, ObjectStateSchema } from "../../../src/full/gen/gameplay_pb.js";
import { type ObjectState, ZoneObjects } from "../../../src/full/world/objects.js";

const TYPE = "mmo.gameplay.ObjectState";

function frame(state: ObjectState): Uint8Array {
  return toBinary(
    ObjectStateSchema,
    create(ObjectStateSchema, {
      object: state.object,
      generation: BigInt(state.generation),
      revision: BigInt(state.revision),
      profile: state.profile,
      tick: BigInt(state.tick),
    }),
  );
}

function deliver(objects: ZoneObjects, state: ObjectState): void {
  for (const event of objects.handle(TYPE, state.tick, frame(state)) ?? []) {
    event.emit();
  }
}

const gate = (generation: number, revision: number, profile: string) => ({
  object: "border_gate",
  generation,
  revision,
  profile,
  tick: 10 + revision,
});

describe("session.objects (PRD-037 AC-4)", () => {
  it("keeps the newest gate state and ignores stale or duplicate revisions", () => {
    const objects = new ZoneObjects(() => {});
    const changed: ObjectState[] = [];
    objects.on("changed", (state) => changed.push(state));
    deliver(objects, gate(5, 0, "closed_gate"));
    deliver(objects, gate(5, 2, "open_gate"));
    deliver(objects, gate(5, 1, "closed_gate")); // late
    deliver(objects, gate(5, 2, "open_gate")); // duplicate, as after a reconnect
    expect(objects.get("border_gate")).toEqual(gate(5, 2, "open_gate"));
    expect(changed.map((state) => state.revision)).toEqual([0, 2]);
    // A restarted world (newer generation) starts its revisions again.
    deliver(objects, gate(6, 0, "closed_gate"));
    expect(objects.get("border_gate")?.profile).toBe("closed_gate");
    expect(objects.handle("mmo.combat.CastStart", 1, new Uint8Array())).toBe(undefined);
  });

  it("sends a command at the known revision with a fresh command id", () => {
    const sent: Uint8Array[] = [];
    const objects = new ZoneObjects((channel, data) => {
      expect(channel).toBe(GAMEPLAY_CHANNEL);
      sent.push(data);
    });
    deliver(objects, gate(5, 3, "open_gate"));
    objects.command("border_gate", "closed_gate");
    objects.command("unknown_gate", "open_gate");
    const commands = sent.map((data) => {
      const decoded = decodeFrame(data);
      expect(decoded?.type).toBe("mmo.gameplay.ObjectCommand");
      return fromBinary(ObjectCommandSchema, decoded?.payload ?? new Uint8Array());
    });
    expect(commands.map((c) => [c.object, c.expectedRevision, c.profile])).toEqual([
      ["border_gate", 3n, "closed_gate"],
      ["unknown_gate", 0n, "open_gate"],
    ]);
    expect(commands[1]?.commandId).toBeGreaterThan(commands[0]?.commandId ?? 0n);
  });
});
