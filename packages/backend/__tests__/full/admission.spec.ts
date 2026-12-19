import { afterEach, describe, expect, it, vi } from "vitest";
import { Auth } from "../../src/full/auth.js";
import { Characters } from "../../src/full/characters.js";
import { MmoError } from "../../src/full/errors.js";
import { retryAfterDelay } from "../../src/full/reconnect.js";

// PRD-103: the join waits in the realm queue with jittered retries and can be
// cancelled; retries never come before the server's hint.

describe("retryAfterDelay", () => {
  it("jitters over [hint, 1.5 x hint] so queued clients do not retry in lockstep", () => {
    expect(retryAfterDelay(2000, 0)).toBe(2000);
    expect(retryAfterDelay(2000, 1)).toBe(3000);
    for (const hint of [0, 1000, 2500, 10_000]) {
      for (const random of [0, 0.1, 0.5, 0.9, 1]) {
        const delay = retryAfterDelay(hint, random);
        expect(delay).toBeGreaterThanOrEqual(hint);
        expect(delay).toBeLessThanOrEqual(hint * 1.5);
      }
    }
  });

  it("spreads 1000 clients with one hint over the whole window", () => {
    const delays = Array.from({ length: 1000 }, () => retryAfterDelay(1000));
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(1000);
    expect(Math.max(...delays)).toBeLessThanOrEqual(1500);
    expect(new Set(delays).size).toBeGreaterThan(100);
  });
});

type Answer = { status: number; body: unknown };

function stubFetch(answers: Answer[]) {
  const calls: { method: string; url: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: { method: string }) => {
      calls.push({ method: init.method, url });
      const answer =
        init.method === "DELETE"
          ? { status: 204, body: undefined }
          : (answers.shift() ?? { status: 500, body: {} });
      return Promise.resolve(
        new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
          status: answer.status,
        }),
      );
    }),
  );
  return calls;
}

function characters(): Characters {
  const auth = new Auth("http://api.test", {
    get: () => "login-jwt",
    set: () => {},
  });
  return new Characters("http://api.test", auth);
}

const queued = (position: number, retry_after_ms: number): Answer => ({
  status: 202,
  body: { status: "queued", position, retry_after_ms },
});

describe("Characters.joinToken in the realm queue", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("retries a queued ticket within the jitter bounds until it gets the token", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const calls = stubFetch([
      queued(2, 1000),
      queued(1, 2000),
      { status: 200, body: { token: "join-jwt" } },
    ]);
    const seen: number[] = [];
    const token = characters().joinToken("c1", {
      onQueued: (status) => seen.push(status.position),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    // Hint 1000 ms with random 0.5: the retry waits 1250 ms, not less.
    await vi.advanceTimersByTimeAsync(1249);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2500);
    await expect(token).resolves.toBe("join-jwt");
    expect(seen).toEqual([2, 1]);
    expect(calls.every((call) => call.method === "POST")).toBe(true);
  });

  it("cancels the wait: deletes the ticket and throws cancelled", async () => {
    vi.useFakeTimers();
    const calls = stubFetch([queued(0, 5000)]);
    const abort = new AbortController();
    const token = characters().joinToken("c1", { signal: abort.signal });
    const failed = expect(token).rejects.toMatchObject({ code: "cancelled" });
    await vi.advanceTimersByTimeAsync(10);
    abort.abort();
    await failed;
    await expect(token).rejects.toBeInstanceOf(MmoError);
    expect(calls.map((call) => call.method)).toEqual(["POST", "DELETE"]);
    expect(calls[1]?.url).toBe("http://api.test/characters/c1/join");
  });
});
