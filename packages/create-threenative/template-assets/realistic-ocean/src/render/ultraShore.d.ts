export function bakeShoreMap(
  heightFn: (x: number, z: number) => number,
  extent: number,
  size: number,
  obstacle?: (x: number, z: number) => number,
): {
  data: Float32Array;
  travelData: Float32Array;
  surf: Float32Array;
};
