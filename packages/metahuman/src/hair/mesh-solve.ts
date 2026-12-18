import { anyHairNativeHost, solveNativeMeshToGroom } from "./mesh-native.js";
import { solveAnyHairWasm } from "./mesh-wasm.js";
import {
  type IAnyHairMesh,
  type IAnyHairOptions,
  decodeAnyHairGroom,
  encodeAnyHairRequest,
} from "./mesh-wire.js";

export async function solveMeshToGroom(mesh: IAnyHairMesh, options: IAnyHairOptions = {}) {
  if (anyHairNativeHost()) return solveNativeMeshToGroom(mesh, options);
  const signal = options.signal;
  signal?.throwIfAborted();
  const request = encodeAnyHairRequest(mesh, options);
  if (typeof Worker === "undefined") {
    const result = await solveAnyHairWasm(request);
    signal?.throwIfAborted();
    return decodeAnyHairGroom(result);
  }
  const worker = new Worker(new URL("./mesh-worker.js", import.meta.url), { type: "module" });
  let cancel: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await new Promise<ArrayBuffer>((resolve, reject) => {
      cancel = () => reject(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      timeout = setTimeout(() => reject(new Error("AnyHair solve timed out")), 180_000);
      worker.onmessage = ({ data }: MessageEvent<ArrayBuffer | string>) => {
        if (typeof data === "string") reject(new Error(data));
        else resolve(data);
      };
      worker.onerror = (event) =>
        reject(new Error(event.message || "AnyHair worker could not start"));
      worker.onmessageerror = () => reject(new Error("AnyHair worker response could not be read"));
      worker.postMessage(request, [request]);
    });
    return decodeAnyHairGroom(result);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    if (cancel) signal?.removeEventListener("abort", cancel);
    worker.terminate();
  }
}
