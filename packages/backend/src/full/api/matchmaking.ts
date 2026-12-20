// Lobby matchmaking (PRD-015): party, queue, ready check and draft calls on
// channel 3 and the server's pushes as typed events. The frames carry the
// `mmo.matchmaking` messages; the gateway adds the verified identity.

import {
  type DescMessage,
  type MessageInitShape,
  create,
  fromBinary,
  toBinary,
} from "@bufbuild/protobuf";
import {
  DraftPickSchema,
  DraftStateSchema,
  DraftUtilitiesSchema,
  LobbyChatMessageSchema,
  LobbyChatSchema,
  MatchCancelledSchema,
  MatchReadySchema,
  MatchServerSchema,
  MatchmakingErrorSchema,
  PartyAcceptSchema,
  PartyInviteSchema,
  PartyInvitedSchema,
  PartyKickSchema,
  PartyLeaveSchema,
  PartyPromoteSchema,
  PartyStateSchema,
  PresenceChangedSchema,
  PresenceState,
  QueueJoinSchema,
  QueueLeaveSchema,
  QueueStatusSchema,
  ReadyCheckSchema,
  ReadyReplySchema,
} from "../gen/matchmaking_pb.js";
import { Emitter } from "./events.js";
import { GAMEPLAY_CHANNEL, encodeFrame } from "./frame.js";

/** Lobby presence of a party mate or friend. */
export type LobbyPresence =
  | "offline"
  | "online"
  | "in_lobby"
  | "in_queue"
  | "in_draft"
  | "in_match";

const PRESENCE: Record<PresenceState, LobbyPresence> = {
  [PresenceState.OFFLINE]: "offline",
  [PresenceState.ONLINE]: "online",
  [PresenceState.IN_LOBBY]: "in_lobby",
  [PresenceState.IN_QUEUE]: "in_queue",
  [PresenceState.IN_DRAFT]: "in_draft",
  [PresenceState.IN_MATCH]: "in_match",
};

export interface LobbyPartyMember {
  userId: string;
  /** Login JWT `client_runtime`: `unity_pc`, `unity_mobile`, `tn_web` or `tn_desktop`. */
  clientRuntime: string;
}

/** The caller's party; `members` is empty after a leave or kick. */
export interface LobbyParty {
  partyId: string;
  leaderUserId: string;
  members: LobbyPartyMember[];
}

export interface QueueState {
  queued: boolean;
  mode: string;
  region: string;
  /** `touch_only`, `pc_mixed` or `crossplay`. */
  inputPool: string;
}

export interface DraftSeat {
  userId: string;
  team: number;
  hero: string;
  utilities: string[];
}

export interface DraftView {
  matchId: string;
  phase: string;
  /** The player who picks next in a pick phase; empty otherwise. */
  turnUserId: string;
  deadlineUnixMs: number;
  slots: DraftSeat[];
}

/** Lobby chat scope: the caller's party or the draft's team (PRD-065). */
export type LobbyChatScope = "party" | "draft";

export interface MatchmakingEvents {
  presence: { userId: string; state: LobbyPresence };
  party: LobbyParty;
  invited: { partyId: string; fromUserId: string };
  queue: QueueState;
  readyCheck: { matchId: string; deadlineUnixMs: number };
  /** The ready check or draft ended; `requeued` players are back at the front of the queue. */
  cancelled: { matchId: string; reason: string; requeued: boolean };
  draft: DraftView;
  /** The draft locked: `manifest` is the signed `match_manifest` JWT (PRD-016). */
  matchReady: { matchId: string; manifest: string };
  /** The match server is up (PRD-016): connect to `endpoint` with `token`, the player's match JWT. Sent again after a lobby reconnect. */
  matchServer: { matchId: string; endpoint: string; token: string };
  /** A lobby chat line, fanned out to the party (`party`) or the draft's team (`draft`) (PRD-065). */
  chat: { scope: string; fromUserId: string; text: string };
  /** A refused request: `not_eligible`, `penalized`, `not_leader`, `not_found`, `invalid`, `taken`, `not_your_turn`, `busy`, `full`, `too_long`, `rate_limited`, `blocked` or `unavailable`. */
  error: { request: string; code: string };
}

const PREFIX = "mmo.matchmaking.";

/**
 * Party, queue, ready check and draft calls of a lobby session, with the server pushes as typed events.
 *
 * @situation drive matchmaking and the hero draft from a game lobby
 * @requires npm i @threenative/backend
 * @example lobby.matchmaking.on("matchServer", ({ endpoint, token }) => join(endpoint, token));
 */
export class Matchmaking extends Emitter<MatchmakingEvents> {
  private readonly write: (channel: number, data: Uint8Array) => void;

  constructor(send: (channel: number, data: Uint8Array) => void) {
    super();
    this.write = send;
  }

  /** Invites a user; a solo player becomes the leader of a new party. */
  invite(userId: string): void {
    this.send("PartyInvite", PartyInviteSchema, { targetUserId: userId });
  }

