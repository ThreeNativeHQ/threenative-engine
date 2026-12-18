interface IHeadKernelHost {
  direction(
    gradient: Float64Array,
    diagonal: Float64Array,
    history: Float64Array,
    scale: number,
  ): ArrayBuffer;
  rbfFactor(matrix: Float64Array, count: number): ArrayBuffer;
  rbfSolve(factor: Float64Array, offsets: Float64Array): ArrayBuffer;
}

export function nativeHeadKernels(): IHeadKernelHost | undefined {
  const runtime = (
    globalThis as typeof globalThis & {
      readonly __THREENATIVE_NATIVE__?: {
        readonly metahuman?: { readonly head?: IHeadKernelHost };
      };
    }
  ).__THREENATIVE_NATIVE__;
  if (runtime === undefined) return undefined;
  const host = runtime.metahuman?.head;
  if (
    typeof host?.direction !== "function" ||
    typeof host.rbfFactor !== "function" ||
    typeof host.rbfSolve !== "function"
  )
    throw new Error("TN_NATIVE_HEAD_SOLVER_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  return host;
}
