// Mail (PRD-051, PRD-082): inbox, send, take and return, and the `received`
// event when a new mail arrives.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  MailListRequestSchema,
  MailListResponseSchema,
  type Mail as MailProto,
  MailReturnRequestSchema,
  MailSchema,
  MailSendRequestSchema,
  MailTakeRequestSchema,
} from "../gen/inventory_pb.js";
import { Emitter } from "./events.js";
import { GAMEPLAY_CHANNEL, type PendingEvent, encodeFrame } from "./frame.js";
import { type InventoryItem, toInventoryItem } from "./inventory.js";
import type { Replies } from "./replies.js";

/** One mail with its attached items (`mmo.inventory.Mail`). */
export interface MailMessage {
  id: string;
  senderCharacterId: string;
  recipientCharacterId: string;
  subject: string;
  body: string;
  items: InventoryItem[];
  /** Unix seconds when it expires and goes back to the sender. */
  expiresAtUnix: number;
  /** True once it expired and returned to the sender. */
  returned: boolean;
}

export interface MailReceived {
  /** Server tick the mail was delivered on. */
  tick: number;
  mail: MailMessage;
}

export interface MailEvents {
  received: MailReceived;
}

function mailOf(mail: MailProto): MailMessage {
  return {
    id: mail.id,
    senderCharacterId: mail.senderCharacterId,
    recipientCharacterId: mail.recipientCharacterId,
    subject: mail.subject,
    body: mail.body,
    items: mail.items.map(toInventoryItem),
    expiresAtUnix: Number(mail.expiresAtUnix),
    returned: mail.returned,
  };
}

const PREFIX = "mmo.inventory.Mail";

function operationKey(op: string): string {
  return `${op}:${globalThis.crypto.randomUUID()}`;
}

/**
 * In-game mail over a joined full-host session: send, read and receive.
 *
 * @situation send and read in-game mail with attachments on the full host
 * @requires npm i @threenative/backend
 * @example session.mail.on("received", (mail) => console.log(mail));
 */
export class Mail extends Emitter<MailEvents> {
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

  /** `inventory.mail.list`: every mail addressed to this character. */
  async list(): Promise<MailMessage[]> {
    const reply = this.replies.expect(`${PREFIX}ListResponse`, () =>
      this.writeFrame(
        `${PREFIX}ListRequest`,
        toBinary(
          MailListRequestSchema,
          create(MailListRequestSchema, { characterId: this.characterId }),
        ),
      ),
    );
    const response = fromBinary(MailListResponseSchema, await reply);
    return response.mails.map(mailOf);
  }

  /** Sends a mail with whole bag items attached. */
  send(recipientCharacterId: string, subject: string, body: string, itemIds: string[] = []): void {
    this.writeFrame(
      `${PREFIX}SendRequest`,
      toBinary(
        MailSendRequestSchema,
        create(MailSendRequestSchema, {
          idempotencyKey: operationKey("mail-send"),
          senderCharacterId: this.characterId,
          recipientCharacterId,
          subject,
          body,
          itemIds,
        }),
      ),
    );
  }

  /** Takes the attachments of `mailId` into the bag. */
  take(mailId: string): void {
    this.writeFrame(
      `${PREFIX}TakeRequest`,
      toBinary(
        MailTakeRequestSchema,
        create(MailTakeRequestSchema, {
          idempotencyKey: operationKey("mail-take"),
          characterId: this.characterId,
          mailId,
        }),
      ),
    );
  }

  /** Returns `mailId` to its sender. */
  return(mailId: string): void {
    this.writeFrame(
      `${PREFIX}ReturnRequest`,
      toBinary(
        MailReturnRequestSchema,
        create(MailReturnRequestSchema, {
          idempotencyKey: operationKey("mail-return"),
          characterId: this.characterId,
          mailId,
        }),
      ),
    );
  }

  /** Decodes one mail frame; `undefined` when it is not mail. */
  handle(type: string, frameTick: number, payload: Uint8Array): PendingEvent[] | undefined {
    if (!type.startsWith(PREFIX)) return undefined;
    try {
      switch (type.slice(PREFIX.length)) {
        case "ListResponse": {
          this.replies.settle(type, payload);
          return [];
        }
        case "": {
          // `mmo.inventory.Mail`: one new mail for this character.
          const detail: MailReceived = {
            tick: frameTick,
            mail: mailOf(fromBinary(MailSchema, payload)),
          };
          return [{ tick: frameTick, emit: () => this.emit("received", detail) }];
        }
        default:
          return [];
      }
    } catch {
      return [];
    }
  }

  private writeFrame(type: string, payload: Uint8Array): void {
    this.write(GAMEPLAY_CHANNEL, encodeFrame(type, payload));
  }
}
