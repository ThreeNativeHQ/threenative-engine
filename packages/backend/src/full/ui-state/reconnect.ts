// Headless reconnect state (PRD-087): connected, reconnecting {try, max} or
// failed {reason} from the session's own reconnect events. Plain TypeScript.

import { RECONNECT_MAX_ATTEMPTS } from "../reconnect.js";

export { RECONNECT_MAX_ATTEMPTS };

export interface ReconnectEvents {
  reconnecting: { attempt: number; delayMs: number };
  reconnected: { sessionId: string };
  disconnected: { reason: string | null; code?: string };
}

export type ReconnectEvent = keyof ReconnectEvents;

/** The slice of `Session` the state listens to. */
export interface ReconnectSource {
  on<E extends ReconnectEvent>(
    event: E,
    listener: (detail: ReconnectEvents[E]) => void,
  ): () => void;
}

export type ReconnectStateValue =
  | { status: "connected" }
  | { status: "reconnecting"; attempt: number; max: number }
  | { status: "failed"; reason: string; code?: string };

/**
 * `connected` → `reconnecting {try, max}` → `reconnected` or `failed {reason}`.
 *
 * @situation show a reconnect banner while a full-host session recovers
 * @requires npm i @threenative/backend
 * @example const banner = new ReconnectState();
 */
export class ReconnectState {
  private value: ReconnectStateValue = { status: "connected" };
  private readonly listeners = new Set<() => void>();
  private offs: (() => void)[] = [];

  constructor(source?: ReconnectSource) {
    if (source !== undefined) this.attach(source);
  }

  get state(): ReconnectStateValue {
    return this.value;
  }

  /** Stable `useSyncExternalStore` reader. */
  getSnapshot = (): ReconnectStateValue => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  attach(source: ReconnectSource): void {
    this.detach();
    this.offs = [
      source.on("reconnecting", (detail) => {
        this.set({
          status: "reconnecting",
          attempt: Math.min(detail.attempt, RECONNECT_MAX_ATTEMPTS),
          max: RECONNECT_MAX_ATTEMPTS,
        });
      }),
      source.on("reconnected", () => {
        this.set({ status: "connected" });
      }),
      source.on("disconnected", (detail) => {
        this.set({
          status: "failed",
          reason: detail.reason ?? "the session disconnected",
          code: detail.code,
        });
      }),
    ];
  }

  detach(): void {
    for (const off of this.offs) off();
    this.offs = [];
  }

  /** A kick or terminal server error that never reconnects (PRD-087). */
  markFailed(reason: string, code?: string): void {
    this.set({ status: "failed", reason, code });
  }

  private set(next: ReconnectStateValue): void {
    this.value = next;
    for (const listener of this.listeners) listener();
  }
}
