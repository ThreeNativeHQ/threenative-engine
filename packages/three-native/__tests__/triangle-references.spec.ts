import { describe, expect, it } from "vitest";
import { defineTriangleReferences } from "../src/triangle-references.js";

class Vec {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
  ) {}
  copy(v: Vec) {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }
  clone() {
    return new Vec(this.x, this.y, this.z);
  }
}

// The engine's Triangle: native corners it copies what it is given into, reached from JS as member aliases that the
// web back end pins as read-only own properties on first read (so an override must never read them).
class EngineTriangle {
  #p = { a: new Vec(), b: new Vec(), c: new Vec() };
  get a() {
    Object.defineProperty(this, "a", { value: this.#p.a, writable: false });
    return this.#p.a;
  }
  get b() {
    return this.#p.b;
  }
  get c() {
    return this.#p.c;
  }
  constructor(a?: Vec, b?: Vec, c?: Vec) {
    if (a) this.#p.a.copy(a);
    if (b) this.#p.b.copy(b);
    if (c) this.#p.c.copy(c);
  }
  set(a: Vec, b: Vec, c: Vec) {
    this.#p.a.copy(a);
    this.#p.b.copy(b);
    this.#p.c.copy(c);
    return this;
  }
  clone() {
    return new EngineTriangle(this.#p.a, this.#p.b, this.#p.c);
  }
  getArea() {
    const { a, b, c } = this.#p;
    return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
  }
  getMidpoint(target: Vec) {
    const { a, b, c } = this.#p;
    target.x = (a.x + b.x + c.x) / 3;
    return target;
  }
}

describe("defineTriangleReferences", () => {
  const Triangle = defineTriangleReferences(EngineTriangle);

  it("reads the vectors it was built from, as three's Triangle keeps them", () => {
    const a = new Vec();
    const b = new Vec(1);
    const c = new Vec(0, 1);
    const triangle = new Triangle(a, b, c);
    expect(triangle.a).toBe(a);
    expect(triangle.getArea()).toBe(0.5);
    b.x = 2;
    expect(triangle.getArea()).toBe(1);
  });

  it("writes set() into those vectors and keeps a target that is one of them", () => {
    const a = new Vec();
    const b = new Vec(1);
    const c = new Vec(0, 1);
    const triangle = new Triangle(a, b, c);
    triangle.set(new Vec(3), new Vec(4), new Vec(5));
    expect([a.x, b.x, c.x]).toEqual([3, 4, 5]);
    triangle.getMidpoint(a);
    expect(a.x).toBe(4);
  });

  it("leaves a triangle built without vectors as the engine's", () => {
    const triangle = new Triangle();
    expect(triangle.getArea()).toBe(0);
    expect(triangle).toBeInstanceOf(EngineTriangle);
  });
});
