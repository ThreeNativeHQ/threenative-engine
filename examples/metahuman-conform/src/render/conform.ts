/**
 * The conform scene's look: how each portrait region turns appearance controls into an albedo,
 * the finishes, the studio lights and the overlay colours. Game source: change any value here and
 * the package solvers (`conformScan`, `autoAlignPhotos`, `solveAppearance`) stay the same.
 */
import type { IAppearance } from "@threenative/metahuman/conform";
import {
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
} from "three";

export const REGIONS = [
  "skin",
  "lip",
  "iris",
  "lash",
  "liner",
  "shadow",
  "blush",
  "contour",
] as const;
export type Region = (typeof REGIONS)[number];

type Rgb = readonly [number, number, number];
/** The eye liner the makeup opacity lays beside the shadow: known, so opacity separates from colour. */
const LINER: Rgb = [0.012, 0.006, 0.005];
/** The blush multiplies skin toward this tint as flush rises. */
const BLUSH: Rgb = [1, 0.62, 0.6];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Linear albedo of `region` under `look`. */
export function regionAlbedo(region: Region, look: IAppearance): Rgb {
  const { skin } = look;
  const flush = look.cheeks?.flush ?? 0;
  const contour = look.cheeks?.contour ?? 0;
  const opacity = look.makeup?.opacity ?? 0;
  const shadow = look.makeup?.color ?? skin;
  const each = (f: (s: number, c: number) => number) => skin.map(f) as unknown as Rgb;
  switch (region) {
    case "skin":
      return skin;
    case "lip":
      return look.lip;
    case "iris":
      return look.iris;
    case "lash":
      return look.lash ?? skin;
    case "liner":
      return each((s, c) => mix(s, LINER[c] as number, opacity));
    case "shadow":
      return each((s, c) => mix(s, shadow[c] as number, opacity));
    case "blush":
      return each((s, c) => s * mix(1, BLUSH[c] as number, flush));
    case "contour":
      return each((s) => s * (1 - 0.5 * contour));
  }
}

/** The portrait region at a head direction (longitude toward +X, latitude toward +Y, radians). */
export function regionAt(lon: number, lat: number): Region {
  const side = Math.abs(lon);
  const eye = Math.hypot(side - 0.42, lat - 0.12);
  if (eye < 0.09) return "iris";
  if (Math.abs(side - 0.42) <= 0.13) {
    if (lat >= 0.215 && lat < 0.265) return "lash";
    if (lat >= 0.265 && lat < 0.31) return "liner";
    if (lat >= 0.31 && lat < 0.4) return "shadow";
  }
  if (Math.hypot(side - 0.62, lat + 0.12) < 0.13) return "blush";
  if (lat >= -0.38 && lat <= -0.28 && side >= 0.64 && side <= 0.92) return "contour";
  if ((lon / 0.3) ** 2 + ((lat + 0.5) / 0.08) ** 2 < 1) return "lip";
  return "skin";
}

/** Region centres the photometry patches sample, with a patch radius in capture pixels. */
export const PATCHES: readonly { lon: number; lat: number; radius: number }[] = [
  ...[-1, 1].flatMap((s) => [
    { lon: 0.25 * s, lat: 0.52, radius: 2 },
    { lon: 0.9 * s, lat: 0.3, radius: 2 },
    { lon: 0.38 * s, lat: -0.26, radius: 2 },
    { lon: 0.9 * s, lat: -0.55, radius: 2 },
    { lon: 0.42 * s, lat: 0.12, radius: 2 },
    { lon: 0.42 * s, lat: 0.24, radius: 1 },
    { lon: 0.42 * s, lat: 0.2875, radius: 1 },
    { lon: 0.42 * s, lat: 0.355, radius: 1 },
    { lon: 0.62 * s, lat: -0.12, radius: 3 },
    { lon: 0.78 * s, lat: -0.33, radius: 1 },
  ]),
  { lon: 0, lat: -0.5, radius: 1 },
  { lon: 0, lat: -0.78, radius: 2 },
];

export const finishes = (): Record<Region, MeshStandardMaterial> =>
  Object.fromEntries(
    REGIONS.map((region) => [region, new MeshStandardMaterial({ roughness: 0.85 })]),
  ) as Record<Region, MeshStandardMaterial>;

export const SCAN_FINISH = new MeshStandardMaterial({
  color: 0x2fa7a0,
  roughness: 0.55,
  side: DoubleSide,
});
export const MARKER_FINISH = new MeshBasicMaterial({ color: 0xffd23f, depthTest: false });

/** Fill (a hemisphere light) and the key; `aimKey` points the key from the appearance angles. */
export function studioLights(add: (object: Object3D) => void) {
  const fill = new HemisphereLight(0xffffff, 0xffffff, 0.95);
  const key = new DirectionalLight(0xffffff, 2);
  add(fill);
  add(key);
  add(key.target);
  return {
    aimKey(look: IAppearance, at: readonly [number, number, number]) {
      const az = (look.keyAzimuth * Math.PI) / 180;
      const el = (look.keyElevation * Math.PI) / 180;
      key.target.position.set(...at);
      key.position.set(
        at[0] + Math.sin(az) * Math.cos(el) * 5,
        at[1] + Math.sin(el) * 5,
        at[2] + Math.cos(az) * Math.cos(el) * 5,
      );
      key.target.updateMatrixWorld();
      key.updateMatrixWorld();
    },
  };
}
