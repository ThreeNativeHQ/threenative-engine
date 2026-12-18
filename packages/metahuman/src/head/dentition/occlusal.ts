// Local, signed coordinates. x increases toward the back of the mouth,
// z toward the cheek. A negative displacement raises a cusp into the bite.
const { exp, sin, cos, abs } = Math;
const bell = (x: number) => exp(-x * x);
function peak(x: number, z: number, a: number, b: number, w: number, d: number) {
  const u = (x - a) / w;
  const v = (z - b) / d;
  return exp(-u * u - v * v);
}
function premolar(x: number, z: number, upper: boolean, first: boolean): [number, number] {
  const split = !upper && !first;
  const groove = upper ? (first ? -0.04 : 0.03) : first ? -0.24 : -0.015;
  const cheek = peak(
    x,
    z,
    first ? (upper ? -0.035 : 0.142) : 0.033,
    upper ? 0.641 : 0.54,
    first ? 0.535 : 0.566,
    0.431,
  );
  const inner = split
    ? 0.92 * peak(x, z, -0.295, -0.46, 0.42, 0.43) + 0.72 * peak(x, z, 0.41, -0.48, 0.35, 0.38)
    : (upper ? 0.99 : 0.72) * peak(x, z, first ? -0.15 : 0.04, first ? -0.43 : -0.49, 0.54, 0.405);
  // The central valley branches into shallow pits at the marginal ridges.
  const valley = groove - 0.065 * sin(4.3 * x + 0.41) + 0.11 * x * x;
  const pits = peak(x, z, -0.56, groove, 0.115, 0.165) + peak(x, z, 0.5, groove + 0.04, 0.13, 0.14);
  const channel = bell((z - valley) / 0.09) * bell(x * 1.61);
  const branch = split ? bell((x - 0.1 + 0.081 * sin(z * 6)) / 0.083) * bell((z + 0.4) / 0.33) : 0;
  const ridges = 0.26 * bell((abs(x) - 0.76) / 0.119) * bell((z + 0.03) / 0.53);
  const twigs =
    bell((z - valley - 0.77 * (abs(x) - 0.46)) / 0.084) * bell((abs(x) - 0.5) / 0.24) +
    bell((z - valley + 0.86 * (abs(x) - 0.51)) / 0.084) * bell((abs(x) - 0.54) / 0.23);
  const fissure = 0.35 * channel + 0.245 * branch + 0.237 * pits + 0.16 * twigs;
  return [(upper ? 1.49 : 1.36) * cheek + 1.37 * inner + ridges, fissure];
}
function molar(x: number, z: number, upper: boolean, first: boolean): [number, number] {
  const five = !upper && first;
  let ridges: number;
  let fissure: number;
  if (upper) {
    const oblique = z - 0.88 * x + 0.054;
    const sulcus = 0.09 + 0.18 * x + 0.04 * sin(7 * x);
    // Broad mesiolingual cusp and the ridge crossing the inner table.
    ridges =
      1.29 * peak(x, z, -0.407, 0.57, 0.366, 0.424) +
      1.19 * peak(x, z, 0.415, 0.48, 0.374, 0.41) +
      1.5 * peak(x, z, -0.395, -0.425, 0.466, 0.455) +
      (first ? 1.16 : 0.63) * peak(x, z, 0.44, -0.49, 0.351, 0.369) +
      0.47 * bell(oblique / 0.206) * bell(x / 0.39) +
      (first ? 0.37 : 0.12) * peak(x, z, -0.54, -0.76, 0.183, 0.162);
    const branches =
      bell((x - 0.015 + 0.038 * sin(7 * z)) / 0.082) * bell((z - 0.435) / 0.346) +
      bell((x - 0.2 + 0.061 * cos(z * 7)) / 0.103) * bell((z + 0.455) / 0.27);
    fissure =
      0.399 * bell((z - sulcus) / 0.086) * bell((x + 0.28) / 0.375) +
      0.321 * branches +
      0.33 * bell((z + 0.33 - 0.63 * x) / 0.082) * bell((x - 0.4) / 0.235) +
      0.264 * peak(x, z, -0.18, 0.076, 0.115, 0.14) +
      0.184 * bell((z + 0.255 - 0.75 * x) / 0.082) * bell((x - 0.3) / 0.32) +
      0.19 * bell((z + 0.23 + 0.66 * x) / 0.082) * bell((x + 0.405) / 0.166);
  } else {
    // The first lower molar has a small fifth cusp at its distal end.
    ridges =
      1.27 * peak(x, z, five ? -0.52 : -0.43, 0.51, 0.38, 0.45) +
      1.29 * peak(x, z, five ? 0.108 : 0.43, 0.51, five ? 0.348 : 0.38, 0.416) +
      1.37 * peak(x, z, -0.424, -0.48, 0.395, 0.397) +
      1.24 * peak(x, z, 0.374, -0.465, 0.431, 0.405);
    if (five) ridges += 1.028 * peak(x, z, 0.685, 0.244, 0.3, 0.4);
    const valley =
      0.042 + 0.07 * sin(6 * x + 0.52) - 0.033 * cos(10 * x) - (five ? 0.27 : 0) * Math.max(0, x);
    const fork = five ? bell((x - 0.43 + 0.12 * z) / 0.077) * bell((z - 0.28) / 0.31) : 0;
    const groove =
      bell((x + (five ? 0.188 : 0.005) + 0.053 * sin(5.8 * z)) / 0.074) * bell((z - 0.47) / 0.4) +
      bell((x + 0.027 - 0.046 * cos(z * 6)) / 0.073) * bell((z + 0.424) / 0.36);
    fissure =
      0.386 * bell((z - valley) / 0.091) * bell(x * 1.338) +
      0.304 * groove +
      0.281 * fork +
      0.21 * peak(x, z, -0.089, 0.04, 0.156, 0.14);
  }
  ridges += 0.3 * bell((abs(x) - 0.75) / 0.135) * bell(z / 0.52);
  fissure += 0.154 * bell((abs(x) - 0.54 - 0.24 * abs(z)) / 0.08) * bell(z / 0.4);
  const ridge = abs(0.74 * x) + (upper ? 0.47 : 0.64) * abs(z);
  ridges += 0.116 * bell((ridge - 0.49) / 0.131) * bell((abs(x) - 0.319) / 0.44);
  fissure += 0.18 * bell((abs(x) - 0.55 + 0.47 * abs(z)) / 0.07) * bell(z / 0.348);
  return [ridges, fissure];
}
export function occlusal(
  i: number,
  upper: boolean,
  x: number,
  z: number,
  wear: number,
  rho: number,
  seed: number,
): [number, number] {
  const first = i === 3 || i === 5;
  const [height, groove] = i < 5 ? premolar(x, z, upper, first) : molar(x, z, upper, first);
  const relief = 1 - 0.85 * wear;
  const ripple = 0.056 * sin(x * 8.9 + seed) * cos(z * 7.1 - seed) + 0.034 * cos(13 * z - x * 3.4);
  const plane =
    1.035 + 0.21 * rho ** 6 - (upper ? 0.61 : 0.48) * z + 0.1 * x - 0.183 * Math.max(0, z) ** 3;
  return [plane + (ripple - height + groove) * relief, groove * relief];
}
