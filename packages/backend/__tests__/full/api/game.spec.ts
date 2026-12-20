import { describe, expect, it } from "vitest";
import { GAMEPLAY_CHANNEL, decodeFrame } from "../../../src/full/api/frame.js";
import { Game } from "../../../src/full/api/game.js";

describe("session.game (PRD-082 AC-4)", () => {
  it("sends the game's bytes under its own type on channel 3", () => {
    const sent: { channel: number; data: Uint8Array }[] = [];
    const game = new Game((channel, data) => sent.push({ channel, data }));
    game.send("game.RespawnRequest", new Uint8Array([9, 8, 7]));
    const last = sent[0];
    expect(last?.channel).toBe(GAMEPLAY_CHANNEL);
    const frame = last === undefined ? undefined : decodeFrame(last.data);
    expect(frame?.type).toBe("game.RespawnRequest");
    expect(frame?.tick).toBe(0);
    expect([...(frame?.payload ?? [])]).toEqual([9, 8, 7]);
  });

  it("delivers game-defined frames to the listener of that type", () => {
    const game = new Game(() => {});
    const received: unknown[] = [];
    const off = game.on("game.RespawnReply", (message) => received.push(message));
    const pending = game.receive({
      type: "game.RespawnReply",
      tick: 12,
      payload: new Uint8Array([1, 2]),
    });
    expect(pending.map((event) => event.tick)).toEqual([12]);
    for (const event of pending) event.emit();
    expect(received).toEqual([
      { type: "game.RespawnReply", tick: 12, payload: new Uint8Array([1, 2]) },
    ]);
    off();
    expect(game.on("game.RespawnReply", () => {})).toBeTypeOf("function");
  });
});
