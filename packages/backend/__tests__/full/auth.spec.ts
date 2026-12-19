import { afterEach, describe, expect, it, vi } from "vitest";
import { Auth } from "../../src/full/auth.js";

// PRD-014 re-sync: login and federated login name the client build in the
// `client_runtime` claim, which gates Ranked for unattested web clients.

function answer(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Auth client_runtime", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends client_runtime on login and keeps the token", async () => {
    const fetch = vi.fn(async () => answer({ token: "jwt" }));
    vi.stubGlobal("fetch", fetch);
    const auth = new Auth("http://api.test");
    await auth.login("a@b.test", "pw", "tn_web");
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://api.test/login");
    expect(JSON.parse(String(init.body))).toEqual({
      email: "a@b.test",
      password: "pw",
      client_runtime: "tn_web",
    });
    expect(auth.loginToken).toBe("jwt");
  });

  it("posts a federated login with the provider token", async () => {
    const fetch = vi.fn(async () => answer({ token: "fed" }));
    vi.stubGlobal("fetch", fetch);
    const auth = new Auth("http://api.test");
    await auth.loginFederated("steam", "ticket", "tn_desktop");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://api.test/login/federated");
    expect(JSON.parse(String(init.body))).toEqual({
      provider: "steam",
      token: "ticket",
      client_runtime: "tn_desktop",
    });
    expect(auth.loginToken).toBe("fed");
  });
});
