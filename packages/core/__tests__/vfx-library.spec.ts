import { readFileSync, readdirSync } from "node:fs";
import {
  type BufferAttribute,
  type BufferGeometry,
  type EventDispatcher,
  type InstancedBufferGeometry,
  type InstancedMesh,
  Material,
  type Mesh,
  NoBlending,
  NormalBlending,
  Object3D,
  PerspectiveCamera,
  type Texture,
  Vector3,
} from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as library from "../src/vfx/library/index.js";

interface ILedgerRow {
  readonly id: string;
  readonly status: "integrated" | "excluded";
  readonly factory?: string;
  readonly source?: string;
  readonly reason?: string;
  readonly detail?: string;
  readonly loops?: boolean;
}
const ledger = JSON.parse(
  readFileSync(
    new URL("../../../scripts/fixtures/vfx-library-107-effects.json", import.meta.url),
    "utf8",
  ),
) as { readonly count: number; readonly effects: readonly ILedgerRow[] };
const integrated = ledger.effects.filter((row) => row.status === "integrated");

type Effect = library.LibraryEffect;
type Factory = (overrides?: Record<string, unknown>) => Effect;
const factories = library as unknown as Record<string, Factory>;
const make = (row: ILedgerRow, overrides?: Record<string, unknown>): Effect =>
  (factories[row.factory ?? ""] as Factory)(overrides);

/** The effects that paint a texture on a 2D canvas need one that accepts every call. */
function stubCanvas(): void {
  const context: unknown = new Proxy(() => context, {
    get: (_, key) =>
      key === "data" ? new Uint8ClampedArray(4) : key === Symbol.toPrimitive ? () => 0 : context,
    set: () => true,
    apply: () => context,
  });
  vi.stubGlobal("document", {
    createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => context }),
  });
}
beforeAll(stubCanvas);

