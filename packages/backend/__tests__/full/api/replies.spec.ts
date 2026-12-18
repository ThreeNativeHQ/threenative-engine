// Replies (PRD-082): a ServiceError names the reply type it answers, so only
// that call is rejected; without the field (an older server) every call in
// flight is rejected.

import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { Replies, serviceError } from "../../../src/full/api/replies.js";
import { ServiceErrorSchema } from "../../../src/full/gen/common_pb.js";

function serviceErrorFrame(code: string, message: string, replyType: string) {
  return toBinary(ServiceErrorSchema, create(ServiceErrorSchema, { code, message, replyType }));
}

/** Settles either way, so a failed expectation never leaves an unhandled rejection. */
function outcome(promise: Promise<Uint8Array>): Promise<unknown> {
  return promise.then(
    (payload) => payload,
    (error: unknown) => error,
  );
}

describe("Replies (PRD-082)", () => {
  it("rejects only the call a ServiceError names; another call still resolves", async () => {
    const replies = new Replies();
    const mail = outcome(replies.expect("mmo.inventory.MailListResponse"));
    const friends = outcome(replies.expect("mmo.social.ListFriendsReply"));
    const failed = serviceError(
      serviceErrorFrame("denied", "not in a party", "mmo.social.ListFriendsReply"),
    );
    replies.fail(failed.error, failed.replyType);
    expect(await friends).toMatchObject({ code: "denied" });

    // The mail list waiter is untouched and still resolves with its reply.
    expect(replies.settle("mmo.inventory.MailListResponse", new Uint8Array([7]))).toBe(true);
    expect(await mail).toEqual(new Uint8Array([7]));
  });

  it("rejects every call in flight when the server sent no reply type", async () => {
    const replies = new Replies();
    const mail = outcome(replies.expect("mmo.inventory.MailListResponse"));
    const party = outcome(replies.expect("mmo.social.PartyView"));
    const failed = serviceError(serviceErrorFrame("denied", "nope", ""));
    replies.fail(failed.error, failed.replyType);
    expect(await mail).toMatchObject({ code: "denied" });
    expect(await party).toMatchObject({ code: "denied" });
  });
});
