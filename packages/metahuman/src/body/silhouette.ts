// Smooth radial offsets in millimetres at 2 cm intervals on the neutral body.
const silhouette = [
  0, 0, 0.413, 1.998, 3.444, 5.42, 5.144, 3.297, 1.427, 0.285, -0.21, -0.283, -0.223, -0.336,
  -0.988, -1.658, -1.99, -1.457, -0.323, 1.362, 2.816, 3.144, 2.663, 1.558, -0.214, -1.724, -1.945,
  -0.908, 0.88, 2.597, 3.868, 4.384, 3.752, 2.419, 0.911, -1.077, -2.99, -2.153, -0.837, 0, 0,
];

export function bodySilhouette(y: number) {
  const row = y * 50;
  const i = Math.floor(row);
  const u = row - i;
  const a = silhouette[i - 1] ?? 0;
  const b = silhouette[i] ?? 0;
  const c = silhouette[i + 1] ?? 0;
  const d = silhouette[i + 2] ?? 0;
  return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (-a + 3 * b - 3 * c + d)));
}
