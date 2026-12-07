import { ALL_MODES, REPORT_SCHEMA } from "../../zero-build-gate.mjs";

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
    pass: true,
    ...overrides,
  };
}
