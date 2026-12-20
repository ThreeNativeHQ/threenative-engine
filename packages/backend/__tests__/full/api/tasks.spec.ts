import { create, toBinary } from "@bufbuild/protobuf";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeFrame } from "../../../src/full/api/frame.js";
import { Tasks } from "../../../src/full/api/tasks.js";
import { Auth } from "../../../src/full/auth.js";
import { TaskUpdatedEventSchema, TaskViewSchema } from "../../../src/full/gen/tasks_pb.js";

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

const taskJson = {
  task_id: "daily_kill_training_dummy",
  cadence: "daily",
  period_key: "2026-12-15",
  progress: 1,
  target: 1,
  completed: true,
  claimed: false,
  claim_started: false,
  rewards: [{ template_id: "health_potion", qty: 1 }],
};

describe("tasks API (PRD-044 AC-4)", () => {
  it("lists and claims through HTTP with the login JWT", async () => {
    const calls: { url: string; method: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string, init: RequestInit = {}) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        calls.push({
          url: input,
          method: init.method ?? "GET",
          auth: headers.Authorization ?? null,
        });
        const body =
          (init.method ?? "GET") === "GET"
            ? {
                daily_period: "2026-12-15",
                weekly_period: "2026-W51",
                tasks: [taskJson],
              }
            : { ...taskJson, claim_started: true };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const tasks = new Tasks("http://api.test", new Auth("http://api.test", storage()), "char-1");
    const list = await tasks.list();
    expect(list.dailyPeriod).toBe("2026-12-15");
    expect(list.tasks[0]?.taskId).toBe("daily_kill_training_dummy");
    expect(list.tasks[0]?.rewards).toEqual([{ templateId: "health_potion", qty: 1 }]);
    const claimed = await tasks.claim("daily_kill_training_dummy", list.dailyPeriod);
    expect(claimed.claimStarted).toBe(true);
    expect(calls).toEqual([
      {
        url: "http://api.test/tasks/characters/char-1",
        method: "GET",
        auth: "Bearer login-jwt",
      },
      {
        url: "http://api.test/tasks/characters/char-1/daily_kill_training_dummy/claim?period_key=2026-12-15",
        method: "POST",
        auth: "Bearer login-jwt",
      },
    ]);
  });

  it("decodes mmo.tasks.TaskUpdated channel 3 frames as updated events", () => {
    const tasks = new Tasks("http://api.test", null, "char-1");
    const updated: string[] = [];
    tasks.on("updated", (event) => {
      updated.push(`${event.task.progress}/${event.task.target}`);
    });
    const payload = toBinary(
      TaskUpdatedEventSchema,
      create(TaskUpdatedEventSchema, {
        characterId: "char-1",
        task: create(TaskViewSchema, {
          taskId: "daily_kill_training_dummy",
          cadence: "daily",
          periodKey: "2026-12-15",
          progress: 1,
          target: 1,
          completed: true,
          claimed: true,
          claimStarted: true,
          rewards: [{ templateId: "health_potion", qty: 1 }],
        }),
      }),
    );
    const frame = encodeFrame("mmo.tasks.TaskUpdated", payload);
    expect(frame).toBeInstanceOf(Uint8Array);
    const pending = tasks.handle("mmo.tasks.TaskUpdated", 7, payload) ?? [];
    for (const event of pending) event.emit();
    expect(updated).toEqual(["1/1"]);
    expect(tasks.handle("mmo.inventory.Delta", 0, payload)).toBeUndefined();
  });
});
