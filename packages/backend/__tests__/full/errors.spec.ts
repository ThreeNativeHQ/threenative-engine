import { describe, expect, it } from "vitest";
import { MmoError, errorFromResponse } from "../../src/full/errors.js";

describe("errorFromResponse", () => {
  it("carries the server envelope code and message", async () => {
    const response = new Response(
      JSON.stringify({ code: "name_taken", message: "name is already taken" }),
      { status: 409, headers: { "content-type": "application/json" } },
    );
    const error = await errorFromResponse(response);
    expect(error).toBeInstanceOf(MmoError);
    expect(error.code).toBe("name_taken");
    expect(error.message).toBe("name is already taken");
    expect(error.status).toBe(409);
  });

  it("falls back to the status code and honours Retry-After", async () => {
    const response = new Response("slow down", {
      status: 429,
      headers: { "retry-after": "2" },
    });
    const error = await errorFromResponse(response);
    expect(error.code).toBe("rate_limited");
    expect(error.retryAfterMs).toBe(2000);
  });
});
