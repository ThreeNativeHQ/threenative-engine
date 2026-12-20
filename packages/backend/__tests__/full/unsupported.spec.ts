import { afterEach, describe, expect, it, vi } from "vitest";
import { type IBackendD1, handleBackend } from "../../src/cloudflare.js";
import { MmoError, createMmoClient } from "../../src/full.js";

// The light host is the real Worker handler: it answers every full-host route with its own
// marked 404, which the full-host client must name instead of reporting "not_found".
const lightHost = (request: Request): Promise<Response> =>
  handleBackend(request, { db: {} as IBackendD1, gameId: "game", playerId: "player" });

// The stub resolves URLs against the page origin, as a browser's fetch does for a relative apiUrl.
function connect(
  fetchHost: (request: Request) => Promise<Response>,
  apiUrl = "https://game.example/_backend/v1",
) {
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    fetchHost(new Request(new URL(url, "https://game.example/"), init)),
  );
  return createMmoClient({ apiUrl, gatewayUrl: "https://game.example/" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("full-host calls on the light host", () => {
  it("throws TN_BACKEND_UNSUPPORTED with the feature name for auth and store calls", async () => {
    const client = connect(lightHost);
    const login = client.auth.login("player@example.com", "secret-password");
    await expect(login).rejects.toBeInstanceOf(MmoError);
    await expect(login).rejects.toMatchObject({
      code: "TN_BACKEND_UNSUPPORTED",
      message: expect.stringContaining("POST /_backend/v1/login"),
    });
    await expect(client.store.listProducts()).rejects.toMatchObject({
      code: "TN_BACKEND_UNSUPPORTED",
      message: expect.stringContaining("/store/products"),
    });
  });

  it("names the feature for a same-origin relative apiUrl", async () => {
    const client = connect(lightHost, "/_backend/v1");
    const login = client.auth.login("player@example.com", "secret-password");
    await expect(login).rejects.toBeInstanceOf(MmoError);
    await expect(login).rejects.toMatchObject({
      code: "TN_BACKEND_UNSUPPORTED",
      message: expect.stringContaining("POST /_backend/v1/login"),
    });
  });

  it("keeps a full host's own 404 as not_found", async () => {
    const client = connect(async () => new Response(null, { status: 404 }));
    await expect(client.auth.login("player@example.com", "pw")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
