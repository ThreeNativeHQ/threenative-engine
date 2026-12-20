import { describe, expect, it } from "vitest";
import { RECONNECT_MAX_DELAY_MS, reconnectDelay } from "../../src/full/reconnect.js";

describe("reconnectDelay", () => {
  it("doubles from 1 s up to the 8 s cap", () => {
    expect(reconnectDelay(1, 1)).toBe(1000);
    expect(reconnectDelay(2, 1)).toBe(2000);
    expect(reconnectDelay(3, 1)).toBe(4000);
    expect(reconnectDelay(4, 1)).toBe(8000);
    expect(reconnectDelay(10, 1)).toBe(RECONNECT_MAX_DELAY_MS);
  });

  it("jitters over the upper half of the attempt ceiling", () => {
    expect(reconnectDelay(1, 0)).toBe(500);
    expect(reconnectDelay(3, 0)).toBe(2000);
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      for (const random of [0, 0.25, 0.5, 0.75, 1]) {
        const delay = reconnectDelay(attempt, random);
        expect(delay).toBeGreaterThanOrEqual(500);
        expect(delay).toBeLessThanOrEqual(RECONNECT_MAX_DELAY_MS);
      }
    }
  });
});
