import { describe, expect, it } from "vitest";
import { GRENADE, Grenade, splashDamage } from "../templates/shooter/src/entities/Grenade.js";
import { fallDamage } from "../templates/shooter/src/entities/movement.js";

// Numbers are Quake III Arena's (reverse-engineer MCP cards `fall-damage-and-landing`,
// `grenade-bounce-fuse-and-arc`, `splash-damage-falloff-and-line-check`).
describe("shooter fall damage", () => {
  it("hurts by tier: none, medium 5, hard 10, and a crouched landing counts double", () => {
    expect(fallDamage(3, false)).toBe(0); // severity 9
    expect(fallDamage(6.86, false)).toBe(5); // a 2.4 m drop, severity 47
    expect(fallDamage(9.7, false)).toBe(10); // a 4.8 m drop, severity 94
    expect(fallDamage(4.6, true)).toBe(5); // severity 21 doubled to 42
    expect(fallDamage(4.6, false)).toBe(0);
  });
});

describe("shooter grenade", () => {
  it("falls off linearly to zero at the radius and is stopped by a wall", () => {
    expect(splashDamage(0, true)).toBe(100);
    expect(splashDamage(GRENADE.radius / 2, true)).toBe(50);
    expect(splashDamage(GRENADE.radius, true)).toBe(0);
    expect(splashDamage(1, false)).toBe(0);
  });

  it("arcs under gravity, bounces keeping 65 percent, and ends on the 2.5 s fuse", () => {
    const grenade = new Grenade({ x: 0, y: 1.6, z: 0 } as never, { x: 0, y: 0, z: -1 } as never);
    let bounced = 0;
    let exploded = false;
    for (let tick = 0; tick < 600 && !exploded; tick += 1) {
      exploded = grenade.step(1 / 60, []);
      bounced = grenade.bounces;
    }
    expect(exploded).toBe(true);
    expect(grenade.age).toBeGreaterThan(2.49);
    expect(grenade.age).toBeLessThan(2.52);
    expect(bounced).toBeGreaterThanOrEqual(1);
  });
});
