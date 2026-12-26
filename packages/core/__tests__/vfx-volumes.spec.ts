import type { InstancedBufferGeometry, Mesh, PointLight } from "three";
import { BufferAttribute, Group, PerspectiveCamera, Scene } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isComputeDriven } from "../src/compute-driven.js";
import * as vfx from "../src/vfx/index.js";
import { ashRelief } from "../src/vfx/volumes/ash-field.js";
import { WindHistory, flowMap, gust, random } from "../src/vfx/volumes/flow.js";

type Volume = InstanceType<typeof vfx.VolumeEffect>;
const alive: Volume[] = [];
const keep = <T extends Volume>(effect: T): T => {
  alive.push(effect);
  return effect;
};
afterEach(() => {
  for (const effect of alive.splice(0)) effect.dispose();
});

const flames = {
  campfire: (o = {}) => vfx.createWoodFire(o),
  candle: (o = {}) => vfx.createWickFlame(o),
  burner: (o = {}) => vfx.createGasBurner(o),
  jet: (o = {}) => vfx.createFireJet(o),
  witchfire: (o = {}) => vfx.createWitchfire(o),
  arc: (o = {}) => vfx.createWeldingArc(o),
};
const exhausts = {
  afterburner: (o = {}) => vfx.createAfterburner(o),
  methalox: (o = {}) => vfx.createMethaloxExhaust(o),
  vacuum: (o = {}) => vfx.createVacuumPlume(o),
  hall: (o = {}) => vfx.createHallThruster(o),
};
const meshOf = (effect: Volume) => effect.children.find((c) => (c as Mesh).isMesh) as Mesh;
const portsOf = (effect: Volume) => meshOf(effect).geometry as InstancedBufferGeometry;
const lightOf = (effect: Volume) =>
  effect.children.find((c) => (c as PointLight).isPointLight) as PointLight;

