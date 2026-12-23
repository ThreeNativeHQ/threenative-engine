import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { GAMEPLAY_CHANNEL, decodeFrame } from "../../../src/full/api/frame.js";
import { Matchmaking, type MatchmakingEvents } from "../../../src/full/api/matchmaking.js";
import {
  DraftPickSchema,
  DraftStateSchema,
  DraftUtilitiesSchema,
  LobbyChatMessageSchema,
  LobbyChatSchema,
  MatchReadySchema,
  MatchServerSchema,
  MatchmakingErrorSchema,
  PartyInviteSchema,
  PresenceChangedSchema,
  PresenceState,
  QueueJoinSchema,
  QueueStatusSchema,
  ReadyReplySchema,
} from "../../../src/full/gen/matchmaking_pb.js";

function harness() {
  const sent: { channel: number; data: Uint8Array }[] = [];
  const matchmaking = new Matchmaking((channel, data) => sent.push({ channel, data }));
  const last = () => {
    const message = sent[sent.length - 1];
    const frame = message && decodeFrame(message.data);
    if (frame === undefined) throw new Error("no gameplay frame sent");
    expect(message?.channel).toBe(GAMEPLAY_CHANNEL);
    return frame;
  };
  return { matchmaking, last };
}

describe("lobby.matchmaking (PRD-015)", () => {
  it("sends party, queue, ready and draft requests as mmo.matchmaking frames", () => {
    const { matchmaking, last } = harness();

    matchmaking.invite("user-2");
    let frame = last();
    expect(frame.type).toBe("mmo.matchmaking.PartyInvite");
    expect(fromBinary(PartyInviteSchema, frame.payload).targetUserId).toBe("user-2");

    matchmaking.queue("blitz_3v3_ranked", "eu");
    frame = last();
    expect(frame.type).toBe("mmo.matchmaking.QueueJoin");
    expect(fromBinary(QueueJoinSchema, frame.payload)).toMatchObject({
      mode: "blitz_3v3_ranked",
      region: "eu",
    });

    matchmaking.ready("m1", false);
    frame = last();
    expect(fromBinary(ReadyReplySchema, frame.payload)).toMatchObject({
      matchId: "m1",
      accept: false,
    });

    matchmaking.pick("m1", "rox");
    expect(fromBinary(DraftPickSchema, last().payload).hero).toBe("rox");

    matchmaking.utilities("m1", ["emp_burst", "scanner_pulse"]);
    expect(fromBinary(DraftUtilitiesSchema, last().payload).utilities).toEqual([
      "emp_burst",
      "scanner_pulse",
    ]);

    matchmaking.say("draft", "glhf");
    frame = last();
    expect(frame.type).toBe("mmo.matchmaking.LobbyChat");
    expect(fromBinary(LobbyChatSchema, frame.payload)).toMatchObject({
      scope: "draft",
      text: "glhf",
    });
  });

  it("emits presence, queue, draft, matchReady, matchServer and error pushes", () => {
    const { matchmaking } = harness();
    const seen: Partial<MatchmakingEvents> = {};
    matchmaking.on("presence", (e) => {
      seen.presence = e;
    });
    matchmaking.on("queue", (e) => {
      seen.queue = e;
    });
    matchmaking.on("draft", (e) => {
      seen.draft = e;
    });
    matchmaking.on("matchReady", (e) => {
      seen.matchReady = e;
    });
    matchmaking.on("matchServer", (e) => {
      seen.matchServer = e;
    });
    matchmaking.on("chat", (e) => {
      seen.chat = e;
    });
    matchmaking.on("error", (e) => {
      seen.error = e;
    });
    const push = (name: string, payload: Uint8Array) =>
      matchmaking.handle(`mmo.matchmaking.${name}`, payload);

    expect(
      push(
        "PresenceChanged",
        toBinary(
          PresenceChangedSchema,
          create(PresenceChangedSchema, {
            userId: "u1",
            state: PresenceState.IN_QUEUE,
          }),
        ),
      ),
    ).toBe(true);
    expect(seen.presence).toEqual({ userId: "u1", state: "in_queue" });

    push(
      "QueueStatus",
      toBinary(
        QueueStatusSchema,
        create(QueueStatusSchema, {
          queued: true,
          mode: "blitz_3v3_ranked",
          region: "eu",
          inputPool: "pc_mixed",
        }),
      ),
    );
    expect(seen.queue?.inputPool).toBe("pc_mixed");

    push(
      "DraftState",
      toBinary(
        DraftStateSchema,
        create(DraftStateSchema, {
          matchId: "m1",
          phase: "hero_pick",
          turnUserId: "u1",
          deadlineUnixMs: 1_700_000_000_000n,
          slots: [{ userId: "u1", team: 0, hero: "", utilities: [] }],
        }),
      ),
    );
    expect(seen.draft).toMatchObject({
      phase: "hero_pick",
      turnUserId: "u1",
      deadlineUnixMs: 1_700_000_000_000,
    });

    push(
      "MatchReady",
      toBinary(MatchReadySchema, create(MatchReadySchema, { matchId: "m1", manifest: "jwt" })),
    );
    expect(seen.matchReady).toEqual({ matchId: "m1", manifest: "jwt" });

    push(
      "MatchServer",
      toBinary(
        MatchServerSchema,
        create(MatchServerSchema, {
          matchId: "m1",
          endpoint: "127.0.0.1:7777",
          token: "match-jwt",
        }),
      ),
    );
    expect(seen.matchServer).toEqual({
      matchId: "m1",
      endpoint: "127.0.0.1:7777",
      token: "match-jwt",
    });

    push(
      "LobbyChatMessage",
      toBinary(
        LobbyChatMessageSchema,
        create(LobbyChatMessageSchema, {
          scope: "party",
          fromUserId: "u2",
          text: "ready up",
        }),
      ),
    );
    expect(seen.chat).toEqual({
      scope: "party",
      fromUserId: "u2",
      text: "ready up",
    });

    push(
      "MatchmakingError",
      toBinary(
        MatchmakingErrorSchema,
        create(MatchmakingErrorSchema, {
          request: "QueueJoin",
          code: "not_eligible",
        }),
      ),
    );
    expect(seen.error).toEqual({ request: "QueueJoin", code: "not_eligible" });

    expect(matchmaking.handle("mmo.social.Presence", new Uint8Array())).toBe(false);
  });
});
