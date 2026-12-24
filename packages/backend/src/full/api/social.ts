// Social (PRD-061, PRD-082): friends, party and guild calls on channel 3 and
// the live `presence`, `partyChanged` and `guildChanged` pushes. The frames
// carry the existing `mmo.social` request and reply messages.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  FriendAcceptRequestSchema,
  type FriendEntry as FriendEntryProto,
  FriendPairRequestSchema,
  FriendReplySchema,
  FriendRequestSchema,
  GuildAckSchema,
  GuildCreateRequestSchema,
  GuildDisbandRequestSchema,
  GuildGetRequestSchema,
  GuildInviteRequestSchema,
  GuildKickRequestSchema,
  GuildLeaveRequestSchema,
  type GuildMember as GuildMemberProto,
  GuildRankChangeRequestSchema,
  type GuildRank as GuildRankProto,
  type GuildView as GuildViewProto,
  GuildViewSchema,
  ListFriendsReplySchema,
  ListFriendsRequestSchema,
  PartyCreateRequestSchema,
  PartyDisbandRequestSchema,
  PartyGetRequestSchema,
  PartyJoinRequestSchema,
  PartyKickRequestSchema,
  PartyLeaderRequestSchema,
  PartyLeaveRequestSchema,
  type PartyView as PartyViewProto,
  PartyViewSchema,
  PresenceSchema,
} from "../gen/social_pb.js";
import { Emitter } from "./events.js";
import { GAMEPLAY_CHANNEL, type PendingEvent, encodeFrame } from "./frame.js";
import type { Replies } from "./replies.js";

/** One entry of the friend list. */
export interface Friend {
  characterId: string;
  /** `pending`, `accepted` or `blocked`. */
  status: string;
  online: boolean;
  /** Display name; missing when the host does not know it. */
  name?: string;
}

/** A confirmed party revision (`mmo.social.PartyView`). */
export interface Party {
  partyId: string;
  revision: number;
  leaderCharacterId: string;
  /** `party` (default) or `leader`. */
  lootRule: string;
  capacity: number;
  members: string[];
  disbanded: boolean;
}

export interface GuildRank {
  rank: number;
  name: string;
  permissions: number;
}

export interface GuildMember {
  characterId: string;
  rank: number;
  online: boolean;
}

/** A guild roster (`mmo.social.GuildView`). */
export interface Guild {
  id: string;
  realm: string;
  name: string;
  leaderCharacterId: string;
  motd: string;
  ranks: GuildRank[];
  members: GuildMember[];
}

export interface PresenceChanged {
  tick: number;
  characterId: string;
  online: boolean;
}

export interface PartyChanged {
  tick: number;
  party: Party;
}

export interface GuildChanged {
  tick: number;
  guild: Guild;
}

export interface SocialEvents {
  presence: PresenceChanged;
  partyChanged: PartyChanged;
  guildChanged: GuildChanged;
}

function friendOf(entry: FriendEntryProto): Friend {
  return {
    characterId: entry.characterId,
    status: entry.status,
    online: entry.online,
    name: entry.name || undefined,
  };
}

function partyOf(view: PartyViewProto): Party {
  return {
    partyId: view.partyId,
    revision: Number(view.revision),
    leaderCharacterId: view.leaderCharacterId,
    lootRule: view.lootRule,
    capacity: view.capacity,
    members: view.members,
    disbanded: view.disbanded,
  };
}

function rankOf(rank: GuildRankProto): GuildRank {
  return { rank: rank.rank, name: rank.name, permissions: rank.permissions };
}

function memberOf(member: GuildMemberProto): GuildMember {
  return {
    characterId: member.characterId,
    rank: member.rank,
    online: member.online,
  };
}

function guildOf(view: GuildViewProto): Guild {
  return {
    id: view.id,
    realm: view.realm,
    name: view.name,
    leaderCharacterId: view.leaderCharacterId,
    motd: view.motd,
    ranks: view.ranks.map(rankOf),
    members: view.members.map(memberOf),
  };
}

const PREFIX = "mmo.social.";

/**
 * Friends, parties, guilds and presence over a joined full-host session.
 *
 * @situation manage friends, parties and guilds through the full host
 * @requires npm i @threenative/backend
 * @example session.social.on("presence", (change) => console.log(change));
 */
export class Social extends Emitter<SocialEvents> {
  private readonly write: (channel: number, data: Uint8Array) => void;
  private readonly characterId: string;
  private readonly replies: Replies;

  constructor(
    send: (channel: number, data: Uint8Array) => void,
    characterId: string,
    replies: Replies,
  ) {
    super();
    this.write = send;
    this.characterId = characterId;
    this.replies = replies;
  }

  // --- Friends ---

  /** `social.friend.list`: friends, pending requests and blocks with presence. */
  async listFriends(): Promise<Friend[]> {
    const reply = await this.call(
      "ListFriendsRequest",
      toBinary(
        ListFriendsRequestSchema,
        create(ListFriendsRequestSchema, { characterId: this.characterId }),
      ),
      "ListFriendsReply",
    );
    return fromBinary(ListFriendsReplySchema, reply).friends.map(friendOf);
  }