describe("volumetric flames", () => {
  for (const [name, make] of Object.entries({ ...flames, ...exhausts })) {
    it(`${name}: burns, dies down, reignites, seeks and releases`, () => {
      const fire = keep(make());
      expect(isComputeDriven(fire)).toBe(true);
      fire.update(2);
      expect(fire.power).toBeGreaterThan(0);
      expect(meshOf(fire).visible).toBe(true);
      expect(lightOf(fire).intensity).toBeGreaterThan(0);
      const reference = [fire.power, fire.radiance, lightOf(fire).intensity];

      fire.extinguish().update(2.05);
      expect(fire.lit).toBe(false);
      expect(fire.power).toBeGreaterThan(0);
      fire.update(4);
      expect(fire.power).toBe(0);
      expect(meshOf(fire).visible).toBe(false);
      expect(lightOf(fire).intensity).toBe(0);

      fire.ignite().update(8);
      expect(fire.power).toBeGreaterThan(0);

      fire.reset().update(2);
      expect([fire.power, fire.radiance, lightOf(fire).intensity]).toEqual(reference);

      const scene = new Scene().add(fire);
      fire.dispose();
      fire.dispose();
      expect(scene.children).toEqual([]);
      expect(fire.released).toBe(true);
      expect(() => fire.update(9).ignite().extinguish().reset()).not.toThrow();
    });
  }

  it("follows the host clock, and holds it while paused", () => {
    const fire = keep(vfx.createWoodFire());
    const tick = (seconds: number) => fire.process(undefined, undefined, true, undefined, seconds);
    tick(100);
    tick(100.5);
    expect(fire.time).toBeCloseTo(0.5);
    fire.paused = true;
    tick(110);
    expect(fire.time).toBeCloseTo(0.5);
    fire.paused = false;
    tick(110.25);
    expect(fire.time).toBeCloseTo(0.75);
  });

  it("replays the same frame from the same seed and differs with another", () => {
    const frame = (seed: number) => {
      const fire = keep(vfx.createWoodFire({ seed }));
      fire.update(1.37);
      return lightOf(fire).intensity;
    };
    expect(frame(5)).toBe(frame(5));
    expect(frame(5)).not.toBe(frame(6));
  });

  it("keeps two instances independent", () => {
    const a = keep(vfx.createWoodFire());
    const b = keep(vfx.createWoodFire());
    a.extinguish();
    a.dispose();
    b.update(3);
    expect(b.power).toBe(1);
  });

  it("applies the named overrides", () => {
    const plain = keep(vfx.createWoodFire());
    const big = keep(vfx.createWoodFire({ size: 2 }));
    const height = (effect: Volume) => portsOf(effect).getAttribute("extent").getY(0);
    expect(height(big)).toBeCloseTo(height(plain) * 2);
    expect(big.reach).toBeCloseTo(plain.reach * 2);

    const slow = keep(vfx.createWoodFire({ lifetime: 2, coldStart: true }));
    const fast = keep(vfx.createWoodFire({ coldStart: true }));
    slow.update(0.4);
    fast.update(0.2);
    expect(slow.power).toBeCloseTo(fast.power);

    const off = keep(vfx.createWoodFire({ amount: 0 }));
    expect(meshOf(off).visible).toBe(false);
    expect(keep(vfx.createWoodFire({ light: false })).light).toBeUndefined();
    const green = keep(vfx.createWoodFire({ color: 0x00ff00 }));
    expect(green.light?.color.r).toBe(0);
    expect(
      keep(vfx.createWoodFire({ palette: vfx.FIRE_PALETTES.copper })).light?.color,
    ).not.toEqual(plain.light?.color);
  });

  it("bounds its ports and leaves a running bank intact after a bad one", () => {
    const fire = keep(vfx.createWoodFire({ capacity: 3 }));
    fire.setPorts([{ position: [1, 0, 0] }, { position: [2, 0, 0] }]);
    expect(fire.portCount).toBe(2);
    expect(portsOf(fire).instanceCount).toBe(2);
    expect(() => fire.setPorts([{}, {}, {}, {}])).toThrow(/capacity of 3/u);
    expect(() => fire.setPorts([{ width: Number.NaN }])).toThrow(/port width/u);
    expect(fire.portCount).toBe(2);
    fire.setPorts([]).update(1);
    expect(meshOf(fire).visible).toBe(false);
  });

  it.each([
    [{ amount: 3 }, /amount/u],
    [{ size: 0 }, /size/u],
    [{ lifetime: -1 }, /lifetime/u],
    [{ seed: Number.NaN }, /seed/u],
    [{ wind: [1] as never }, /wind/u],
    [{ preset: "volcano" as never }, /unknown wood fire preset/u],
    [{ quality: "ultra" as never }, /unknown quality/u],
    [{ capacity: 0 }, /capacity/u],
  ])("rejects %j by name", (overrides, message) => {
    expect(() => vfx.createWoodFire(overrides)).toThrow(message);
  });

  it("keeps the shared maps for the next effect", () => {
    let freed = 0;
    for (const map of [flowMap(), ashRelief()]) map.addEventListener("dispose", () => freed++);
    const [flow, relief] = [flowMap(), ashRelief()];
    vfx.createWoodFire({ quality: "low" }).dispose();
    vfx.createPyroclasticFlow({ quality: "low" }).dispose();
    expect(freed).toBe(0);
    expect(flowMap()).toBe(flow);
    expect(ashRelief()).toBe(relief);
  });
});

describe("volumetric exhausts", () => {
  it("scales its box, keeps heat after a cut and validates its own controls", () => {
    const jet = keep(vfx.createMethaloxExhaust({ size: 0.5, pressure: 0.4 }));
    expect(meshOf(jet).scale.y).toBeCloseTo(3.8);
    expect(meshOf(jet).position.y).toBeCloseTo(1.9);
    expect(jet.residualHeat).toBe(0);
    jet.update(1).extinguish().update(1.36);
    expect(jet.residualHeat).toBeGreaterThan(0.5);
    jet.update(4);
    expect(jet.residualHeat).toBe(0);
    expect(() => jet.set({ pressure: 1.2 })).toThrow(/pressure/u);
    expect(() => vfx.createAfterburner({ groundY: Number.NaN })).toThrow(/groundY/u);
  });
});

