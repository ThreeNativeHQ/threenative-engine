// One joined character session: the live transport connection (WebTransport or
// the WebSocket fallback), its events and the reconnect loop that mints a fresh
// join JWT from the stored login JWT (PRD-080, PRD-010, PRD-011).

import type { INetworkChannel, INetworkMessage } from "@threenative/core/net";
import { Chat } from "./api/chat.js";
import { Combat } from "./api/combat.js";
import {
  CHAT_CHANNEL,
  GAMEPLAY_CHANNEL,
  type GameplayPayload,
  type PendingEvent,
  decodeFrame,
} from "./api/frame.js";
import { Game } from "./api/game.js";
import {
  EQUIP_FRAME,
  INVENTORY_PREFIX,
  Inventory,
  type InventoryItem,
  UNEQUIP_FRAME,
} from "./api/inventory.js";
import { Mail } from "./api/mail.js";
import { Replies, serviceError } from "./api/replies.js";
import { Social } from "./api/social.js";
import { Tasks } from "./api/tasks.js";
import { Trade } from "./api/trade.js";
import type { Auth } from "./auth.js";
import type { JoinWait, QueueStatus } from "./characters.js";
import { BackendFullError, transportError } from "./errors.js";
import {
  RECONNECT_MAX_ATTEMPTS,
  RECONNECT_WINDOW_MS,
  reconnectDelay,
  retryAfterDelay,
} from "./reconnect.js";
import {
  type IMmoNetworkStats,
  type MmoConnection,
  type TransportMode,
  connectTransport,
} from "./transport/select.js";
import type { CorrectedEvent, Move } from "./world/movement.js";
import { ZoneObjects } from "./world/objects.js";
import type { EntityStore } from "./world/store.js";
import { WorldClient } from "./world/world.js";

/** Wire v1 application protocol and MMO channel map (PRD-010). */
export const APPLICATION_PROTOCOL = "threenative-mmo/1";
export const MMO_CHANNELS: readonly INetworkChannel[] = [
  { id: 1, delivery: "unreliable" }, // input
  { id: 2, delivery: "unreliable" }, // snapshots
  { id: 3, delivery: "reliable-ordered" }, // actions and events
  { id: 4, delivery: "reliable-ordered" }, // chat and social
];

/** Server codes that end reconnect: the login JWT or the character is gone. */
const TERMINAL_CODES = new Set(["unauthorized", "denied", "not_found", "invalid"]);

export interface SessionEvents {
  /** A server ServiceError frame: the code the UI maps to a message. */
  error: { code: string; message: string };
  /** The reconnect loop stopped: revocation, terminal error or the retry limit. */
  disconnected: { reason: string | null; code?: string };
  /** A reconnect attempt is scheduled. */
  reconnecting: { attempt: number; delayMs: number };
  /** The reconnect waits in the realm queue (PRD-103). */
  queued: QueueStatus;
  /** A fresh connection is ready; no new login was needed. */
  reconnected: { sessionId: string };
  /**
   * The resync after a reconnect finished (PLT-02): the old session's events
   * were dropped with it, so `items` is the reloaded inventory that replaces
   * any view built from them, gaps included.
   */
  resynced: { sessionId: string; items: InventoryItem[] };
  /** A server Correction snapped the local position (PRD-081). */
  corrected: CorrectedEvent;
}

export type SessionEvent = keyof SessionEvents;

export interface SessionOptions {
  gatewayUrl: string;
  characterId: string;
  /** The first connection, already past WELCOME and BOUND. */
  connection: MmoConnection;
  /** Mints a fresh 60 s join JWT from the stored login JWT, through the realm queue. */
  mintJoinToken: (wait?: JoinWait) => Promise<string>;
  /** The transport used for reconnects; `auto` when omitted (PRD-011). */
  transport?: TransportMode;
  /** HTTP API base URL and stored login JWT for task list/claim (PRD-044). */
  apiUrl?: string;
  auth?: Auth | null;
}

// 50 polls per second: snapshots arrive at 20 Hz and a coarse poll turns the
// interpolation buffer's 100 ms into extra visible latency (PRD-081 AC-3).
const POLL_MS = 20;
/** Shared error reply for service RPCs (`proto/common.proto`). */
const SERVICE_ERROR = "mmo.common.ServiceError";

/**
 * A joined full-host world session: channels, world state and automatic reconnect.
 *
 * @situation play in a joined full-host world session that survives reconnects
 * @requires npm i @threenative/backend
 * @example const session = await client.join(characterId);
 */
export class Session {
  readonly characterId: string;
  /** Entity sync and the local character (PRD-081). */
  readonly world: WorldClient;
  /** Combat calls and tick-stamped events (PRD-082 Phase 1). */
  readonly combat: Combat;
  /** Inventory calls and `changed` deltas (PRD-082 Phase 1). */
  readonly inventory: Inventory;
  /** Trade calls and events (PRD-082 Phase 1). */
  readonly trade: Trade;
  /** Mail calls and `received` (PRD-082 Phase 1). */
  readonly mail: Mail;
  /** Game-defined messages in both directions (PRD-082 Phase 1). */
  readonly game: Game;
  /** Chat sends and `message` events on channel 4 (PRD-082 Phase 2). */
  readonly chat: Chat;
  /** Daily tasks HTTP calls and live updates (PRD-044). */
  readonly tasks: Tasks;
  /** Friends, party, guild and presence (PRD-082 Phase 2). */
  readonly social: Social;
  /** Gate commands and states (PRD-037). */
  readonly objects: ZoneObjects;