  accept(partyId: string): void {
    this.send("PartyAccept", PartyAcceptSchema, { partyId });
  }

  leaveParty(): void {
    this.send("PartyLeave", PartyLeaveSchema, {});
  }

  /** Leader only. */
  kick(userId: string): void {
    this.send("PartyKick", PartyKickSchema, { targetUserId: userId });
  }

  /** Leader only: hands the lead to another member. */
  promote(userId: string): void {
    this.send("PartyPromote", PartyPromoteSchema, { targetUserId: userId });
  }

  /** The leader (or a solo player) queues the whole party. */
  queue(mode: string, region: string): void {
    this.send("QueueJoin", QueueJoinSchema, { mode, region });
  }

  leaveQueue(): void {
    this.send("QueueLeave", QueueLeaveSchema, {});
  }

  /** Answers the ready check; a decline locks only this player out of the queue. */
  ready(matchId: string, accept: boolean): void {
    this.send("ReadyReply", ReadyReplySchema, { matchId, accept });
  }

  /** Locks a hero on this player's pick turn. */
  pick(matchId: string, hero: string): void {
    this.send("DraftPick", DraftPickSchema, { matchId, hero });
  }

  /** Locks the utility slots (`D`, then `F`) at any time of the draft. */
  utilities(matchId: string, utilities: string[]): void {
    this.send("DraftUtilities", DraftUtilitiesSchema, { matchId, utilities });
  }

  /** Sends `text` to the caller's party or the draft's team (PRD-065). */
  say(scope: LobbyChatScope, text: string): void {
    this.send("LobbyChat", LobbyChatSchema, { scope, text });
  }

  /** Emits one pushed frame; returns false when the type is not matchmaking's. */
  handle(type: string, payload: Uint8Array): boolean {
    if (!type.startsWith(PREFIX)) return false;
    switch (type.slice(PREFIX.length)) {
      case "PresenceChanged": {
        const m = fromBinary(PresenceChangedSchema, payload);
        this.emit("presence", {
          userId: m.userId,
          state: PRESENCE[m.state] ?? "offline",
        });
        return true;
      }
      case "PartyState": {
        const m = fromBinary(PartyStateSchema, payload);
        this.emit("party", {
          partyId: m.partyId,
          leaderUserId: m.leaderUserId,
          members: m.members.map((member) => ({
            userId: member.userId,
            clientRuntime: member.clientRuntime,
          })),
        });
        return true;
      }
      case "PartyInvited": {
        const m = fromBinary(PartyInvitedSchema, payload);
        this.emit("invited", { partyId: m.partyId, fromUserId: m.fromUserId });
        return true;
      }
      case "QueueStatus": {
        const m = fromBinary(QueueStatusSchema, payload);
        this.emit("queue", {
          queued: m.queued,
          mode: m.mode,
          region: m.region,
          inputPool: m.inputPool,
        });
        return true;
      }
      case "ReadyCheck": {
        const m = fromBinary(ReadyCheckSchema, payload);
        this.emit("readyCheck", {
          matchId: m.matchId,
          deadlineUnixMs: Number(m.deadlineUnixMs),
        });
        return true;
      }
      case "MatchCancelled": {
        const m = fromBinary(MatchCancelledSchema, payload);
        this.emit("cancelled", {
          matchId: m.matchId,
          reason: m.reason,
          requeued: m.requeued,
        });
        return true;
      }
      case "DraftState": {
        const m = fromBinary(DraftStateSchema, payload);
        this.emit("draft", {
          matchId: m.matchId,
          phase: m.phase,
          turnUserId: m.turnUserId,
          deadlineUnixMs: Number(m.deadlineUnixMs),
          slots: m.slots.map((slot) => ({
            userId: slot.userId,
            team: slot.team,
            hero: slot.hero,
            utilities: slot.utilities,
          })),
        });
        return true;
      }
      case "MatchReady": {
        const m = fromBinary(MatchReadySchema, payload);
        this.emit("matchReady", { matchId: m.matchId, manifest: m.manifest });
        return true;
      }
      case "MatchServer": {
        const m = fromBinary(MatchServerSchema, payload);
        this.emit("matchServer", {
          matchId: m.matchId,
          endpoint: m.endpoint,
          token: m.token,
        });
        return true;
      }
      case "LobbyChatMessage": {
        const m = fromBinary(LobbyChatMessageSchema, payload);
        this.emit("chat", {
          scope: m.scope,
          fromUserId: m.fromUserId,
          text: m.text,
        });
        return true;
      }
      case "MatchmakingError": {
        const m = fromBinary(MatchmakingErrorSchema, payload);
        this.emit("error", { request: m.request, code: m.code });
        return true;
      }
      default:
        return false;
    }
  }

  private send<Desc extends DescMessage>(
    name: string,
    schema: Desc,
    init: MessageInitShape<Desc>,
  ): void {
    const payload = toBinary(schema, create(schema, init));
    this.write(GAMEPLAY_CHANNEL, encodeFrame(`${PREFIX}${name}`, payload));
  }
}