describe("volumetric flow math", () => {
  it("is a pure function of its inputs", () => {
    const a = random(7);
    const b = random(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(gust(3, 0.5, 1)).toBe(gust(3, 0.5, 1));
  });

  it("keeps the old wind on gas that left before the change", () => {
    const wind = new WindHistory();
    wind.begin(0, 0, 0);
    wind.begin(1, 0, 0);
    wind.begin(2, 1, 0);
    wind.begin(2.25, 1, 0);
    expect(wind.over(0).x).toBe(1);
    expect(wind.over(0.5).x).toBeCloseTo(0.5);
    expect(wind.over(2).x).toBeCloseTo(0.125);
  });
});

describe("lava", () => {
  const beds = {
    flow: (o = {}) => vfx.createLavaFlow({ quality: "low", ...o }),
    pool: (o = {}) => vfx.createMagmaPool({ quality: "low", ...o }),
  };
  const heights = (effect: Volume) =>
    Array.from(meshOf(effect).geometry.getAttribute("position").array);

  for (const [name, make] of Object.entries(beds)) {
    it(`${name}: moves, freezes, replays and releases`, () => {
      const lava = keep(make());
      const still = heights(lava);
      lava.update(2);
      const moved = heights(lava);
      expect(moved).not.toEqual(still);
      expect(moved.every(Number.isFinite)).toBe(true);

      lava.extinguish(1).update(30);
      expect(lava.state.liquid).toBeLessThan(0.01);
      expect(lava.state.crust).toBeGreaterThan(0.9);
      const frozen = heights(lava);
      lava.update(31);
      expect(heights(lava)).toEqual(frozen);

      lava.reset().update(2);
      expect(heights(lava)).toEqual(moved);

      const scene = new Scene().add(lava);
      let freed = 0;
      for (const child of lava.children as Mesh[]) {
        child.geometry.addEventListener("dispose", () => freed++);
      }
      lava.dispose();
      expect(freed).toBe(2);
      expect(scene.children).toEqual([]);
    });

    it(`${name}: samples the surface that it draws`, () => {
      const lava = keep(make({ size: 2 }));
      lava.update(1.3);
      const position = meshOf(lava).geometry.getAttribute("position");
      for (let i = 500; i < position.count; i += 1777) {
        const contact = lava.sample(position.getX(i), position.getZ(i));
        expect(contact.y).toBeCloseTo(position.getY(i), 3);
      }
      const middle = lava.sample(0.8, 0);
      expect(middle.stream).toBeGreaterThan(0);
      expect(middle.heat).toBeGreaterThan(0.5);
      expect(lava.sample(24, 0).stream).toBeLessThan(0);
      expect(lava.sample(24, 0).heat).toBe(0);
      expect(() => lava.sample(Number.NaN, 0)).toThrow(/x/u);
    });
  }

  it("moves its vertices without one attribute call per vertex", () => {
    // On the owned engine each `setX` crosses into C++: 130 000 of them cost 77 ms per frame.
    for (const make of Object.values(beds)) {
      const lava = keep(make());
      const spies = (["setX", "setY", "setZ", "setW", "setXYZ", "getX", "getY"] as const).map(
        (name) => vi.spyOn(BufferAttribute.prototype, name),
      );
      lava.update(1);
      const calls = spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
      for (const spy of spies) spy.mockRestore();
      expect(calls).toBeLessThan(100);
    }
  });

  it("rejects bad options by name and keeps the running state", () => {
    expect(() => beds.flow({ heat: 2 })).toThrow(/heat/u);
    expect(() => beds.flow({ quality: "ultra" })).toThrow(/quality/u);
    const lava = keep(beds.pool());
    expect(() => lava.set({ cooling: -1 })).toThrow(/cooling/u);
    expect(() => lava.extinguish(2)).toThrow(/quench/u);
    expect(lava.lit).toBe(true);
  });
});

describe("pyroclastic flow", () => {
  it("runs down its path, shades the ground, ends and starts again", () => {
    const flow = keep(vfx.createPyroclasticFlow({ quality: "low" }));
    flow.update(2);
    const early = flow.front.clone();
    expect(flow.progress).toBeGreaterThan(0);
    flow.update(6);
    expect(flow.front.y).toBeLessThan(early.y);
    const { x, z } = flow.front;
    expect(flow.shadowAt(x, 0.5, z)).toBeGreaterThan(0.2);
    expect(flow.shadowAt(500, 0, 500)).toBe(0);
    const spot = flow.front.clone();
    flow.update(40);
    expect(flow.progress).toBe(1);
    expect(meshOf(flow).visible).toBe(false);
    flow.ignite().update(42);
    expect(meshOf(flow).visible).toBe(true);
    flow.reset().update(6);
    expect(flow.front).toEqual(spot);
  });

  it("holds its place after a cut, fades, and frees both textures", () => {
    const flow = keep(vfx.createPyroclasticFlow({ quality: "low" }));
    flow.update(3).extinguish();
    const { progress } = flow;
    flow.update(4);
    expect(flow.progress).toBe(progress);
    expect(flow.power).toBeLessThan(1);
    flow.update(6);
    expect(flow.power).toBe(0);
    flow.dispose();
    expect(flow.released).toBe(true);
  });

  it("asks the ground of the game, and rejects a bad path or ground", () => {
    let asked = 0;
    const ground = () => {
      asked++;
      return 2;
    };
    keep(vfx.createPyroclasticFlow({ quality: "low", ground })).update(3);
    expect(asked).toBeGreaterThan(0);
    expect(() => vfx.createPyroclasticFlow({ path: [[0, 0, 0]] })).toThrow(/two points/u);
    expect(() =>
      vfx.createPyroclasticFlow({
        path: [
          [0, 0, 0],
          [0, 0, 0],
        ],
      }),
    ).toThrow(/point 1 repeats/u);
    expect(() => vfx.createPyroclasticFlow({ quality: "low", ground: () => Number.NaN })).toThrow(
      /ground height/u,
    );
  });
});

describe("volumetric effects outside the view", () => {
  const watch = (z: number) => {
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.position.set(0, 5, 100);
    camera.lookAt(0, 0, z);
    return camera;
  };
  const [towards, away] = [watch(0), watch(200)];
  const play = (effect: Volume, camera: PerspectiveCamera, from: number, to: number) => {
    for (let t = from; t <= to; t++) effect.process(undefined, camera, false, undefined, t / 10);
  };
  const dense = (flow: Volume) => {
    const { x, z } = (flow as ReturnType<typeof vfx.createPyroclasticFlow>).front;
    return (flow as ReturnType<typeof vfx.createPyroclasticFlow>).shadowAt(x, 0.5, z);
  };

  for (const make of [vfx.createLavaFlow, vfx.createMagmaPool]) {
    it(`${make.name}: moves its state but not its grid, and is right when it comes into view`, () => {
      const seen = keep(make({ quality: "low" }));
      const hidden = keep(make({ quality: "low" }));
      const position = meshOf(hidden).geometry.getAttribute("position") as BufferAttribute;
      const { version } = position;
      play(seen, towards, 0, 20);
      play(hidden, away, 0, 20);
      expect(position.version).toBe(version);
      expect(hidden.time).toBe(seen.time);
      expect(hidden.radiance).toBe(seen.radiance);
      expect(hidden.upwelling).toBe(seen.upwelling);

      // Also when it is paused before it comes into view.
      hidden.paused = true;
      play(hidden, towards, 20, 20);
      const want = meshOf(seen).geometry.getAttribute("position").array;
      expect(Array.from(position.array)).toEqual(Array.from(want));
    });
  }

  it("samples current lava, and shades the ground, for a game that asks from behind", () => {
    const seen = keep(vfx.createMagmaPool({ quality: "low" }));
    const hidden = keep(vfx.createMagmaPool({ quality: "low" }));
    play(seen, towards, 0, 13);
    play(hidden, away, 0, 13);
    expect(hidden.sample(0.8, 0)).toEqual(seen.sample(0.8, 0));

    const near = keep(vfx.createPyroclasticFlow({ quality: "low" }));
    const far = keep(vfx.createPyroclasticFlow({ quality: "low" }));
    play(near, towards, 0, 50);
    play(far, away, 0, 50);
    expect(far.front).toEqual(near.front);
    expect(dense(far)).toBeGreaterThan(0.2);
    expect(dense(far)).toBe(dense(near));
  });

  it("keeps the picture current for a second view when the game asks for it", () => {
    const seen = keep(vfx.createLavaFlow({ quality: "low" }));
    const mirrored = keep(vfx.createLavaFlow({ quality: "low" }));
    mirrored.paintUnseen = true;
    play(seen, towards, 0, 13);
    play(mirrored, away, 0, 13);
    const grid = (effect: Volume) =>
      Array.from(meshOf(effect).geometry.getAttribute("position").array);
    expect(grid(mirrored)).toEqual(grid(seen));
  });

  it("culls with the camera of a rig that turned in this frame", () => {
    const flow = keep(vfx.createLavaFlow({ quality: "low" }));
    const rig = new Group();
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    rig.add(camera);
    rig.position.set(0, 5, 100);
    rig.rotation.y = Math.PI;
    rig.updateMatrixWorld(true);
    play(flow, camera, 0, 5);
    const position = meshOf(flow).geometry.getAttribute("position") as BufferAttribute;
    const { version } = position;
    rig.rotation.y = 0;
    play(flow, camera, 6, 6);
    expect(position.version).toBeGreaterThan(version);
  });

  it("does not fill the ash field of a flow that nobody sees", () => {
    let asked = 0;
    const flow = keep(vfx.createPyroclasticFlow({ quality: "low", ground: () => asked++ * 0 }));
    play(flow, away, 0, 1);
    asked = 0;
    play(flow, away, 2, 50);
    expect(asked).toBe(0);
    play(flow, towards, 51, 51);
    expect(asked).toBeGreaterThan(0);
  });
});

describe("fire spread", () => {
  const cells = (front: InstanceType<typeof vfx.FireSpread>, side: number) =>
    front.char.reduce((sum, char, i) => sum + (front.center(i)[0] * side > 1 ? char : 0), 0);

  it("runs downwind and uphill, and is the same for any frame rate", () => {
    const wind = new vfx.FireSpread({ wind: [6, 0] });
    wind.ignite(0, 0, 1);
    for (let i = 0; i < 8; i++) wind.step(0.5);
    expect(cells(wind, 1)).toBeGreaterThan(cells(wind, -1) * 1.2);

    const whole = new vfx.FireSpread({ wind: [6, 0] });
    whole.ignite(0, 0, 1);
    whole.step(4);
    expect(whole.heat).toEqual(wind.heat);

    const hill = new vfx.FireSpread({ elevation: (x) => x * 2 });
    hill.ignite(0, 0, 1);
    hill.step(4);
    expect(cells(hill, 1)).toBeGreaterThan(cells(hill, -1) * 1.2);
  });

  it("stops at a firebreak, which an ember can jump", () => {
    const fuel = (x: number) => (Math.abs(x - 3) < 1 ? 0 : 0.8);
    const right = (front: InstanceType<typeof vfx.FireSpread>) =>
      front.char.some((char, i) => char > 0 && front.center(i)[0] > 4);
    const held = new vfx.FireSpread({ fuel, wind: [6, 0] });
    held.ignite(-2, 0, 2);
    held.step(12);
    expect(right(held)).toBe(false);
    const jumped = new vfx.FireSpread({
      fuel,
      wind: [6, 0],
      emberCapacity: 24,
      emberRate: 20,
      emberRange: 6,
    });
    jumped.ignite(-2, 0, 2);
    jumped.step(12);
    expect(right(jumped)).toBe(true);
    expect(jumped.embers.length).toBeLessThanOrEqual(24);
  });

  it("burns less in the rain, and goes out when quenched", () => {
    const burn = (rain: number) => {
      const front = new vfx.FireSpread();
      front.ignite(0, 0, 2);
      front.step(5, { rain });
      return front;
    };
    const dry = burn(0);
    expect(burn(1).char.reduce((a, b) => a + b)).toBeLessThan(dry.char.reduce((a, b) => a + b) / 2);
    expect(dry.burning).toBeGreaterThan(0);
    dry.quench(0, 0, 60, 1);
    dry.extinguish().step(1);
    expect(dry.burning).toBe(0);
    dry.reset();
    expect(dry.fuel).toEqual(new vfx.FireSpread().fuel);
    expect(Math.max(...dry.char)).toBe(0);
  });

  it("rejects a bad grid, field or coordinate by name", () => {
    expect(() => new vfx.FireSpread({ columns: 0 })).toThrow(/columns/u);
    expect(() => new vfx.FireSpread({ fuel: [1, 2] })).toThrow(/fuel needs 768 values/u);
    expect(() => new vfx.FireSpread({ moisture: () => 2 })).toThrow(/moisture/u);
    expect(() => new vfx.FireSpread().step(121)).toThrow(/seconds/u);
    expect(new vfx.FireSpread().cellAt(999, 0)).toBe(-1);
  });

  it("burns again after a relight, a reset and a seek back", () => {
    const fire = keep(vfx.createSpreadingFire({ capacity: 40, quality: "low" }));
    fire.front.ignite(0, 0, 1);
    const early = fire.update(1).active;
    fire.update(6);
    const before = fire.active;
    fire.extinguish().update(7);
    expect(fire.active).toBe(0);
    fire.ignite().update(7.1);
    expect(fire.active).toBeGreaterThan(before / 2);
    fire.reset().update(1);
    expect(fire.active).toBe(early);
    fire.update(6).update(1);
    expect(fire.active).toBe(early);
    // A seek to before the cut shows the fire of that time. The cut itself holds.
    fire.extinguish().update(0.5);
    expect(fire.active).toBeGreaterThan(0);
    expect(fire.update(1.5).active).toBe(0);
  });

  it("draws the burning cells within its capacity", () => {
    const fire = keep(vfx.createSpreadingFire({ capacity: 40, quality: "low" }));
    fire.update(1);
    expect(fire.active).toBe(0);
    expect(meshOf(fire.children[0] as Volume).visible).toBe(false);
    fire.front.ignite(0, 0, 3);
    fire.update(4);
    expect(fire.active).toBeGreaterThan(3);
    expect(fire.active).toBeLessThanOrEqual(40);
    expect(fire.lights.some((light) => light.intensity > 0)).toBe(true);
    expect(fire.progress).toBeGreaterThan(0);
    fire.extinguish().update(5);
    expect(fire.active).toBe(0);
    fire.reset();
    expect(fire.progress).toBe(0);
    fire.dispose();
    expect(() => vfx.createSpreadingFire({ rate: 20 })).toThrow(/rate/u);
  });

  it("leaves the grid to the game with rate 0", () => {
    const front = new vfx.FireSpread();
    const fire = keep(vfx.createSpreadingFire({ front, rate: 0, quality: "low", light: false }));
    front.ignite(0, 0, 2);
    fire.update(3);
    expect(front.time).toBe(0);
    expect(fire.active).toBeGreaterThan(0);
    expect(fire.lights).toEqual([]);
  });
});

describe("thermal state", () => {
  it("heats, tempers and cools steel, and keeps the oxide colour", () => {
    const blade = new vfx.ThermalBody({ material: "steel" });
    blade.step(20, { power: 1 });
    expect(blade.glow).toBeGreaterThan(0.5);
    blade.step(60, { cooling: 1 });
    expect(blade.heat).toBeLessThan(0.01);
    expect(blade.temper).toBeGreaterThan(0.9);
    const cold = blade.color([0, 0, 0]);
    expect(cold[0]).toBeLessThan(vfx.sampleThermalColor("steel", 0)[0] as number);
    expect(blade.reset().temper).toBe(0);
  });

  it("burns wood to char and leaves no fuel, and crusts basalt", () => {
    const log = new vfx.ThermalBody().step(20, { power: 1 });
    expect(log.char).toBeGreaterThan(0.95);
    expect(log.fuel).toBeLessThan(0.1);
    const rock = new vfx.ThermalBody({ material: "basalt", heat: 0.95 }).step(60, { cooling: 1 });
    expect(rock.crust).toBeGreaterThan(0.9);
  });

  it("conducts heat along a strip and rejects bad input", () => {
    const strip = new vfx.ThermalStrip({ cells: 8 });
    const tip = Array.from({ length: 8 }, (_, i) => (i === 7 ? 1 : 0));
    const heat = strip.step(4, tip);
    expect(heat[7]).toBeGreaterThan(heat[5] as number);
    expect(heat[5]).toBeGreaterThan(0);
    expect(Math.max(...strip.reset().heat)).toBe(0);
    expect(() => strip.step(1, [1])).toThrow(/power needs one value or 8/u);
    expect(() => new vfx.ThermalStrip({ cells: 1 })).toThrow(/cells/u);
    expect(() => new vfx.ThermalBody({ material: "steel", fuel: 1 })).toThrow(/fuel exists only/u);
    expect(() => new vfx.ThermalBody({ material: "tin" as never })).toThrow(/thermal material/u);
    expect(() => vfx.sampleThermalColor("steel", 2)).toThrow(/heat/u);
  });
});

describe("volumetric effects under odd clocks and input", () => {
  it("keeps burning when a lit effect is lit again", () => {
    for (const make of [
      vfx.createWoodFire,
      vfx.createWickFlame,
      vfx.createAfterburner,
      vfx.createWeldingArc,
    ]) {
      const effect = keep(make({ quality: "low" })).update(5);
      const { power } = effect;
      expect(effect.ignite().update(5.001).power).toBeCloseTo(power, 1);
    }
  });

  it("seeks a spreading fire far ahead in bounded steps", () => {
    const fire = keep(vfx.createSpreadingFire({ quality: "low" }));
    fire.front.ignite(0, 0, 1);
    const steps = vi.spyOn(fire.front, "step");
    fire.update(1e9);
    expect(steps.mock.calls.length).toBeLessThanOrEqual(30);
    expect(fire.progress).toBeGreaterThan(0.9);
    // A burned-out grid rests: a further step changes no cell.
    const { heat, smoke } = fire.front;
    expect(Math.max(...heat, ...smoke)).toBe(0);
  });

  it("shows the state before a cut after a seek back", () => {
    const ash = keep(vfx.createPyroclasticFlow({ quality: "low" }));
    const flow = keep(vfx.createLavaFlow({ quality: "low" }));
    const at = ash.update(3).progress;
    const { heat, liquid } = flow.update(3).state;
    for (const effect of [ash, flow]) effect.update(5).extinguish().update(8).update(3);
    expect(ash.power).toBe(1);
    expect(ash.progress).toBeCloseTo(at, 9);
    expect(flow.state.heat).toBeCloseTo(heat, 6);
    expect(flow.state.liquid).toBeCloseTo(liquid, 6);
    expect(ash.update(9).power).toBe(0);
  });

  it("shows the ash flow as it was after a relight and a seek back", () => {
    const ash = keep(vfx.createPyroclasticFlow({ quality: "low" }));
    const at = ash.update(2).progress;
    ash.update(3).extinguish().update(8).ignite().update(9).update(2);
    expect(ash.progress).toBeCloseTo(at, 9);
    ash.reset().update(20).ignite().update(21).update(2);
    expect(ash.progress).toBeCloseTo(at, 9);
  });

  it("lets a spreading fire die down after a cut", () => {
    const fire = keep(vfx.createSpreadingFire({ quality: "low" }));
    const flames = meshOf(fire.children[0] as Volume);
    const glow = () => Math.max(...fire.lights.map((light) => light.intensity));
    fire.front.ignite(0, 0, 3);
    fire.update(4);
    const full = glow();
    fire.extinguish().update(4.2);
    expect(flames.visible).toBe(true);
    expect(glow()).toBeGreaterThan(0);
    expect(glow()).toBeLessThan(full);
    fire.update(5);
    expect(flames.visible).toBe(false);
    expect(glow()).toBe(0);
    fire.ignite().update(6);
    expect(flames.visible).toBe(true);
  });

  it("draws a fire that the game lights after a cut, and lets it die down too", () => {
    const fire = keep(vfx.createSpreadingFire({ quality: "low", rate: 0 }));
    const flames = meshOf(fire.children[0] as Volume);
    fire.update(1).extinguish();
    fire.front.ignite(0, 0, 3);
    fire.update(3);
    expect(fire.active).toBeGreaterThan(0);
    expect(flames.visible).toBe(true);
    expect(Math.max(...fire.lights.map((light) => light.intensity))).toBeGreaterThan(0);
    fire.front.extinguish();
    fire.update(3.1);
    expect(flames.visible).toBe(true);
    fire.update(4);
    expect(flames.visible).toBe(false);
  });

  it.each([0, 1])("cuts a fire that the game lit after an earlier cut, at rate %d", (rate) => {
    const front = new vfx.FireSpread({ columns: 8, rows: 8, cellSize: 1, seed: 6138 });
    front.ignite(0, 0, 2);
    const fire = keep(vfx.createSpreadingFire({ front, rate, capacity: 16, quality: "low" }));
    const flames = meshOf(fire.children[0] as Volume);
    const hot = () => front.heat.filter((value) => value > 0).length;
    fire.update(0).extinguish();
    front.ignite(2, 2, 1.5);
    fire.update(1);
    const lit = hot();
    expect(fire.active).toBeGreaterThan(0);
    fire.extinguish();
    expect(hot()).toBe(0);
    // The flames still take their own decay time, and a repeated cut does not start it again.
    fire.update(1.2);
    expect(flames.visible).toBe(true);
    fire.extinguish().update(1.6);
    expect(fire.active).toBe(0);
    expect(flames.visible).toBe(false);
    // A relight brings back what burned at the last cut.
    fire.extinguish().ignite();
    expect(hot()).toBe(lit);
    expect(fire.update(2.5).active).toBeGreaterThan(0);
    expect(flames.visible).toBe(true);
  });

  it("cuts a fire at an earlier time than its first cut", () => {
    const fire = keep(vfx.createSpreadingFire({ quality: "low" }));
    fire.front.ignite(0, 0, 3);
    fire.update(4).extinguish().update(6).update(2);
    expect(fire.active).toBeGreaterThan(0);
    expect(fire.extinguish().update(3).active).toBe(0);
    expect(fire.update(1).active).toBeGreaterThan(0);
    expect(fire.update(2.5).active).toBe(0);
  });

  it("leaves the grid of the game alone after it is released", () => {
    const front = new vfx.FireSpread({ columns: 8, rows: 8 });
    const fire = vfx.createSpreadingFire({ front, quality: "low" }).extinguish();
    fire.dispose();
    front.ignite(0, 0, 3);
    const heat = front.heat.slice();
    fire.extinguish();
    expect(front.heat).toEqual(heat);
  });

  it("replays a cut on a spreading fire after a seek back", () => {
    const fire = keep(vfx.createSpreadingFire({ quality: "low" }));
    const flames = meshOf(fire.children[0] as Volume);
    fire.front.ignite(0, 0, 3);
    const before = fire.update(2).front.heat.slice();
    fire.update(4).extinguish().update(6).update(2);
    expect(fire.front.heat).toEqual(before);
    expect(flames.visible).toBe(true);
    fire.update(4.2);
    expect(flames.visible).toBe(true);
    expect(fire.active).toBe(0);
    fire.update(6);
    expect(flames.visible).toBe(false);
  });

  it("keeps the second cut of an ash flow after a seek back", () => {
    const ash = keep(vfx.createPyroclasticFlow({ quality: "low" }));
    ash.update(3).extinguish().update(8).ignite().update(10).extinguish().update(2);
    expect(ash.update(9).power).toBeGreaterThan(0);
    const { progress } = ash.update(10);
    expect(ash.update(13).power).toBe(0);
    expect(ash.progress).toBe(progress);
  });

  it("names a palette that has no colours", () => {
    const bad = { edge: [1, 0, 0], body: [Number.NaN, 0, 0], core: [1, 1, 1], light: 0xffffff };
    for (const make of [vfx.createWoodFire, vfx.createAfterburner, vfx.createSpreadingFire]) {
      expect(() => make({ palette: {} as never })).toThrow(/palette\.edge/u);
      const effect = keep(make({ quality: "low" }));
      expect(() => effect.set({ palette: bad as never })).toThrow(/palette\.body/u);
      expect(() => effect.update(1)).not.toThrow();
    }
  });
});