  private connection: MmoConnection;
  private readonly gatewayUrl: string;
  private readonly mintJoinToken: (wait?: JoinWait) => Promise<string>;
  /** Cancels a reconnect waiting in the realm queue. */
  private readonly abort = new AbortController();
  private readonly transport: TransportMode;
  private readonly listeners = new Map<SessionEvent, Set<(detail: unknown) => void>>();
  /** Replies to channel 3 calls (PRD-082). */
  private readonly replies = new Replies();
  private timer: ReturnType<typeof setInterval> | undefined;
  private cancelSleep: (() => void) | undefined;
  private closed = false;
  private reconnecting = false;

  constructor(options: SessionOptions) {
    this.characterId = options.characterId;
    const apiUrl = options.apiUrl ?? "";
    this.gatewayUrl = options.gatewayUrl;
    this.mintJoinToken = options.mintJoinToken;
    this.transport = options.transport ?? "auto";
    this.connection = options.connection;
    this.world = new WorldClient({
      send: (channel, data) => {
        this.connection.send(channel, data);
      },
    });
    const send = (channel: number, data: Uint8Array): void => {
      if (!this.connection.send(channel, data)) {
        throw new BackendFullError("queue_full", "the reliable send queue is full");
      }
    };
    this.combat = new Combat(send);
    this.inventory = new Inventory(send, options.characterId, this.replies);
    this.trade = new Trade(send);
    this.mail = new Mail(send, options.characterId, this.replies);
    this.game = new Game(send);
    this.chat = new Chat(send);
    this.social = new Social(send, options.characterId, this.replies);
    this.tasks = new Tasks(apiUrl, options.auth ?? null, options.characterId);
    this.objects = new ZoneObjects(send);
    this.world.on("corrected", (detail) => this.emit("corrected", detail));
    this.watch();
  }

  /** The remote entity store; `store.get(id).renderTransform(now)` per frame. */
  get store(): EntityStore {
    return this.world.store;
  }

  /** Sends the local move; the SDK coalesces it to one input per 20 Hz tick. */
  sendMove(move: Move): void {
    if (this.closed || this.reconnecting) return;
    this.world.sendMove(move);
  }

  /** Gateway session id of the live connection; changes after a reconnect. */
  get sessionId(): string {
    return this.stats.sessionId;
  }

  /** Live connection stats, including the transport in use (PRD-011). */
  get stats(): IMmoNetworkStats {
    return this.connection.getStats();
  }

  /** The live connection's transport: `webtransport` or `websocket`. */
  get connectedTransport(): "webtransport" | "websocket" {
    return this.connection.getStats().transport;
  }

  on<E extends SessionEvent>(event: E, listener: (detail: SessionEvents[E]) => void): () => void {
    const listeners = this.listeners.get(event) ?? new Set<(detail: unknown) => void>();
    listeners.add(listener as (detail: unknown) => void);
    this.listeners.set(event, listeners);
    return () => {
      listeners.delete(listener as (detail: unknown) => void);
    };
  }

  /** Closes the connection and stops reconnecting. */
  async close(): Promise<void> {
    this.closed = true;
    this.replies.fail(new BackendFullError("disconnected", "the session closed"));
    this.stopWatching();
    this.cancelSleep?.();
    this.abort.abort();
    await this.connection.close();
  }

