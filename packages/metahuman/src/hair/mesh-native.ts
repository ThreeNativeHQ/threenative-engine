import {
  type IAnyHairMesh,
  type IAnyHairOptions,
  decodeAnyHairGroom,
  encodeAnyHairRequest,
} from "./mesh-wire.js";

export function anyHairNativeHost() {
  return (
    globalThis as {
      __THREENATIVE_NATIVE__?: {
        metahuman?: { solveAnyHair?: (request: ArrayBuffer) => ArrayBuffer };
      };
    }
  ).__THREENATIVE_NATIVE__;
}

export async function solveNativeMeshToGroom(mesh: IAnyHairMesh, options: IAnyHairOptions = {}) {
  options.signal?.throwIfAborted();
  const host = anyHairNativeHost()?.metahuman;
  if (typeof host?.solveAnyHair !== "function")
    throw new Error("TN_NATIVE_ANYHAIR_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  return decodeAnyHairGroom(host.solveAnyHair(encodeAnyHairRequest(mesh, options)));
}
