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
  BalancesChangedSchema,
  DraftPickSchema,
  DraftStateSchema,
  DraftUtilitiesSchema,
  JoinMatchSchema,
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
  PickLockSchema,
  PickStateSchema,
  PresenceChangedSchema,
  PresenceState,
  QueueJoinSchema,
  QueueLeaveSchema,
  QueueStatusSchema,
  QuickPlaySchema,
  ReadyCheckSchema,
  ReadyReplySchema,
  RoomCreateSchema,
  RoomJoinSchema,
  RoomKickSchema,
  RoomLeaveSchema,
  RoomSetSettingsSchema,
  RoomSetTeamSchema,
  RoomStartSchema,
  RoomStateSchema,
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
  /** Display name; missing until the lobby knows it. */
  name?: string;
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

/** One member's locked values in a picks flow, by the key of the phase. */
export interface PickSeat {
  userId: string;
  team: number;
  picks: Record<string, string[]>;
}

/** A picks flow of the game's content, after every change. */
export interface PickView {
  matchId: string;
  phase: string;
  /** The player who picks next in a turns phase; empty otherwise. */
  turnUserId: string;
  deadlineUnixMs: number;
  slots: PickSeat[];
}

export interface RoomSeat {
  userId: string;
  name: string;
  clientRuntime: string;
  team: number;
  online: boolean;
}

/** A private room; `code` is empty after a leave or kick. */
export interface RoomView {
  code: string;
  hostUserId: string;
  mode: string;
  region: string;
  /** JSON object that merges over the settings of the mode. */
  settingsJson: string;
  members: RoomSeat[];
  /** From the start until the server knows that the match ended. */
  inMatch: boolean;
}

/** One way to reach a match server, by the lane name of `MATCH_PORTS`. */
export interface MatchEndpoint {
  lane: string;
  endpoint: string;
}

/** Lobby chat scope: the caller's party or the draft's team (PRD-065). */
export type LobbyChatScope = "party" | "draft";

export interface MatchmakingEvents {
  presence: { userId: string; state: LobbyPresence };
  party: LobbyParty;
  invited: { partyId: string; fromUserId: string; fromName?: string };
  queue: QueueState;
  readyCheck: { matchId: string; deadlineUnixMs: number };
  /** The ready check or draft ended; `requeued` players are back at the front of the queue. */
  cancelled: { matchId: string; reason: string; requeued: boolean };
  draft: DraftView;
  /** The picks flow of the match changed. */
  picks: PickView;
  /** The caller's private room changed. */
  room: RoomView;
  /** A settled match changed these balances; the amounts are the new totals. Best effort: `profile.get()` is the truth. */
  balances: { matchId: string; balances: Record<string, number> };
  /** The draft locked: `manifest` is the signed `match_manifest` JWT (PRD-016). */
  matchReady: { matchId: string; manifest: string };
  /** The match server is up (PRD-016): connect to `endpoint` with `token`, the player's match JWT. Sent again after a lobby reconnect. */
  matchServer: {
    matchId: string;
    endpoint: string;
    token: string;
    /** Every lane of the server; missing from an older host. */
    endpoints?: MatchEndpoint[];
  };
  /** A lobby chat line, fanned out to the party (`party`) or the draft's team (`draft`) (PRD-065). */
  chat: { scope: string; fromUserId: string; text: string; fromName?: string };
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

  /** Joins the fullest running open match of the mode, or starts a new one. */
  quickPlay(mode: string, region: string): void {
    this.send("QuickPlay", QuickPlaySchema, { mode, region });
  }

  /** Joins one running open match, from `client.matches.list()` or a join link. */
  joinMatch(matchId: string): void {
    this.send("JoinMatch", JoinMatchSchema, { matchId });
  }

  createRoom(mode: string, region: string): void {
    this.send("RoomCreate", RoomCreateSchema, { mode, region });
  }

  joinRoom(code: string): void {
    this.send("RoomJoin", RoomJoinSchema, { code });
  }

  leaveRoom(): void {
    this.send("RoomLeave", RoomLeaveSchema, {});
  }

  /** Changes the caller's team; the host can name another member. */
  setRoomTeam(team: number, userId = ""): void {
    this.send("RoomSetTeam", RoomSetTeamSchema, { team, targetUserId: userId });
  }

  /** Host only. */
  setRoomSettings(settings: object): void {
    this.send("RoomSetSettings", RoomSetSettingsSchema, { json: JSON.stringify(settings) });
  }

  /** Host only. */
  kickFromRoom(userId: string): void {
    this.send("RoomKick", RoomKickSchema, { target: userId });
  }

  /** Host only; again after a match for the rematch. */
  startRoom(): void {
    this.send("RoomStart", RoomStartSchema, {});
  }

  /** Locks the caller's values for one phase of a picks flow. */
  lockPick(matchId: string, phase: string, values: string[]): void {
    this.send("PickLock", PickLockSchema, { matchId, phase, values });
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
            name: member.name || undefined,
          })),
        });
        return true;
      }
      case "PartyInvited": {
        const m = fromBinary(PartyInvitedSchema, payload);
        this.emit("invited", {
          partyId: m.partyId,
          fromUserId: m.fromUserId,
          fromName: m.fromName || undefined,
        });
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
      case "PickState": {
        const m = fromBinary(PickStateSchema, payload);
        this.emit("picks", {
          matchId: m.matchId,
          phase: m.phase,
          turnUserId: m.turnUserId,
          deadlineUnixMs: Number(m.deadlineUnixMs),
          slots: m.slots.map((slot) => ({
            userId: slot.userId,
            team: slot.team,
            picks: Object.fromEntries(slot.picks.map((pick) => [pick.key, pick.values])),
          })),
        });
        return true;
      }
      case "RoomState": {
        const m = fromBinary(RoomStateSchema, payload);
        this.emit("room", {
          code: m.code,
          hostUserId: m.host,
          mode: m.mode,
          region: m.region,
          settingsJson: m.settingsJson,
          members: m.members.map((member) => ({
            userId: member.userId,
            name: member.name,
            clientRuntime: member.clientRuntime,
            team: member.team,
            online: member.online,
          })),
          inMatch: m.inMatch,
        });
        return true;
      }
      case "BalancesChanged": {
        const m = fromBinary(BalancesChangedSchema, payload);
        this.emit("balances", {
          matchId: m.matchId,
          balances: Object.fromEntries(
            Object.entries(m.balances).map(([id, amount]) => [id, Number(amount)]),
          ),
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
          endpoints:
            m.endpoints.length === 0
              ? undefined
              : m.endpoints.map(({ lane, endpoint }) => ({ lane, endpoint })),
        });
        return true;
      }
      case "LobbyChatMessage": {
        const m = fromBinary(LobbyChatMessageSchema, payload);
        this.emit("chat", {
          scope: m.scope,
          fromUserId: m.fromUserId,
          text: m.text,
          fromName: m.fromName || undefined,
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