  /** `social.friend.request`: asks `target` to be friends. */
  async requestFriend(target: string): Promise<void> {
    const reply = await this.call(
      "FriendRequest",
      toBinary(
        FriendRequestSchema,
        create(FriendRequestSchema, {
          characterId: this.characterId,
          friendCharacterId: target,
        }),
      ),
      "FriendReply",
    );
    fromBinary(FriendReplySchema, reply);
  }

  /** `social.friend.accept`: accepts `target`'s pending request. */
  async acceptFriend(target: string): Promise<void> {
    const reply = await this.call(
      "FriendAcceptRequest",
      toBinary(
        FriendAcceptRequestSchema,
        create(FriendAcceptRequestSchema, {
          characterId: this.characterId,
          friendCharacterId: target,
        }),
      ),
      "FriendReply",
    );
    fromBinary(FriendReplySchema, reply);
  }

  /** `social.friend.remove`: removes `target` from the friend list. */
  async removeFriend(target: string): Promise<void> {
    const reply = await this.call(
      "FriendPairRequest",
      toBinary(
        FriendPairRequestSchema,
        create(FriendPairRequestSchema, {
          characterId: this.characterId,
          friendCharacterId: target,
          block: false,
        }),
      ),
      "FriendReply",
    );
    fromBinary(FriendReplySchema, reply);
  }

  /** `social.friend.block`: blocks `target`. */
  async blockFriend(target: string): Promise<void> {
    const reply = await this.call(
      "FriendPairRequest",
      toBinary(
        FriendPairRequestSchema,
        create(FriendPairRequestSchema, {
          characterId: this.characterId,
          friendCharacterId: target,
          block: true,
        }),
      ),
      "FriendReply",
    );
    fromBinary(FriendReplySchema, reply);
  }

  // --- Party ---

  /** `social.party.create`: starts a party with this character as leader. */
  async createParty(lootRule = "", capacity = 0): Promise<Party> {
    const reply = await this.call(
      "PartyCreateRequest",
      toBinary(
        PartyCreateRequestSchema,
        create(PartyCreateRequestSchema, {
          characterId: this.characterId,
          lootRule,
          capacity,
        }),
      ),
      "PartyView",
    );
    return partyOf(fromBinary(PartyViewSchema, reply));
  }

  /** `social.party.join`: joins `partyId`. */
  async joinParty(partyId: string): Promise<Party> {
    const reply = await this.call(
      "PartyJoinRequest",
      toBinary(
        PartyJoinRequestSchema,
        create(PartyJoinRequestSchema, {
          characterId: this.characterId,
          partyId,
        }),
      ),
      "PartyView",
    );
    return partyOf(fromBinary(PartyViewSchema, reply));
  }

  /** `social.party.leave`: leaves the current party. */
  async leaveParty(): Promise<Party> {
    const reply = await this.call(
      "PartyLeaveRequest",
      toBinary(
        PartyLeaveRequestSchema,
        create(PartyLeaveRequestSchema, { characterId: this.characterId }),
      ),
      "PartyView",
    );
    return partyOf(fromBinary(PartyViewSchema, reply));
  }

  /** `social.party.kick`: the leader removes `target`. */
  async kickFromParty(target: string): Promise<Party> {
    const reply = await this.call(
      "PartyKickRequest",
      toBinary(
        PartyKickRequestSchema,
        create(PartyKickRequestSchema, {
          characterId: this.characterId,
          targetCharacterId: target,
        }),
      ),
      "PartyView",
    );
    return partyOf(fromBinary(PartyViewSchema, reply));
  }

  /** `social.party.set_leader`: passes leadership to `target`. */
  async setPartyLeader(target: string): Promise<Party> {
    const reply = await this.call(
      "PartyLeaderRequest",
      toBinary(
        PartyLeaderRequestSchema,
        create(PartyLeaderRequestSchema, {
          characterId: this.characterId,
          targetCharacterId: target,
        }),
      ),
      "PartyView",
    );
    return partyOf(fromBinary(PartyViewSchema, reply));
  }

  /** `social.party.disband`: the leader ends the party. */
  async disbandParty(): Promise<Party> {
    const reply = await this.call(
      "PartyDisbandRequest",
      toBinary(
        PartyDisbandRequestSchema,
        create(PartyDisbandRequestSchema, { characterId: this.characterId }),
      ),
      "PartyView",
    );
    return partyOf(fromBinary(PartyViewSchema, reply));
  }

  /** `social.party.get`: the confirmed party of this character. */
  async getParty(): Promise<Party> {
    const reply = await this.call(
      "PartyGetRequest",
      toBinary(
        PartyGetRequestSchema,
        create(PartyGetRequestSchema, { characterId: this.characterId }),
      ),
      "PartyView",
    );
    return partyOf(fromBinary(PartyViewSchema, reply));
  }

  // --- Guild ---

