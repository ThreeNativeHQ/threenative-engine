// three's Triangle keeps the vectors it is built from (`this.a = a`), so code that builds one over scratch vectors
// and then refills them (`a.fromArray(...)`, then `triangle.getBarycoord(...)`) reads the new corners. The engine's
// Triangle holds its own corners and copies at construction. This subclass restores three's references: each method
// first sets the engine's corners from the given vectors, and a method that writes the corners (`set`, `copy`,
// `setFrom...`) writes them back. It never reads the engine's `a`/`b`/`c` accessors: the web back end pins those as
// read-only own properties on first read, which would block the reference accessors defined here.
// ponytail: an engine call that takes the triangle itself (Box3.intersectsTriangle) reads it as of its last method call.

interface IVector {
  copy(v: IVector): IVector;
}

type Corners = [IVector, IVector, IVector];
type Method = (...args: unknown[]) => unknown;
const WRITES = new Set(["set", "copy", "setFromPointsAndIndices", "setFromAttributeAndIndices"]);
const CORNERS = ["a", "b", "c"] as const;

export function defineTriangleReferences<T extends new (...args: never[]) => object>(Base: T): T {
  // Methods only: an accessor (a member alias) is read per instance, never on the prototype.
  const methods = new Map<string, Method>();
  for (
    let proto = Base.prototype;
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  )
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto)))
      if (name !== "constructor" && !methods.has(name) && typeof descriptor.value === "function")
        methods.set(name, descriptor.value);
  const set = methods.get("set");
  const clone = methods.get("clone");
  if (set === undefined || clone === undefined) return Base;
  const linked = new WeakMap<object, Corners>();
  const pull = (self: object, given: Corners) => set.call(self, ...given);
  // The engine's corners after a write, read on a scratch copy so this triangle's own accessors stay untouched.
  const push = (self: object, given: Corners) => {
    const copy = clone.call(self) as Record<(typeof CORNERS)[number], IVector>;
    CORNERS.forEach((name, i) => (given[i] as IVector).copy(copy[name]));
  };
  class Triangle extends (Base as unknown as new (...args: unknown[]) => object) {
    constructor(...args: unknown[]) {
      super(...args);
      if (args.length === 0) return;
      const given = CORNERS.map((_, i) => args[i]) as Corners;
      if (given.some((corner) => typeof corner?.copy !== "function")) return;
      linked.set(this, given);
      CORNERS.forEach((name, i) =>
        Object.defineProperty(this, name, {
          configurable: true,
          enumerable: true,
          get: () => given[i],
          set: (value: IVector) => {
            given[i] = value;
          },
        }),
      );
    }
  }
  for (const [name, method] of methods) {
    Object.defineProperty(Triangle.prototype, name, {
      configurable: true,
      writable: true,
      value(this: object, ...args: unknown[]) {
        const given = linked.get(this);
        if (given) pull(this, given);
        const result = method.apply(this, args);
        if (given && WRITES.has(name)) push(this, given);
        return result;
      },
    });
  }
  return Triangle as unknown as T;
}
