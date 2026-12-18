import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { decodeFrame } from "../../../src/full/api/frame.js";
import { Mail } from "../../../src/full/api/mail.js";
import { Replies } from "../../../src/full/api/replies.js";
import {
  ItemSchema,
  MailListRequestSchema,
  MailListResponseSchema,
  type Mail as MailProto,
  MailReturnRequestSchema,
  MailSchema,
  MailSendRequestSchema,
  MailTakeRequestSchema,
} from "../../../src/full/gen/inventory_pb.js";

function harness() {
  const sent: { channel: number; data: Uint8Array }[] = [];
  const replies = new Replies();
  const mail = new Mail((channel, data) => sent.push({ channel, data }), "char-1", replies);
  return { sent, mail };
}

function sentFrame(sent: { channel: number; data: Uint8Array }[]) {
  const last = sent[sent.length - 1];
  if (last === undefined) throw new Error("nothing sent");
  const frame = decodeFrame(last.data);
  if (frame === undefined) throw new Error("not a gameplay frame");
  return frame;
}

const oneMail: MailProto = create(MailSchema, {
  id: "mail-1",
  senderCharacterId: "char-2",
  recipientCharacterId: "char-1",
  subject: "hi",
  body: "here",
  items: [
    create(ItemSchema, {
      id: "i1",
      container: "mail",
      templateId: "bread",
      quantity: 2,
      version: 1n,
    }),
  ],
  expiresAtUnix: 1_700_000_000n,
});

describe("mail API (PRD-082)", () => {
  it("list() sends inventory.mail.list and resolves with the mails", async () => {
    const { sent, mail } = harness();
    const listing = mail.list();
    const frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.inventory.MailListRequest");
    expect(fromBinary(MailListRequestSchema, frame.payload).characterId).toBe("char-1");
    mail.handle(
      "mmo.inventory.MailListResponse",
      0,
      toBinary(MailListResponseSchema, create(MailListResponseSchema, { mails: [oneMail] })),
    );
    expect(await listing).toEqual([
      {
        id: "mail-1",
        senderCharacterId: "char-2",
        recipientCharacterId: "char-1",
        subject: "hi",
        body: "here",
        items: [
          {
            id: "i1",
            container: "mail",
            slot: undefined,
            templateId: "bread",
            quantity: 2,
            version: 1,
          },
        ],
        expiresAtUnix: 1_700_000_000,
        returned: false,
      },
    ]);
  });

  it("sends send, take and return frames with idempotency keys", () => {
    const { sent, mail } = harness();

    mail.send("char-2", "hi", "here", ["i1"]);
    let frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.inventory.MailSendRequest");
    const send = fromBinary(MailSendRequestSchema, frame.payload);
    expect(send).toMatchObject({
      senderCharacterId: "char-1",
      recipientCharacterId: "char-2",
      subject: "hi",
      body: "here",
      itemIds: ["i1"],
    });
    expect(send.idempotencyKey.startsWith("mail-send:")).toBe(true);

    mail.take("mail-1");
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.inventory.MailTakeRequest");
    expect(fromBinary(MailTakeRequestSchema, frame.payload)).toMatchObject({
      characterId: "char-1",
      mailId: "mail-1",
    });

    mail.return("mail-1");
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.inventory.MailReturnRequest");
    expect(fromBinary(MailReturnRequestSchema, frame.payload)).toMatchObject({
      characterId: "char-1",
      mailId: "mail-1",
    });
  });

  it("emits received for a new mail frame", () => {
    const { mail } = harness();
    const received: unknown[] = [];
    mail.on("received", (detail) => received.push(detail));
    const pending = mail.handle("mmo.inventory.Mail", 88, toBinary(MailSchema, oneMail));
    expect(pending?.map((event) => event.tick)).toEqual([88]);
    for (const event of pending ?? []) event.emit();
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      tick: 88,
      mail: { id: "mail-1", subject: "hi" },
    });
  });

  it("claims only mail frames", () => {
    const { mail } = harness();
    expect(mail.handle("mmo.inventory.InventoryEvent", 0, new Uint8Array())).toBeUndefined();
  });
});
