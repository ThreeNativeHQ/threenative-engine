import { ALL_MODES, FAILURE_PROBES, REPORT_SCHEMA } from "../../zero-build-gate.mjs";

/** A complete, consistent four-arm release report for `EXPECTED`; tests break one field at a time. */
export const SHA = "a".repeat(64);
export const EXPECTED = { sha256: SHA, version: "0.3.36", three: "0.187.0" };
export const NVIDIA = {
  vendor: "nvidia",
  architecture: "turing",
  device: "",
  description: "",
  isFallbackAdapter: false,
};
export const IDENTITY = {
  revision: "187",
  sceneIsTHREE: true,
  cameraIsTHREE: true,
  rendererIsTHREE: true,
  meshInScene: true,
  stepsPerSecond: 60,
};

export function arm(mode: string, extra: Record<string, unknown> = {}) {
  const gpu = mode === "webgpu" || mode === "iframe";
  return {
    mode,
    webgpuRequested: gpu,
    rendered: true,
    keyboard: true,
    touch: true,
    status: "",
    blocked: [],
    failed: [],
    errors: [],
    fallbackMarkers: [],
    modules: [{ url: "http://127.0.0.1:1/threenative.mjs", sha256: SHA, bytes: 10, stub: false }],
    backend: gpu ? { webgpu: 1, webgl2: 0 } : { webgpu: 0, webgl2: 2 },
    ...(gpu ? { adapter: NVIDIA } : {}),
    ...(mode === "webgl2" || mode === "webgpu" ? { identity: IDENTITY } : {}),
    pass: true,
    ...extra,
  };
}

/** One failure probe that behaved: the fallback drew, or the page named the failed stage. */
export function probe(name: string, extra: Record<string, unknown> = {}) {
  const base =
    name === "adapter-denied"
      ? {
          rendered: true,
          status: "",
          backend: { webgpu: 0, webgl2: 1 },
          fallbackMarkers: ["TN_RENDERER_FALLBACK: webgl2 after WebGPU failed: no adapter"],
          errors: [],
        }
      : {
          rendered: false,
          statusVisible: true,
          status:
            name === "no-graphics"
              ? "The game did not start: TN_NO_RENDERER: WebGPU is not available on this device"
              : "ThreeNative did not load from http://127.0.0.1:1/threenative.mjs: TypeError",
        };
  return { probe: name, ...base, pass: true, ...extra };
}

export function report(overrides: Record<string, unknown> = {}) {
  return {
    schema: REPORT_SCHEMA,
    qualification: "release",
    published: false,
    version: "0.3.36",
    three: "0.187.0",
    expected: { sha256: SHA },
    artifact: { status: 200, contentType: "text/javascript", allowOrigin: "*", sha256: SHA },
    arms: ALL_MODES.map((mode) => arm(mode)),
    failures: FAILURE_PROBES.map((name) => probe(name)),
    pass: true,
    ...overrides,
  };
}
