import { SILHOUETTE_HEIGHT, maskWidth } from "./silhouette.js";

export interface IPhotoOutlineContact {
  readonly vertex: number;
  /** Choose a template vertex on this outer envelope in the intended view. */
  readonly side: "left" | "right";
  readonly confidence?: number;
}

export function prepareOutline(aspect: number, mask: Uint8Array) {
  const width = maskWidth(aspect);
  const height = SILHOUETTE_HEIGHT;
  const left = new Float64Array(height);
  const right = new Float64Array(height);
  let first = -1;
  let last = -1;
  for (let row = 0; row < height; row++) {
    const pixels = mask.subarray(row * width, (row + 1) * width);
    const lo = pixels.indexOf(1);
    if (lo < 0) continue;
    const hi = pixels.lastIndexOf(1) + 1;
    left[row] = (lo - width / 2) / height;
    right[row] = (hi - width / 2) / height;
    if (first < 0) first = row;
    for (let i = last + 1; last >= 0 && i < row; i++) {
      const t = (i - last) / (row - last);
      left[i] = (left[last] as number) * (1 - t) + (left[row] as number) * t;
      right[i] = (right[last] as number) * (1 - t) + (right[row] as number) * t;
    }
    last = row;
  }
  if (first < 0) throw new Error("Photo outline requires a nonempty silhouette");
  return (y: number, side: IPhotoOutlineContact["side"]) => {
    const row = Math.max(first, Math.min(last, (0.5 - y) * height - 0.5));
    const a = Math.floor(row);
    const b = Math.ceil(row);
    const t = row - a;
    const edge = side === "left" ? left : right;
    return (edge[a] as number) * (1 - t) + (edge[b] as number) * t;
  };
}
