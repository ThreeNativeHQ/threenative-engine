/**
 * three hands a `Fn` callback its NodeBuilder as the second argument and builds the body once per object,
 * so `builder.object` is the mesh being compiled. The engine builds a body once, at the call, for every
 * object that uses it: a body that reads the builder is refused by name rather than handed `undefined`.
 * `builder.renderer` answers the one renderer fact that is the same for every object: the engine draws
 * with a forward depth buffer, which r188's SkyMesh asks to place the sky at the far plane.
 */
const refuse = (name: string) => () => {
  throw new Error(
    `TN_NATIVE_FN_BUILDER_UNSUPPORTED: Fn's builder.${name} needs a per-object shader build, which the native engine does not do`,
  );
};
const builder = Object.freeze(
  Object.defineProperties(
    { renderer: Object.freeze({ reversedDepthBuffer: false }) },
    Object.fromEntries(
      ["object", "geometry", "material"].map((name) => [name, { get: refuse(name) }]),
    ),
  ),
);

type Fn = (callback: unknown) => unknown;

/** The back end's `Fn`, with three's builder argument as the refusing stand-in. */
export function withFnBuilder(fn: Fn): Fn {
  return (callback) => {
    if (typeof callback !== "function") throw new TypeError("TN_TSL Fn: expected a callback");
    // three's ShaderCallNode: a call without inputs hands a one-argument body the builder alone.
    return fn((inputs: unknown) =>
      callback.length <= 1 && Array.isArray(inputs) && inputs.length === 0
        ? callback(builder)
        : callback(inputs, builder),
    );
  };
}
