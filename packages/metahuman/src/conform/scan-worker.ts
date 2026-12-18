import { type ILinearConformOptions, solveLinearScan } from "./linear.js";

globalThis.onmessage = ({ data }: MessageEvent<ILinearConformOptions>) => {
  try {
    const result = solveLinearScan(data);
    globalThis.postMessage(
      { result },
      { transfer: [result.positions.buffer, result.controls.buffer] },
    );
  } catch (error) {
    globalThis.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