  /** `social.guild.create`: this character creates a guild in `realm`. */
  async createGuild(name: string, realm: string, motd = ""): Promise<Guild> {
    const reply = await this.call(
      "GuildCreateRequest",
      toBinary(
        GuildCreateRequestSchema,
        create(GuildCreateRequestSchema, {
          leaderCharacterId: this.characterId,
          name,
          realm,
          motd,
        }),
      ),
      "GuildView",
    );
    return guildOf(fromBinary(GuildViewSchema, reply));
  }

  /** `social.guild.get`: the guild of this character. */
  async getGuild(): Promise<Guild> {
    const reply = await this.call(
      "GuildGetRequest",
      toBinary(
        GuildGetRequestSchema,
        create(GuildGetRequestSchema, { characterId: this.characterId }),
      ),
      "GuildView",
    );
    return guildOf(fromBinary(GuildViewSchema, reply));
  }

  /** `social.guild.invite`: invites `target` to `guildId`. */
  inviteToGuild(guildId: string, target: string): Promise<Guild> {
    return this.guildCall(
      "GuildInviteRequest",
      toBinary(
        GuildInviteRequestSchema,
        create(GuildInviteRequestSchema, {
          guildId,
          actorCharacterId: this.characterId,
          targetCharacterId: target,
        }),
      ),
    );
  }

  /** `social.guild.kick`: removes `target` from `guildId`. */
  kickFromGuild(guildId: string, target: string): Promise<Guild> {
    return this.guildCall(
      "GuildKickRequest",
      toBinary(
        GuildKickRequestSchema,
        create(GuildKickRequestSchema, {
          guildId,
          actorCharacterId: this.characterId,
          targetCharacterId: target,
        }),
      ),
    );
  }

  /** `social.guild.promote`: raises `target`'s rank in `guildId`. */
  promoteInGuild(guildId: string, target: string): Promise<Guild> {
    return this.guildCall(
      "GuildPromote",
      toBinary(
        GuildRankChangeRequestSchema,
        create(GuildRankChangeRequestSchema, {
          guildId,
          actorCharacterId: this.characterId,
          targetCharacterId: target,
        }),
      ),
    );
  }

  /** `social.guild.demote`: lowers `target`'s rank in `guildId`. */
  demoteInGuild(guildId: string, target: string): Promise<Guild> {
    return this.guildCall(
      "GuildDemote",
      toBinary(
        GuildRankChangeRequestSchema,
        create(GuildRankChangeRequestSchema, {
          guildId,
          actorCharacterId: this.characterId,
          targetCharacterId: target,
        }),
      ),
    );
  }

  /** `social.guild.leave`: this character leaves `guildId`. */
  async leaveGuild(guildId: string): Promise<void> {
    const reply = await this.call(
      "GuildLeaveRequest",
      toBinary(
        GuildLeaveRequestSchema,
        create(GuildLeaveRequestSchema, {
          guildId,
          characterId: this.characterId,
        }),
      ),
      "GuildAck",
    );
    fromBinary(GuildAckSchema, reply);
  }

  /** `social.guild.disband`: the leader ends `guildId`. */
  async disbandGuild(guildId: string): Promise<void> {
    const reply = await this.call(
      "GuildDisbandRequest",
      toBinary(
        GuildDisbandRequestSchema,
        create(GuildDisbandRequestSchema, {
          guildId,
          actorCharacterId: this.characterId,
        }),
      ),
      "GuildAck",
    );
    fromBinary(GuildAckSchema, reply);
  }

  /** Decodes one social frame; `undefined` when it is not social. */
  handle(type: string, frameTick: number, payload: Uint8Array): PendingEvent[] | undefined {
    if (!type.startsWith(PREFIX)) return undefined;
    try {
      switch (type.slice(PREFIX.length)) {
        case "Presence": {
          const message = fromBinary(PresenceSchema, payload);
          const detail: PresenceChanged = {
            tick: frameTick,
            characterId: message.characterId,
            online: message.online,
          };
          return [{ tick: frameTick, emit: () => this.emit("presence", detail) }];
        }
        case "PartyView": {
          this.replies.settle(type, payload);
          const detail: PartyChanged = {
            tick: frameTick,
            party: partyOf(fromBinary(PartyViewSchema, payload)),
          };
          return [
            {
              tick: frameTick,
              emit: () => this.emit("partyChanged", detail),
            },
          ];
        }
        case "GuildView": {
          this.replies.settle(type, payload);
          const detail: GuildChanged = {
            tick: frameTick,
            guild: guildOf(fromBinary(GuildViewSchema, payload)),
          };
          return [
            {
              tick: frameTick,
              emit: () => this.emit("guildChanged", detail),
            },
          ];
        }
        default:
          this.replies.settle(type, payload);
          return [];
      }
    } catch {
      return [];
    }
  }

  private async guildCall(message: string, payload: Uint8Array): Promise<Guild> {
    const reply = await this.call(message, payload, "GuildView");
    return guildOf(fromBinary(GuildViewSchema, reply));
  }

  private call(message: string, payload: Uint8Array, reply: string): Promise<Uint8Array> {
    return this.replies.expect(`${PREFIX}${reply}`, () =>
      this.write(GAMEPLAY_CHANNEL, encodeFrame(`${PREFIX}${message}`, payload)),
    );
  }
}
