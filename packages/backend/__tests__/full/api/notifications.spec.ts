import { afterEach, describe, expect, it, vi } from "vitest";
import { Notifications } from "../../../src/full/api/notifications.js";
import { Auth } from "../../../src/full/auth.js";

interface Call {
  url: string;
  method: string;
  authorization: string | null;
  body: unknown;
}

function storage(token = "login-jwt"): {
  get(): string | null;
  set(token: string | null): void;
} {
  let stored: string | null = token;
  return {
    get: () => stored,
    set: (next) => {
      stored = next;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("notifications API (PRD-062)", () => {
  it("registers and removes devices with the login JWT", async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string, init: RequestInit = {}) => {
        const body = init.body === undefined ? undefined : JSON.parse(String(init.body));
        const headers = (init.headers ?? {}) as Record<string, string>;
        calls.push({
          url: input,
          method: init.method ?? "GET",
          authorization: headers.Authorization ?? null,
          body,
        });
        if ((init.method ?? "GET") === "POST") {
          return new Response(
            JSON.stringify({
              id: "dev-1",
              platform: "web_push",
              subscription: "subscription-1",
              user_agent: "Firefox",
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(null, { status: 204 });
      }),
    );
    const notifications = new Notifications(
      "http://api.test",
      new Auth("http://api.test", storage()),
    );

    const device = await notifications.registerDevice({
      platform: "web_push",
      subscription: "subscription-1",
      userAgent: "Firefox",
    });
    expect(device).toEqual({
      id: "dev-1",
      platform: "web_push",
      subscription: "subscription-1",
      userAgent: "Firefox",
    });
    expect(calls[0]).toEqual({
      url: "http://api.test/notifications/devices",
      method: "POST",
      authorization: "Bearer login-jwt",
      body: {
        platform: "web_push",
        subscription: "subscription-1",
        user_agent: "Firefox",
      },
    });

    await notifications.removeDevice("dev-1");
    expect(calls[1]).toEqual({
      url: "http://api.test/notifications/devices/dev-1",
      method: "DELETE",
      authorization: "Bearer login-jwt",
      body: undefined,
    });
  });

  it("reads and updates preferences with snake_case wire fields", async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string, init: RequestInit = {}) => {
        const body = init.body === undefined ? undefined : JSON.parse(String(init.body));
        const headers = (init.headers ?? {}) as Record<string, string>;
        calls.push({
          url: input,
          method: init.method ?? "GET",
          authorization: headers.Authorization ?? null,
          body,
        });
        const saved =
          (init.method ?? "GET") === "PUT"
            ? body
            : {
                email_enabled: true,
                push_enabled: true,
                categories: {
                  economy: true,
                  social: true,
                  daily_tasks: true,
                  system: true,
                },
                quiet_hours_start: null,
                quiet_hours_end: null,
                timezone: "UTC",
              };
        return new Response(JSON.stringify(saved), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const notifications = new Notifications(
      "http://api.test",
      new Auth("http://api.test", storage()),
    );

    const defaults = await notifications.getPreferences();
    expect(defaults).toEqual({
      emailEnabled: true,
      pushEnabled: true,
      categories: {
        economy: true,
        social: true,
        dailyTasks: true,
        system: true,
      },
      quietHoursStart: null,
      quietHoursEnd: null,
      timezone: "UTC",
    });
    expect(calls[0]).toEqual({
      url: "http://api.test/notifications/preferences",
      method: "GET",
      authorization: "Bearer login-jwt",
      body: undefined,
    });

    const updated = await notifications.updatePreferences({
      emailEnabled: false,
      pushEnabled: true,
      categories: {
        economy: true,
        social: false,
        dailyTasks: true,
        system: true,
      },
      quietHoursStart: 22,
      quietHoursEnd: 7,
      timezone: "UTC",
    });
    expect(updated.emailEnabled).toBe(false);
    expect(updated.categories.social).toBe(false);
    expect(calls[1]).toEqual({
      url: "http://api.test/notifications/preferences",
      method: "PUT",
      authorization: "Bearer login-jwt",
      body: {
        email_enabled: false,
        push_enabled: true,
        categories: {
          economy: true,
          social: false,
          daily_tasks: true,
          system: true,
        },
        quiet_hours_start: 22,
        quiet_hours_end: 7,
        timezone: "UTC",
      },
    });
  });
});
