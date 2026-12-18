import { type IConformJoint2D, type IConformScanOptions, conformScan } from "./fit.js";

type Point2 = readonly [number, number];
type AffineRow = readonly [number, number, number, number];

export interface IConformContour {
  readonly vertex: number;
  /** Affine XYZ-to-image projection for the orthographic contour view. */
  readonly projection: readonly [AffineRow, AffineRow];
  readonly outline: readonly Point2[];
  readonly weight: number;
}

export interface ILinearConformOptions
  extends Omit<IConformScanOptions, "evaluate" | "jacobian" | "joint2D" | "detail"> {
  readonly basis: readonly Float64Array[];
  readonly contours?: readonly IConformContour[];
}

function contourJoint(contour: IConformContour): IConformJoint2D {
  const { projection, outline, vertex, weight } = contour;
  if (
    outline.length < 2 ||
    outline.some((p) => !p.every(Number.isFinite)) ||
    projection.some((row) => !row.every(Number.isFinite))
  )
    throw new Error("Invalid scan contour");
  return {
    vertex,
    weight,
    target: [0, 0],
    project(x, y, z) {
      const project = ([a, b, c, d]: AffineRow) => a * x + b * y + c * z + d;
      const u = project(projection[0]);
      const v = project(projection[1]);
      let best = Number.POSITIVE_INFINITY;
      let offset: Point2 = [0, 0];
      for (let i = 1; i < outline.length; i++) {
        const [a, b] = outline[i - 1] as Point2;
        const [c, d] = outline[i] as Point2;
        const dx = c - a;
        const dy = d - b;
        const t = Math.min(
          1,
          Math.max(0, ((u - a) * dx + (v - b) * dy) / (dx * dx + dy * dy || 1)),
        );
        const ex = u - a - t * dx;
        const ey = v - b - t * dy;
        const score = ex * ex + ey * ey;
        if (score < best) {
          best = score;
          offset = [ex, ey];
        }
      }
      return offset;
    },
  };
}

export function solveLinearScan(options: ILinearConformOptions) {
  const { template, basis, initial, contours = [] } = options;
  if (
    basis.length !== initial.length ||
    basis.some((b) => b.length !== template.positions.length || !b.every(Number.isFinite))
  ) {
    throw new Error("Invalid linear scan basis");
  }
  return conformScan({
    ...options,
    evaluate(controls) {
      return template.positions.map((x, row) =>
        basis.reduce(
          (sum, column, i) => sum + (column[row] as number) * (controls[i] as number),
          x,
        ),
      );
    },
    jacobian: () => basis,
    joint2D: contours.map(contourJoint),
  });
}

/**
 * Fit a serializable scan or photo contour basis in a browser module worker, with a portable CPU fallback.
 * @requires npm i @threenative/metahuman
 * @situation fit a head identity basis without blocking the editor thread
 * @example const fit = await conformLinearScan({ mode: "head", template, scan, initial, basis });
 */
export async function conformLinearScan(
  options: ILinearConformOptions,
): Promise<ReturnType<typeof solveLinearScan>> {
  if (typeof Worker !== "function") return solveLinearScan(options);
  const worker = new Worker(new URL("./scan-worker.js", import.meta.url), { type: "module" });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) =>
        data.error === undefined ? resolve(data.result) : reject(new Error(data.error));
      worker.onmessageerror = () => reject(new Error("Could not decode scan worker result"));
      worker.onerror = (event) => reject(new Error(event.message || "Scan worker failed"));
      worker.postMessage(options);
    });
  } finally {
    worker.terminate();
  }
}
