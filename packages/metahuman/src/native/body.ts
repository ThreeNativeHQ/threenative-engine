interface INativeBodyFrame {
  readonly positions: Float32Array;
  readonly joints: Float32Array;
  readonly normals: Float32Array;
}

interface INativeBodyHost {
  readonly requiresZeroOffset: boolean;
  evaluate(
    positions: Float32Array,
    joints: Float32Array,
    triangles: Uint32Array,
    ground: boolean,
  ): INativeBodyFrame;
  measure(positions: Float32Array, channels: Float64Array, tapeRecords: Float64Array): ArrayBuffer;
}

export function nativeBodyHost(): INativeBodyHost | undefined {
  const scope = globalThis as typeof globalThis & {
    readonly __THREENATIVE_NATIVE__?: { readonly metahuman?: { readonly body?: INativeBodyHost } };
    readonly __workerPostMessage?: unknown;
  };
  const runtime = scope.__THREENATIVE_NATIVE__;
  // The runtime's worker bridge exists even in builds without the optional body ABI.
  if (runtime === undefined && typeof scope.__workerPostMessage !== "function") return undefined;
  const host = runtime?.metahuman?.body;
  if (typeof host?.evaluate !== "function" || typeof host.measure !== "function")
    throw new Error("TN_NATIVE_BODY_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  return host;
}

export function bodyNativeView<T extends Float32Array | Uint32Array>(
  host: INativeBodyHost,
  view: T,
): T {
  // JavaScriptCore exposes the backing pointer rather than the typed array's offset.
  return host.requiresZeroOffset && view.byteOffset !== 0 ? (view.slice() as T) : view;
}
