import { normalStep } from "../src/conform/normal.js";
import { solvePositiveDefinite } from "../src/dna/identity.js";

type Device = "auto" | "cpu" | "cuda";
interface IConformHost {
  readonly cuda: boolean;
  solve(
    matrix: Float64Array,
    rhs: Float64Array,
    regions: Float64Array,
    device: Device,
  ): ArrayBuffer;
}
interface IRuntime {
  __THREENATIVE_NATIVE__?: { metahuman?: { conform?: IConformHost } };
}

/** A banded 581-control Gauss-Newton system with scattered cross terms, the template conform's size. */
export function conformSystem(size = 581, rows = 1200) {
  const columns = Array.from({ length: size }, (_, i) =>
    Float64Array.from({ length: rows }, (_, r) =>
      Math.abs(Math.floor(r / 2) - i) < 8 || (r * 31 + i * 17) % 97 === 0
        ? Math.sin(r * 0.37 + i * 1.91)
        : 0,
    ),
  );
  const residuals = Float64Array.from({ length: rows }, (_, r) => Math.cos(r * 0.61) * 0.003);
  const weights = Float64Array.from({ length: rows }, (_, r) => (r % 11 === 0 ? 0 : 1 + (r % 3)));
  const regions = Array.from({ length: size }, (_, i) => i % 22);
  return { columns, residuals, weights, regions };
}

function same(a: Float64Array, b: Float64Array, label: string) {
  if (a.length !== b.length || a.some((v, i) => !Object.is(v, b[i])))
    throw new Error(`conform ${label} differs from the TypeScript solve`);
}

function rejects(call: () => unknown, label: string) {
  try {
    call();
  } catch (error) {
    if (String(error).includes("TN_NATIVE_CONFORM_ARGUMENT")) return;
    throw error;
  }
  throw new Error(`native conform accepted ${label}`);
}

/**
 * Solve one conform system in TypeScript and through the native hook (CPU, and CUDA when the
 * build has it) and require the same bits. Returns the report line with the measured times.
 */
export function verifyNativeConform() {
  const runtime = globalThis as typeof globalThis & IRuntime;
  const host = runtime.__THREENATIVE_NATIVE__;
  const native = host?.metahuman?.conform;
  if (!host || typeof native?.solve !== "function")
    throw new Error("TN_NATIVE_CONFORM_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  const { columns, residuals, weights, regions } = conformSystem();
  const now = () => (typeof performance === "object" ? performance.now() : Date.now());
  let captured: [Float64Array, Float64Array] | undefined;
  try {
    runtime.__THREENATIVE_NATIVE__ = undefined;
    const dense = normalStep(columns, residuals, weights);
    const regional = normalStep(columns, residuals, weights, regions);
    runtime.__THREENATIVE_NATIVE__ = {
      metahuman: {
        conform: {
          cuda: native.cuda,
          solve(matrix, rhs, ids, device) {
            if (ids.length === 0) captured = [matrix.slice(), rhs.slice()];
            return native.solve(matrix, rhs, ids, device);
          },
        },
      },
    };
    same(normalStep(columns, residuals, weights), dense, "dense step");
    same(normalStep(columns, residuals, weights, regions), regional, "regional step");
    if (!captured) throw new Error("normalStep did not reach the native conform hook");
    const [matrix, rhs] = captured;
    const none = new Float64Array(0);
    const devices: Device[] = native.cuda ? ["cpu", "cuda"] : ["cpu"];
    const times: Record<string, number> = {};
    const time = (label: string, solve: () => Float64Array) => {
      same(solve(), dense, `${label} solve`);
      const start = now();
      for (let i = 0; i < 5; i++) solve();
      times[label] = (now() - start) / 5;
    };
    time("ts", () => solvePositiveDefinite(matrix.slice(), rhs.slice()));
    for (const device of devices)
      time(device, () => new Float64Array(native.solve(matrix, rhs, none, device)));
    rejects(
      () => native.solve(new Float64Array(3), Float64Array.of(1, 2), none, "cpu"),
      "a non-square matrix",
    );
    rejects(() => native.solve(matrix, rhs, Float64Array.of(0), "cpu"), "a short region list");
    rejects(() => native.solve(matrix, rhs, none, "gpu" as Device), "an unknown device");
    if (native.cuda)
      rejects(
        () => native.solve(matrix, rhs, Float64Array.from(regions), "cuda"),
        "a CUDA regional solve",
      );
    const ms = Object.entries(times)
      .map(([label, value]) => `${label} ${value.toFixed(2)} ms`)
      .join(", ");
    return `conform linear-system parity passed (581 controls, dense and 22-region, bit-identical; ${ms})`;
  } finally {
    runtime.__THREENATIVE_NATIVE__ = host;
  }
}
