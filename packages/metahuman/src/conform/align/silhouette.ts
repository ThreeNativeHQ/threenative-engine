export const SILHOUETTE_HEIGHT = 512;
export const MAX_IOU_LOSS = 0.002;

export function maskWidth(aspect: number) {
  return Math.ceil(SILHOUETTE_HEIGHT * aspect);
}

/**
 * Rasterize indexed triangles into a 512-row binary mask in photo coordinates.
 * @requires npm i @threenative/metahuman
 * @situation compare geometry silhouette to a photo segmentation mask
 * @example const mask = rasterizeSilhouette(projectedXY, indices, imageWidth / imageHeight);
 */
export function rasterizeSilhouette(xy: Float64Array, triangles: Uint32Array, aspect: number) {
  if (
    !(aspect > 0 && aspect <= 5) ||
    xy.length % 2 ||
    !xy.every(Number.isFinite) ||
    triangles.length % 3 ||
    triangles.some((i) => 2 * i >= xy.length)
  )
    throw new Error("Invalid silhouette mesh or aspect");
  const height = SILHOUETTE_HEIGHT;
  const width = maskWidth(aspect);
  const pixels = xy.map((value, i) =>
    i % 2 ? (0.5 - value) * height - 0.5 : value * height + width / 2 - 0.5,
  );
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < triangles.length; i += 3) {
    let a = 2 * (triangles[i] as number);
    let b = 2 * (triangles[i + 1] as number);
    let c = 2 * (triangles[i + 2] as number);
    const y = (p: number) => pixels[p + 1] as number;
    const x = (p: number) => pixels[p] as number;
    if (y(a) > y(b)) [a, b] = [b, a];
    if (y(b) > y(c)) [b, c] = [c, b];
    if (y(a) > y(b)) [a, b] = [b, a];
    const end = Math.min(height, Math.ceil(y(c)));
    const intersection = (p: number, q: number, row: number) =>
      x(p) + ((x(q) - x(p)) * (row - y(p))) / (y(q) - y(p));
    for (let row = Math.max(0, Math.ceil(y(a))); row < end; row++) {
      const leftEdge = intersection(a, c, row);
      const rightEdge = row < y(b) ? intersection(a, b, row) : intersection(b, c, row);
      const lo = Math.max(0, Math.ceil(Math.min(leftEdge, rightEdge)));
      const hi = Math.min(width, Math.ceil(Math.max(leftEdge, rightEdge)));
      if (lo < hi) mask.fill(1, row * width + lo, row * width + hi);
    }
  }
  return mask;
}

export function silhouetteIoU(original: Uint8Array, candidate: Uint8Array) {
  let intersection = 0;
  let union = 0;
  for (let i = 0; i < original.length; i++) {
    const a = original[i];
    const b = candidate[i];
    if (a && b) intersection++;
    if (a || b) union++;
  }
  return union === 0 ? 0 : intersection / union;
}
