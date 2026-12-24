// Replies to channel 3 calls (PRD-082): a frame type resolves the oldest
// waiting call of that type. A `ServiceError` rejects the oldest call of the
// reply type it names, or every call in flight when it names none (an older
// server); a reconnect rejects every call because the old session is gone.

import { fromBinary } from "@bufbuild/protobuf";
import { BackendFullError } from "../errors.js";
import { ServiceErrorSchema } from "../gen/common_pb.js";

/** How long one channel 3 call waits for its reply frame. */
export const REPLY_TIMEOUT_MS = 5_000;

interface Waiter {
  resolve: (payload: Uint8Array) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class Replies {
  private readonly waiting = new Map<string, Waiter[]>();

  /** Registers the reply expectation for `type` before the call is sent. */
  expect(type: string, send?: () => void): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      let waiter: Waiter | undefined;
      const timer = setTimeout(() => {
        if (waiter !== undefined) this.remove(type, waiter);
        reject(new BackendFullError("timeout", `no ${type} reply within ${REPLY_TIMEOUT_MS} ms`));
      }, REPLY_TIMEOUT_MS);
      waiter = { resolve, reject, timer };
      const queue = this.waiting.get(type) ?? [];
      queue.push(waiter);
      this.waiting.set(type, queue);
      try {
        send?.();
      } catch (error) {
        clearTimeout(timer);
        this.remove(type, waiter);
        reject(error);
      }
    });
  }

  /** Resolves the oldest waiting call for `type`; false when nobody waits. */
  settle(type: string, payload: Uint8Array): boolean {
    const queue = this.waiting.get(type);
    const waiter = queue?.shift();
    if (waiter === undefined) return false;
    clearTimeout(waiter.timer);
    waiter.resolve(payload);
    return true;
  }

  /**
   * Rejects the oldest waiting call for `type`; every call in flight when
   * `type` is empty (an older server's error, or a reconnect).
   */
  fail(error: BackendFullError, type = ""): void {
    if (type !== "") {
      const waiter = this.waiting.get(type)?.shift();
      if (waiter === undefined) return;
      clearTimeout(waiter.timer);
      waiter.reject(error);
      return;
    }
    for (const queue of this.waiting.values()) {
      for (const waiter of queue) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
    }
    this.waiting.clear();
  }

  private remove(type: string, waiter: Waiter): void {
    const queue = this.waiting.get(type);
    if (queue === undefined) return;
    const index = queue.indexOf(waiter);
    if (index >= 0) queue.splice(index, 1);
  }
}

/** One decoded `mmo.common.ServiceError` frame. */
export interface ServiceErrorFrame {
  /** The server code and message as the SDK's `BackendFullError`. */
  error: BackendFullError;
  /** Reply frame type the error answers; empty from an older server. */
  replyType: string;
}

/** Decodes a `mmo.common.ServiceError` frame. */
export function serviceError(payload: Uint8Array): ServiceErrorFrame {
  try {
    const envelope = fromBinary(ServiceErrorSchema, payload);
    return {
      error: new BackendFullError(envelope.code, envelope.message),
      replyType: envelope.replyType,
    };
  } catch {
    return {
      error: new BackendFullError("internal", "unreadable ServiceError"),
      replyType: "",
    };
  }
}