  private emit<E extends SessionEvent>(event: E, detail: SessionEvents[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(detail);
  }

  /** A transport drop has no push event: poll the connection for it. */
  private watch(): void {
    const connection = this.connection;
    this.timer = setInterval(() => {
      if (this.closed || connection !== this.connection) return;
      const poll = connection.poll();
      const now = Date.now();
      this.deliver(poll.messages, now);
      // The drop is reported once: handle it before a due move is sent
      // on the closed connection and throws.
      if (!poll.disconnected) {
        this.world.tick(now);
        return;
      }
      this.replies.fail(new BackendFullError("disconnected", "the session disconnected"));
      this.reconnecting = true;
      this.stopWatching();
      void this.reconnect(poll.reason);
    }, POLL_MS);
  }

  /**
   * Routes one poll batch: channel 4 to chat, gameplay envelopes on channel 3
   * to the typed modules (emitted in server-tick order) and everything else to
   * the world client.
   */
  private deliver(messages: INetworkMessage[], now: number): void {
    const pending: PendingEvent[] = [];
    for (const message of messages) {
      if (message.channel === CHAT_CHANNEL) {
        this.chat.receive(message.data);
        continue;
      }
      if (message.channel === GAMEPLAY_CHANNEL) {
        const frame = decodeFrame(message.data);
        if (frame !== undefined) {
          pending.push(...this.route(frame));
          continue;
        }
      }
      this.world.receive(message.channel, message.data, now);
    }
    // Channel 3 is reliable-ordered; sorting one batch by server tick keeps
    // effects that arrive together in tick order (PRD-082).
    pending.sort((a, b) => a.tick - b.tick);
    for (const event of pending) event.emit();
  }

  /** Sends one gameplay frame to the module that owns its message; the rest is the game's. */
  private route(frame: GameplayPayload): PendingEvent[] {
    if (frame.type === SERVICE_ERROR) {
      const { error, replyType } = serviceError(frame.payload);
      this.replies.fail(error, replyType);
      // A rejected inventory call rolls its pending slot back (PRD-088 AC-5);
      // a social or chat error answers another module and leaves it alone.
      const inventoryCall =
        replyType === "" ||
        replyType.startsWith(INVENTORY_PREFIX) ||
        replyType === EQUIP_FRAME ||
        replyType === UNEQUIP_FRAME;
      if (inventoryCall) {
        this.inventory.fail({ code: error.code, message: error.message });
      }
      return [
        {
          tick: frame.tick,
          emit: () =>
            this.emit("error", {
              code: error.code,
              message: error.message,
            }),
        },
      ];
    }
    const handled =
      this.combat.handle(frame.type, frame.tick, frame.payload) ??
      this.mail.handle(frame.type, frame.tick, frame.payload) ??
      this.inventory.handle(frame.type, frame.tick, frame.payload) ??
      this.trade.handle(frame.type, frame.tick, frame.payload) ??
      this.social.handle(frame.type, frame.tick, frame.payload) ??
      this.tasks.handle(frame.type, frame.tick, frame.payload) ??
      this.objects.handle(frame.type, frame.tick, frame.payload);
    return handled ?? this.game.receive(frame);
  }

  private stopWatching(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async reconnect(reason: string | null): Promise<void> {
    const deadline = Date.now() + RECONNECT_WINDOW_MS;
    let attempt = 0;
    let retryAfterMs: number | undefined;
    let lastReason = reason ?? "connection closed";
    let lastCode: string | undefined;
    let terminal = false;
    for (;;) {
      if (attempt >= RECONNECT_MAX_ATTEMPTS) break;
      attempt += 1;
      const delayMs =
        retryAfterMs === undefined ? reconnectDelay(attempt) : retryAfterDelay(retryAfterMs);
      retryAfterMs = undefined;
      if (Date.now() + delayMs > deadline) break;
      this.emit("reconnecting", { attempt, delayMs });
      if (!(await this.sleep(delayMs))) return;
      try {
        const credential = await this.mintJoinToken({
          onQueued: (status) => this.emit("queued", status),
          signal: this.abort.signal,
        });
        const connection = await connectTransport(this.gatewayUrl, {
          applicationProtocol: APPLICATION_PROTOCOL,
          credential,
          channels: MMO_CHANNELS,
          transport: this.transport,
        }).catch((error: unknown) => {
          throw transportError(error);
        });
        if (this.closed) {
          await connection.close();
          return;
        }
        this.connection = connection;
        this.reconnecting = false;
        this.watch();
        // The world re-sends every visible Spawn to the new session.
        this.world.reset();
        const sessionId = connection.getStats().sessionId;
        this.emit("reconnected", { sessionId });
        void this.resync(sessionId);
        return;
      } catch (error) {
        if (this.closed) return;
        lastReason = error instanceof Error ? error.message : String(error);
        if (error instanceof BackendFullError) {
          lastCode = error.code;
          if (TERMINAL_CODES.has(error.code)) {
            terminal = true;
            break;
          }
          retryAfterMs = error.retryAfterMs;
        }
      }
    }
    const exhausted = attempt >= RECONNECT_MAX_ATTEMPTS && !terminal;
    const finalReason = exhausted
      ? `Reconnect failed after ${RECONNECT_MAX_ATTEMPTS} tries: ${lastReason}`
      : lastReason;
    this.emit("disconnected", { reason: finalReason, code: lastCode });
  }

  /**
   * Reloads the state the session may have missed while it was away. Only the
   * new connection is polled, so no old-session event lands after this; the
   * module listeners stay as they were, one per stream.
   */
  private async resync(sessionId: string): Promise<void> {
    try {
      const items = await this.inventory.load();
      if (this.closed || this.sessionId !== sessionId) return;
      this.emit("resynced", { sessionId, items });
    } catch (error) {
      // A newer reconnect resyncs again; otherwise report the failed reload.
      if (this.closed || this.sessionId !== sessionId) return;
      const failure =
        error instanceof BackendFullError
          ? error
          : new BackendFullError("resync_failed", String(error));
      this.emit("error", { code: failure.code, message: failure.message });
    }
  }

  /** Waits out a retry delay; returns false when `close()` interrupted it. */
  private sleep(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.cancelSleep = undefined;
        resolve(true);
      }, ms);
      this.cancelSleep = () => {
        clearTimeout(timer);
        this.cancelSleep = undefined;
        resolve(false);
      };
    });
  }
}
