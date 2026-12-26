import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { decodeFrame } from "../../../src/full/api/frame.js";
import { Replies } from "../../../src/full/api/replies.js";
import { Social } from "../../../src/full/api/social.js";
import {
  FriendPairRequestSchema,
  FriendReplySchema,
  FriendRequestSchema,
  GuildAckSchema,
  GuildCreateRequestSchema,
  GuildViewSchema,
  ListFriendsReplySchema,
  ListFriendsRequestSchema,
  PartyCreateRequestSchema,
  PartyViewSchema,
  PresenceSchema,
} from "../../../src/full/gen/social_pb.js";

function harness() {
  const sent: { channel: number; data: Uint8Array }[] = [];
  const replies = new Replies();
  const social = new Social((channel, data) => sent.push({ channel, data }), "char-1", replies);
  return { sent, social };
}

function sentFrame(sent: { channel: number; data: Uint8Array }[]) {
  const last = sent[sent.length - 1];
  if (last === undefined) throw new Error("nothing sent");
  const frame = decodeFrame(last.data);
  if (frame === undefined) throw new Error("not a gameplay frame");
  return frame;
}

const partyView = create(PartyViewSchema, {
  partyId: "party-1",
  revision: 2n,
  leaderCharacterId: "char-1",
  lootRule: "party",
  capacity: 5,
  members: ["char-1", "char-2"],
});

describe("social API (PRD-082)", () => {
  it("listFriends and requestFriend use the existing social messages", async () => {
    const { sent, social } = harness();
    const listing = social.listFriends();
    const request = sentFrame(sent);
    expect(request.type).toBe("mmo.social.ListFriendsRequest");
    expect(fromBinary(ListFriendsRequestSchema, request.payload).characterId).toBe("char-1");
    social.handle(
      "mmo.social.ListFriendsReply",
      0,
      toBinary(
        ListFriendsReplySchema,
        create(ListFriendsReplySchema, {
          friends: [
            {
              $typeName: "mmo.social.FriendEntry",
              characterId: "char-2",
              status: "accepted",
              online: true,
              name: "",
            },
          ],
        }),
      ),
    );
    expect(await listing).toEqual([{ characterId: "char-2", status: "accepted", online: true }]);

    const requestFriend = social.requestFriend("char-2");
    const friendRequest = sentFrame(sent);
    expect(friendRequest.type).toBe("mmo.social.FriendRequest");
    expect(fromBinary(FriendRequestSchema, friendRequest.payload)).toMatchObject({
      characterId: "char-1",
      friendCharacterId: "char-2",
    });
    social.handle(
      "mmo.social.FriendReply",
      0,
      toBinary(FriendReplySchema, create(FriendReplySchema)),
    );
    await requestFriend;
  });

  it("createParty resolves the PartyView and emits partyChanged", async () => {
    const { sent, social } = harness();
    const changed: unknown[] = [];
    social.on("partyChanged", (detail) => changed.push(detail));
    const creating = social.createParty("leader", 3);
    const frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.social.PartyCreateRequest");
    expect(fromBinary(PartyCreateRequestSchema, frame.payload)).toMatchObject({
      characterId: "char-1",
      lootRule: "leader",
      capacity: 3,
    });
    const pending = social.handle("mmo.social.PartyView", 20, toBinary(PartyViewSchema, partyView));
    for (const event of pending ?? []) event.emit();
    expect(await creating).toEqual({
      partyId: "party-1",
      revision: 2,
      leaderCharacterId: "char-1",
      lootRule: "party",
      capacity: 5,
      members: ["char-1", "char-2"],
      disbanded: false,
    });
    expect(changed).toHaveLength(1);
  });

  it("emits presence and guildChanged and resolves guild calls", async () => {
    const { sent, social } = harness();
    const presence: unknown[] = [];
    const guilds: unknown[] = [];
    social.on("presence", (detail) => presence.push(detail));
    social.on("guildChanged", (detail) => guilds.push(detail));

    const pending = social.handle(
      "mmo.social.Presence",
      31,
      toBinary(PresenceSchema, create(PresenceSchema, { characterId: "char-2", online: true })),
    );
    for (const event of pending ?? []) event.emit();
    expect(presence).toEqual([{ tick: 31, characterId: "char-2", online: true }]);

    const creating = social.createGuild("Guild", "starter", "hi");
    const frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.social.GuildCreateRequest");
    expect(fromBinary(GuildCreateRequestSchema, frame.payload)).toMatchObject({
      leaderCharacterId: "char-1",
      name: "Guild",
      realm: "starter",
      motd: "hi",
    });
    const view = create(GuildViewSchema, {
      id: "guild-1",
      realm: "starter",
      name: "Guild",
      leaderCharacterId: "char-1",
      motd: "hi",
      ranks: [
        {
          $typeName: "mmo.social.GuildRank",
          rank: 0,
          name: "Leader",
          permissions: 15,
        },
      ],
      members: [
        {
          $typeName: "mmo.social.GuildMember",
          characterId: "char-1",
          rank: 0,
          online: true,
        },
      ],
    });
    const guildPending = social.handle("mmo.social.GuildView", 32, toBinary(GuildViewSchema, view));
    for (const event of guildPending ?? []) event.emit();
    const guild = await creating;
    expect(guild).toEqual({
      id: "guild-1",
      realm: "starter",
      name: "Guild",
      leaderCharacterId: "char-1",
      motd: "hi",
      ranks: [{ rank: 0, name: "Leader", permissions: 15 }],
      members: [{ characterId: "char-1", rank: 0, online: true }],
    });
    expect(guilds).toHaveLength(1);

    const leaving = social.leaveGuild("guild-1");
    const leave = sentFrame(sent);
    expect(leave.type).toBe("mmo.social.GuildLeaveRequest");
    social.handle("mmo.social.GuildAck", 0, toBinary(GuildAckSchema, create(GuildAckSchema)));
    await leaving;
  });

  it("claims only social frames", () => {
    const { social } = harness();
    expect(social.handle("mmo.combat.Death", 0, new Uint8Array())).toBeUndefined();
    expect(social.handle("mmo.social.Unknown", 0, new Uint8Array())).toEqual([]);
  });

  it("separates friend remove from block on the wire (PRD-089)", async () => {
    const { sent, social } = harness();
    const removing = social.removeFriend("char-2");
    const remove = sentFrame(sent);
    expect(remove.type).toBe("mmo.social.FriendPairRequest");
    expect(fromBinary(FriendPairRequestSchema, remove.payload)).toMatchObject({
      characterId: "char-1",
      friendCharacterId: "char-2",
      block: false,
    });
    social.handle(
      "mmo.social.FriendReply",
      0,
      toBinary(FriendReplySchema, create(FriendReplySchema)),
    );
    await removing;

    const blocking = social.blockFriend("char-2");
    const block = sentFrame(sent);
    expect(block.type).toBe("mmo.social.FriendPairRequest");
    expect(fromBinary(FriendPairRequestSchema, block.payload)).toMatchObject({
      characterId: "char-1",
      friendCharacterId: "char-2",
      block: true,
    });
    social.handle(
      "mmo.social.FriendReply",
      0,
      toBinary(FriendReplySchema, create(FriendReplySchema)),
    );
    await blocking;
  });
});
