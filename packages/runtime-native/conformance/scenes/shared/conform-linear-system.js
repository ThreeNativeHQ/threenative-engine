import { conformSystem, verifyNativeConform } from "../../../../metahuman/scripts/verify-native-conform.ts";
import { normalStep } from "../../../../metahuman/src/conform/normal.ts";
import { assertCondition, startBehaviorScene } from "./scene-support.js";

/**
 * PRD-1018: the conform Gauss-Newton normal-equation solve on every host.
 *
 * Native: the TN_ENABLE_METAHUMAN runtime solves the 581-control system in C++ (and CUDA when the
 * build found nvcc) and must return the TypeScript solve's exact bits, or the scene throws before
 * it draws, and the black frame fails the comparison. A native runtime without the hook throws
 * TN_NATIVE_CONFORM_MISSING. Browser: the TypeScript dense Cholesky and 22-region CG solves of the
 * same system agree within 1e-6 relative (the CG stops at a 1e-8 relative residual), then the
 * same card draws.
 */
export function startScene(canvas, dimensions) {
  return startBehaviorScene(canvas, dimensions, "conform-linear-system", async () => {
    if (globalThis.__TN_CONFORMANCE_TARGET__ !== "browser") {
      const report = verifyNativeConform();
      console.log(`[ThreeNative conformance] ${report}`);
      return report;
    }
    const { columns, residuals, weights, regions } = conformSystem();
    const dense = normalStep(columns, residuals, weights);
    const regional = normalStep(columns, residuals, weights, regions);
    const scale = Math.max(...dense.map(Math.abs));
    const gap = Math.max(...dense.map((value, i) => Math.abs(value - regional[i])));
    assertCondition(scale > 0 && dense.every(Number.isFinite), "the dense conform solve must be finite");
    assertCondition(gap <= scale * 1e-6, `dense and regional conform solves differ by ${gap}`);
    return `typescript conform solve agreed (relative gap ${(gap / scale).toExponential(2)})`;
  });
}
