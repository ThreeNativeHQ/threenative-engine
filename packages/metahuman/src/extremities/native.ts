interface IExtremityKernels {
  articulate(points: Float64Array, axes: Float64Array, rotations: Float64Array): ArrayBuffer;
  contact(
    positions: Float32Array,
    pressure: Float32Array,
    groups: Uint32Array,
    pins: Uint8Array,
    softness: number,
    compression: number,
    floor: number | undefined,
  ): { positions: Float32Array<ArrayBuffer>; pressure: Float32Array<ArrayBuffer> };
}

export function nativeExtremityKernels(): IExtremityKernels | undefined {
  const runtime = (
    globalThis as typeof globalThis & {
      readonly __THREENATIVE_NATIVE__?: {
        readonly metahuman?: { readonly extremities?: IExtremityKernels };
      };
    }
  ).__THREENATIVE_NATIVE__;
  if (runtime === undefined) return undefined;
  const kernels = runtime.metahuman?.extremities;
  if (typeof kernels?.articulate !== "function" || typeof kernels.contact !== "function")
    throw new Error("TN_NATIVE_EXTREMITIES_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  return kernels;
}
