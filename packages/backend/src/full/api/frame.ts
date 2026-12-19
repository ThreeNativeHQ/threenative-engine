// Channel 3 gameplay envelope (PRD-082): one typed payload per reliable frame.
// `ReliableEvents` and `Correction` keep their own raw encoding on the same
// channel (PRD-081), so the envelope carries a magic and is decoded first.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { GameplayFrameSchema } from "../gen/gameplay_pb.js";

/** Reliable channel 3: lifecycle events and gameplay messages (PRD-010). */
export const GAMEPLAY_CHANNEL = 3;
/** Reliable channel 4: chat and live social pushes (PRD-010, PRD-060). */
export const CHAT_CHANNEL = 4;

/** Separates the envelope from `ReliableEvents` and `Correction` ("MMOG"). */
export const GAMEPLAY_FRAME_MAGIC = 0x4d4d4f47;

/** One decoded gameplay frame: the payload message name, server tick and bytes. */
export interface GameplayPayload {
  /** Payload message name, for example `mmo.combat.CastStart`. */
  type: string;
  /** Server tick that produced the message; 0 from clients. */
  tick: number;
  payload: Uint8Array;
}

/** One decoded event waiting to emit; the session emits in tick order. */
export interface PendingEvent {
  tick: number;
  emit: () => void;
}

/** Encodes one gameplay frame for channel 3. */
export function encodeFrame(type: string, payload: Uint8Array, tick = 0): Uint8Array {
  return toBinary(
    GameplayFrameSchema,
    create(GameplayFrameSchema, {
      magic: GAMEPLAY_FRAME_MAGIC,
      type,
      tick: BigInt(tick),
      payload,
    }),
  );
}

/** The gameplay frame in one channel 3 payload, or `undefined` for a lifecycle frame. */
export function decodeFrame(data: Uint8Array): GameplayPayload | undefined {
  try {
    const frame = fromBinary(GameplayFrameSchema, data);
    if (frame.magic !== GAMEPLAY_FRAME_MAGIC || frame.type === "") {
      return undefined;
    }
    return {
      type: frame.type,
      tick: Number(frame.tick),
      payload: frame.payload,
    };
  } catch {
    return undefined;
  }
}
