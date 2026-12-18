import { solveAnyHairWasm } from "./mesh-wasm.js";

const worker = globalThis as unknown as {
  onmessage: (event: MessageEvent<ArrayBuffer>) => void;
  postMessage(message: ArrayBuffer | string, transfer?: Transferable[]): void;
};
worker.onmessage = async ({ data }) => {
  try {
    const result = await solveAnyHairWasm(data);
    worker.postMessage(result, [result]);
  } catch (error) {
    worker.postMessage(error instanceof Error ? error.message : String(error));
  }
};