function each(effect: Effect, visit: (mesh: Mesh, material: Material) => void): void {
  effect.traverse((object) => {
    const mesh = object as Mesh;
    if (mesh.material === undefined) return;
    for (const one of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      visit(mesh, one);
  });
}

function finite(effect: Effect): string | undefined {
  let found: string | undefined;
  effect.traverse((object) => {
    if (!object.matrix.elements.every(Number.isFinite)) found ??= `${object.name} matrix`;
    const { geometry } = object as Partial<Mesh>;
    for (const [name, attribute] of Object.entries(geometry?.attributes ?? {}))
      if (!(attribute as BufferAttribute).array.every((v) => Number.isFinite(v)))
        found ??= `${object.name} ${name}`;
  });
  return found;
}

type Disposable = EventDispatcher<{ dispose: object }>;
/** Collects the GPU resources that the effect draws with now. */
function watchOf(effect: Effect, seen: Set<Disposable>): void {
  each(effect, (mesh, material) => {
    seen.add(mesh.geometry as BufferGeometry);
    seen.add(material);
    const { uniforms = {} } = material as { uniforms?: Record<string, { value: unknown }> };
    for (const { value } of Object.values(uniforms))
      if ((value as Texture | null)?.isTexture === true) seen.add(value as Texture);
  });
}

interface IShaderText {
  readonly fragmentShader: string;
  readonly vertexShader: string;
  readonly defines: Readonly<Record<string, unknown>>;
}

function hash(array: ArrayLike<number>): number {
  // Plain loops and no copy of a float array: the heaviest effect hashes millions of numbers per run.
  const floats = array instanceof Float32Array ? array : new Float32Array(array);
  const bits = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
  let sum = 0;
  for (let i = 0; i < bits.length; i++) sum = (Math.imul(sum, 31) + (bits[i] as number)) | 0;
  return sum;
}

/** A digest of what the effect hands to the GPU, to compare two moments. */
function state(effect: Effect): string {
  const parts: string[] = [];
  effect.updateMatrixWorld(true);
  effect.traverse((object) => {
    parts.push(object.visible ? "1" : "0", object.matrixWorld.elements.join());
    const { geometry, count, instanceMatrix } = object as Partial<InstancedMesh>;
    parts.push(String(count), String((geometry as InstancedBufferGeometry)?.instanceCount));
    parts.push(String(object.frustumCulled));
    const { start = 0, count: drawn = 0 } = geometry?.drawRange ?? {};
    parts.push(`${start} ${drawn}`);
    for (const attribute of [...Object.values(geometry?.attributes ?? {}), instanceMatrix]) {
      if (attribute === undefined) continue;
      parts.push(String(hash((attribute as BufferAttribute).array)));
    }
  });
  each(effect, (_, material) => {
    const { uniforms } = material as { uniforms?: Record<string, { value: unknown }> };
    for (const { value } of Object.values(uniforms ?? {}))
      if (typeof value === "number") parts.push(value.toFixed(6));
      else if (value !== null && typeof value === "object" && "toArray" in value)
        parts.push(String((value as Vector3).toArray()));
      else if ((value as Texture | null)?.isTexture === true) {
        const { data } = (value as Texture).image as { data?: ArrayLike<number> };
        if (data !== undefined) parts.push(String(hash(data)));
      } else if (Array.isArray(value) || ArrayBuffer.isView(value))
        parts.push(JSON.stringify(value));
      else if (typeof value === "boolean") parts.push(String(value));
    const { fragmentShader = "", vertexShader = "", defines } = material as Partial<IShaderText>;
    parts.push(JSON.stringify(defines), String(fragmentShader.length + vertexShader.length));
  });
  return parts.join("|");
}

describe("the 107 donor effects", () => {
  it("each have one row, and every integrated row has its factory", () => {
    expect(ledger.count).toBe(107);
    expect(new Set(ledger.effects.map((row) => row.id)).size).toBe(107);
    const made = Object.keys(library).filter((name) => name.startsWith("create"));
    expect(integrated.map((row) => row.factory).sort()).toEqual(made.sort());
    for (const row of ledger.effects)
      if (row.status === "excluded") expect(row.detail?.length, row.id).toBeGreaterThan(20);
  });

  it("keep the licence beside the vendored code, and no vendored file is unused", () => {
    const vendor = new URL("../vendor/spell-effects/", import.meta.url);
    expect(readFileSync(new URL("LICENSE", vendor), "utf8")).toContain("MIT License");
    const index = readFileSync(new URL("index.js", vendor), "utf8");
    for (const file of readdirSync(vendor))
      if (file.endsWith(".js") && file !== "index.js") expect(index).toContain(`"./${file}"`);
  });
});

describe.each(integrated.map((row) => [row.id, row] as const))("%s", (_, row) => {
  it("plays, stays finite, builds every shader, and gives back all that it made", () => {
    const effect = make(row);
    const camera = new PerspectiveCamera();
    camera.position.set(4, 4, 8);
    const first = state(effect);
    const seen = new Set<Disposable>();
    for (const seconds of [0.2, 0.6, 1.2, 2.5]) {
      effect.update(seconds);
      effect.process(undefined, camera, false, undefined, seconds);
      expect(finite(effect), `${seconds} s`).toBeUndefined();
      watchOf(effect, seen);
    }
    if (row.id !== "weapon-smear" && row.id !== "spatial-smear")
      expect(state(effect), "it moves").not.toBe(first);
    const kinds = new Map<Material, boolean>();
    each(effect, (mesh, material) => {
      if (!("isShaderMaterial" in material)) {
        // A node material never calls this hook, so its patch would be lost without a word.
        expect(material.onBeforeCompile, mesh.name).toBe(Material.prototype.onBeforeCompile);
        return;
      }
      expect((material as { colorNode?: unknown }).colorNode, mesh.name).toBeTruthy();
      const instanced = "isInstancedMesh" in mesh;
      expect(kinds.get(material) ?? instanced, `${mesh.name}: the program of its kind`).toBe(
        instanced,
      );
      kinds.set(material, instanced);
      if (![NoBlending, NormalBlending].includes(material.blending as never))
        expect(material.transparent, `${mesh.name}: draws after the floor`).toBe(true);
      const { attributes, instanceCount = 1 } = mesh.geometry as InstancedBufferGeometry;
      if (!instanced) expect(instanceCount, mesh.name).toBeLessThan(Number.POSITIVE_INFINITY);
      if (attributes.pointPosition !== undefined)
        expect([...(attributes.position as BufferAttribute).array], "point corners").toEqual([
          -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
        ]);
    });
    const release = (one: Effect): Set<object> => {
      const kept = new Set<object>(seen);
      for (const item of seen) item.addEventListener("dispose", () => kept.delete(item));
      one.dispose();
      return kept;
    };
    // A module may keep a cache for its next effect. The cache must not grow.
    const cached = release(effect);
    seen.clear();
    const again = make(row).update(1.2);
    watchOf(again, seen);
    const kept = release(again);
    const leaked = [...kept].filter((item) => !cached.has(item));
    expect(leaked.map((item) => item.constructor.name)).toEqual([]);
    expect(effect.released).toBe(true);
    expect(() => effect.update(3).reset().dispose()).not.toThrow();
  });

  it("repeats with the same seed, and seeks back", () => {
    const one = make(row, { seed: 11 }).update(1);
    const two = make(row, { seed: 11 }).update(1);
    expect(state(two)).toBe(state(one));
    one.update(1.7).update(1);
    expect(one.time).toBe(1);
    expect(finite(one)).toBeUndefined();
    one.dispose();
    two.dispose();
  });

  it("ends", () => {
    const effect = make(row);
    if (row.loops === true) effect.update(1).extinguish();
    effect.update(60);
    expect(effect.finished).toBe(true);
    expect(effect.reset().finished).toBe(false);
    effect.dispose();
  });
});

/** Controls with no effect on the state that this spec reads, and why. */
const IDLE: Readonly<Record<string, readonly string[]>> = {
  // The hit answers of the donor read these: the drawn effect is the same.
  "crimson-slash-hit": ["hitWindowDuration"],
  "energy-shield": ["deployActiveRatio", "shatterDamageDelay"],
  "fierce-slash": ["hitHeight", "hitCount"],
  // The first is the reach of the pull query. The others act only while the tornado has a target.
  "energy-tornado": ["pullRadius", "moveSpeed", "leanResponse"],
};

describe("overrides", () => {
  it("throw on a wrong name or value, and name the effect", () => {
    const bad = (overrides: Record<string, unknown>) => () =>
      (factories.createPlasmaDart as Factory)(overrides);
    expect(bad({ sise: 2 })).toThrow(/TN_VFX_LIBRARY: plasma-dart: unknown override "sise"/);
    expect(bad({ size: 40 })).toThrow(/size must be a number from 0.25 to 2/);
    expect(bad({ size: Number.NaN })).toThrow(/size/);
    expect(bad({ colorPrimary: "no such colour" })).toThrow(/colorPrimary must be a colour/);
    expect(bad({ quality: "best" })).toThrow(/quality must be one of high, medium, low/);
    expect(bad({ holdCharge: 1 })).toThrow(/holdCharge must be true or false/);
    expect(bad({ seed: Number.POSITIVE_INFINITY })).toThrow(/seed/);
    expect(bad({ amount: -1 })).toThrow(/amount/);
    expect(bad({ density: 1 })).toThrow(/unknown override "density"/);
    expect(bad({ constructor: 1 })).toThrow(/unknown override/);
  });

  it("throw for what a playing effect cannot take", () => {
    const dart = library.createPlasmaDart();
    const set = (controls: Record<string, unknown>) => () => dart.set(controls as never);
    expect(set({ lifetime: 2 })).toThrow(/unknown override "lifetime"/);
    expect(set({ seed: 3 })).toThrow(/unknown override "seed"/);
    expect(set({ colorPrimary: Number.NaN })).toThrow(/must be a colour/);
    expect(() => library.createPlasmaDart({ lifetime: 0.001 })).toThrow(/lifetime/);
    dart.dispose();
  });

  it.each(integrated.map((row) => [row.id, row] as const))("%s follows its lifetime", (_, row) => {
    const stock = make(row).update(0.7);
    const slower = make(row, { lifetime: 2 }).update(1.4);
    expect(state(slower), "lifetime 2 at twice the time").toBe(state(stock));
    stock.dispose();
    slower.dispose();
  });

  it.each(integrated.map((row) => [row.id, row] as const))(
    "%s changes with each control",
    (id, row) => {
      // Most controls show in the first seconds. A length of a late phase shows near the end.
      const camera = new PerspectiveCamera();
      camera.position.set(2, 3, 12);
      camera.lookAt(0, 0, 0);
      const early = [0.4, 1.5, 4];
      const late = [6, 8, 10, 12, 15, 20];
      const play = (overrides: Record<string, unknown>, times: readonly number[]): string => {
        const effect = make(row, overrides);
        effect.process(undefined, camera);
        const sword = new Object3D();
        if (/smear$/.test(id)) effect.attachTo(sword);
        const seen = times.map((time) => {
          for (let i = 1; i < 8; i++) {
            sword.position.set(Math.sin(i / 4), 1, Math.cos(i / 4));
            sword.rotation.y = i / 4;
            sword.updateMatrixWorld(true);
            effect.update(time - (8 - i) / 60);
          }
          return state(effect.update(time));
        });
        effect.dispose();
        return seen.join();
      };
      const probe = make(row);
      const { ranges } = probe;
      probe.dispose();
      const stock = play({}, early);
      let end: string | undefined;
      const idle = Object.entries(ranges).filter(([name, control]) => {
        const [, low, high] = Array.isArray(control) ? control : [];
        let others: unknown[] = [low, high];
        if (typeof control === "boolean") others = [!control];
        else if (typeof control === "string") others = ["#12ab34"];
        else if (typeof low !== "number") others = [...(control as readonly unknown[])];
        // A full turn of a hue is no change, so a value inside the range.
        else if (name.startsWith("hue")) others = [low + ((high as number) - low) * 0.7];
        if (others.some((other) => play({ [name]: other }, early) !== stock)) return false;
        end ??= play({}, late);
        return others.every((other) => play({ [name]: other }, late) === end);
      });
      expect(idle.map(([name]) => name)).toEqual(IDLE[id] ?? []);
    },
    180_000,
  );

  it("change while the effect plays, and keep the others", () => {
    const shield = library.createEnergyShield({ size: 1.5 }).update(1);
    const before = shield.reach;
    shield.set({ colorPrimary: "#ff0000" }).update(1.1);
    expect(shield.reach).toBe(before);
    shield.set({ size: 0.75 });
    expect(shield.reach).toBeCloseTo(before / 2);
    expect(() => shield.set({ size: 99 })).toThrow(/size/);
    shield.dispose();
  });
});

describe("moves", () => {
  it("throw where the effect has none, and work where it has", () => {
    const field = library.createHealingField();
    expect(() => field.connect([0, 0, 0], [1, 0, 0])).toThrow(
      /healing-field: this effect has no setEndpoints/,
    );
    field.dispose();
    const beam = library.createArcRay().update(0.5);
    const before = state(beam);
    beam.connect(new Vector3(0, 0, 0), new Vector3(9, 2, 0)).update(0.6);
    expect(state(beam)).not.toBe(before);
    beam.dispose();
    const ball = library.createBlazingFireball().update(0.5);
    const missed = library.createBlazingFireball().update(0.5);
    ball.hit([1, 0, 0], [0, 1, 0]).update(0.8);
    expect(state(ball)).not.toBe(state(missed.update(0.8)));
    expect(() => ball.hit([Number.NaN, 0, 0])).toThrow(/hit needs three finite numbers/);
    ball.dispose();
    missed.dispose();
    const ring = library.createSpellIndicatorCircle();
    ring.progress(0.5);
    expect(() => ring.progress(2)).toThrow(/progress/);
    ring.dispose();
  });

  it("draw a trail behind a moving weapon", () => {
    const sword = new Object3D();
    const trail = library.createWeaponSmear().attachTo(sword);
    const before = state(trail);
    for (let i = 1; i < 20; i++) {
      sword.position.set(Math.sin(i / 4), 1, Math.cos(i / 4));
      sword.rotation.y = i / 4;
      sword.updateMatrixWorld(true);
      trail.update(i / 60);
    }
    expect(state(trail)).not.toBe(before);
    trail.attachTo(undefined).dispose();
  });

  it("stays out when it seeks back, and takes no call after dispose", () => {
    const field = library.createHealingField().update(2).extinguish().update(8);
    expect(field.finished).toBe(true);
    field.update(3);
    expect(field.lit).toBe(false);
    expect(field.update(60).finished).toBe(true);
    const shield = library.createEnergyShield();
    const { shatter } = shield.controls;
    shield.dispose();
    expect(() => shatter?.()).not.toThrow();
  });

  it("leaves the camera hooks to the renderer until the loop gives a camera", () => {
    const hole = library.createRainbowBlackHole().update(1);
    const lens = hole.getObjectByName("rainbow-black-hole-lens") as Mesh;
    const own = lens.onBeforeRender;
    expect(own).not.toBe(new Object3D().onBeforeRender);
    const { uCenter } = (lens.material as unknown as { uniforms: { uCenter: { value: Vector3 } } })
      .uniforms;
    hole.position.x = 3;
    const camera = new PerspectiveCamera();
    camera.position.z = 20;
    hole.process(undefined, camera);
    expect(lens.onBeforeRender).not.toBe(own);
    expect(uCenter.value.x).toBeGreaterThan(0.55);
    hole.dispose();
  });

  it("reach the other game functions of the donor by name", () => {
    const shield = library.createEnergyShield().update(1);
    expect(Object.keys(shield.controls)).toEqual(
      expect.arrayContaining(["shatter", "containsPoint"]),
    );
    expect(shield.controls.dispose).toBeUndefined();
    shield.controls.shatter?.();
    shield.update(4);
    expect(shield.finished).toBe(true);
    shield.dispose();
  });
});

it("stands an effect on its origin where the donor draws its floor lower", () => {
  const heights = [library.createShockwave(), library.createEnergyShield()].map((effect) => {
    effect.updateMatrixWorld(true);
    const y = effect.children[0]?.children[0]?.getWorldPosition(new Vector3()).y;
    effect.dispose();
    return y;
  });
  expect(heights).toEqual([1.4, 0]);
});
