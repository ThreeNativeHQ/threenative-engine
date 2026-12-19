// PRD-089: the character directory resolves names to ids and back, so chat
// whispers, party frames, guild rosters and friend lists can show names.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Auth } from "../../src/full/auth.js";
import { Characters } from "../../src/full/characters.js";

function characters(): Characters {
  const auth = new Auth("http://api.test", {
    get: () => "login-jwt",
    set: () => {},
  });
  return new Characters("http://api.test", auth);
}

describe("Characters.lookup (PRD-089)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves ids and names through GET /characters/directory with the login JWT", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: { headers: Record<string, string> }) => {
        calls.push({
          url,
          auth: init.headers.Authorization ?? null,
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              characters: [{ id: "char-b", name: "Bob" }],
            }),
            { status: 200 },
          ),
        );
      }),
    );
    const found = await characters().lookup({
      ids: ["char-b"],
      names: ["Bob"],
    });
    expect(found).toEqual([{ id: "char-b", name: "Bob" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://api.test/characters/directory?ids=char-b&names=Bob");
    expect(calls[0]?.auth).toBe("Bearer login-jwt");
  });

  it("asks the server nothing for an empty query", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await characters().lookup({})).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
