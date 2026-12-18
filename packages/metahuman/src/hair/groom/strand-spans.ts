import { Vector3 } from "three";

/** Least-squares chord approximation for one block of up to four segments. */
export function fitSection(points: readonly Vector3[], limit: number): number[] {
  const end = points.length - 1;
  const error: number[][] = Array.from({ length: points.length }, () =>
    new Array(points.length).fill(0),
  );
  const chord = new Vector3();
  const offset = new Vector3();
  for (let i = 0; i < end; i++) {
    for (let j = i + 2; j <= end; j++) {
      chord.subVectors(points[j] as Vector3, points[i] as Vector3);
      const length = chord.lengthSq();
      for (let k = i + 1; k < j; k++) {
        offset.subVectors(points[k] as Vector3, points[i] as Vector3);
        const t = length > 0 ? Math.max(0, Math.min(1, offset.dot(chord) / length)) : 0;
        (error[i] as number[])[j] =
          ((error[i] as number[])[j] as number) + offset.addScaledVector(chord, -t).lengthSq();
      }
    }
  }
  const costs = error.map(() => new Array(end + 1).fill(Number.POSITIVE_INFINITY));
  const previous = error.map(() => new Int8Array(end + 1));
  (costs[0] as (typeof costs)[number])[0] = 0;
  const segments = Math.min(end, limit);
  for (let count = 1; count <= segments; count++) {
    for (let j = count; j <= end; j++) {
      for (let i = count - 1; i < j; i++) {
        const cost =
          (costs[count - 1] as (typeof costs)[number])[i] + ((error[i] as number[])[j] as number);
        if (cost < (costs[count] as (typeof costs)[number])[j]) {
          (costs[count] as (typeof costs)[number])[j] = cost;
          (previous[count] as Int8Array<ArrayBuffer>)[j] = i;
        }
      }
    }
  }
  const stations = [end];
  for (let count = segments, j = end; count > 0; count--) {
    j = (previous[count] as Int8Array<ArrayBuffer>)[j] as number;
    stations.push(j);
  }
  return stations.reverse();
}
