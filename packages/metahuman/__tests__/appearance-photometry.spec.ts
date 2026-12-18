import { describe, expect, it } from "vitest";
import { type IAppearance, solveAppearance } from "../src/conform/index.js";

const width = 96;
const height = 128;
const patches = [
  ...[35, 53, 73].flatMap((y) => [25, 39, 56, 70].map((x) => ({ x, y, radius: 2 }))),
  { x: 48, y: 105, radius: 2 },
  { x: 48, y: 89, radius: 2 },
  { x: 30, y: 54, radius: 2 },
  { x: 66, y: 54, radius: 2 },
];

const wanted: IAppearance = {
  keyAzimuth: 38,
  keyElevation: 31,
  skin: [0.59, 0.32, 0.22],
  lip: [0.43, 0.12, 0.15],
  iris: [0.08, 0.23, 0.16],
};
const initial: IAppearance = {
  keyAzimuth: -22,
  keyElevation: 8,
  skin: [0.37, 0.25, 0.17],
  lip: [0.28, 0.19, 0.19],
  iris: [0.17, 0.14, 0.11],
};

function direction({ keyAzimuth, keyElevation }: IAppearance) {
  const az = (keyAzimuth * Math.PI) / 180;
  const el = (keyElevation * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)] as const;
}

// Orthographic raster of an ellipsoidal face with spherical irises and a lip mask.
function render(appearance: IAppearance) {
  const data = new Uint8Array(width * height * 4);
  const [lx, ly, lz] = direction(appearance);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x - 48) / 41;
      const v = (64 - y) / 54;
      const depth = 1 - u * u - v * v;
      if (depth <= 0) continue;
      const eyeX = x - (x < 48 ? 30 : 66);
      const eyeY = 54 - y;
      const eyeDepth = 1 - (eyeX * eyeX + eyeY * eyeY) / 36;
      const lips = Math.hypot((x - 48) / 13, (y - 89) / 4) < 1;
      const color = eyeDepth > 0 ? appearance.iris : lips ? appearance.lip : appearance.skin;
      const nx = eyeDepth > 0 ? eyeX / 6 : u * 0.82;
      const ny = eyeDepth > 0 ? eyeY / 6 : v * 0.62;
      const nz = Math.sqrt(eyeDepth > 0 ? eyeDepth : depth);
      const diffuse = Math.max(0, (nx * lx + ny * ly + nz * lz) / Math.hypot(nx, ny, nz));
      const offset = (y * width + x) * 4;
      for (const [channel, albedo] of color.entries()) {
        const linear = albedo * (0.3 + 0.66 * diffuse);
        data[offset + channel] = Math.round(255 * (1.055 * linear ** (1 / 2.4) - 0.055));
      }
      data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

describe("portrait photometry", () => {
  it.each([wanted, { ...wanted, keyAzimuth: -41, keyElevation: 43 }])(
    "recovers the rendered studio key and three material swatches in five passes",
    async (appearance) => {
      const result = await solveAppearance({
        target: render(appearance),
        patches,
        initial,
        render,
      });
      const [x, y, z] = direction(result.appearance);
      const [a, b, c] = direction(appearance);
      const angle = (Math.acos(Math.min(1, x * a + y * b + z * c)) * 180) / Math.PI;
      expect(angle).toBeLessThan(2);
      for (const material of ["skin", "lip", "iris"] as const) {
        for (const [i, channel] of result.appearance[material].entries()) {
          expect(Math.abs(channel - (appearance[material][i] ?? 0))).toBeLessThan(0.015);
        }
      }
      expect(result.passErrors).toHaveLength(5);
      let previous = result.initialError;
      for (const error of result.passErrors) {
        expect(error).toBeLessThanOrEqual(previous);
        previous = error;
      }
      expect(previous).toBeLessThan(0.003);
    },
  );

  it("rejects an occluded fixed patch in the initial render", async () => {
    await expect(
      solveAppearance({
        target: render(wanted),
        patches,
        initial,
        render: (appearance) => {
          const frame = render(appearance);
          for (let y = 52; y <= 56; y++)
            for (let x = 28; x <= 32; x++) frame.data[(y * width + x) * 4 + 3] = 0;
          return frame;
        },
      }),
    ).rejects.toThrow(/visible/);
  });
});

// The same portrait with a cheek blush and zygoma contour, eye makeup with a fixed liner, and lashes.
const LINER = [0.012, 0.006, 0.005] as const;
const BLUSH = [1, 0.62, 0.6] as const;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function renderLook(appearance: IAppearance) {
  const frame = render(appearance);
  const { cheeks, lash, makeup } = appearance;
  if (!cheeks || !lash || !makeup) throw new Error("renderLook needs every look control");
  const [lx, ly, lz] = direction(appearance);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const eyeX = x < 48 ? 30 : 66;
      const lid = Math.abs(x - eyeX) <= 7;
      const cheekX = x < 48 ? 28 : 68;
      const zone =
        lid && y >= 45 && y <= 47
          ? lash
          : lid && y >= 42 && y <= 44
            ? appearance.skin.map((s, c) => mix(s, LINER[c] as number, makeup.opacity))
            : lid && y >= 38 && y <= 41
              ? appearance.skin.map((s, c) => mix(s, makeup.color[c] as number, makeup.opacity))
              : Math.hypot(x - cheekX, y - 66) < 5
                ? appearance.skin.map((s, c) => s * mix(1, BLUSH[c] as number, cheeks.flush))
                : y >= 76 && y <= 80 && Math.abs(x - 48) >= 24 && Math.abs(x - 48) <= 34
                  ? appearance.skin.map((s) => s * (1 - 0.5 * cheeks.contour))
                  : undefined;
      if (!zone) continue;
      const u = (x - 48) / 41;
      const v = (64 - y) / 54;
      const nx = u * 0.82;
      const ny = v * 0.62;
      const nz = Math.sqrt(1 - u * u - v * v);
      const diffuse = Math.max(0, (nx * lx + ny * ly + nz * lz) / Math.hypot(nx, ny, nz));
      const offset = (y * width + x) * 4;
      for (const [channel, albedo] of zone.entries()) {
        const linear = albedo * (0.3 + 0.66 * diffuse);
        frame.data[offset + channel] = Math.round(255 * (1.055 * linear ** (1 / 2.4) - 0.055));
      }
    }
  }
  return frame;
}
const lookPatches = [
  ...patches,
  ...[30, 66].flatMap((x) => [46, 43, 39].map((y) => ({ x, y, radius: 1 }))),
  { x: 28, y: 66, radius: 2 },
  { x: 68, y: 66, radius: 2 },
  { x: 19, y: 78, radius: 1 },
  { x: 77, y: 78, radius: 1 },
];

describe("portrait look controls", () => {
  it("recovers cheek flush and contour, lash color and makeup color and opacity in five passes", async () => {
    const look: IAppearance = {
      ...wanted,
      cheeks: { flush: 0.55, contour: 0.4 },
      lash: [0.05, 0.03, 0.025],
      makeup: { color: [0.35, 0.18, 0.3], opacity: 0.6 },
    };
    const result = await solveAppearance({
      target: renderLook(look),
      patches: lookPatches,
      initial: {
        ...initial,
        cheeks: { flush: 0.2, contour: 0.1 },
        lash: [0.2, 0.15, 0.12],
        makeup: { color: [0.4, 0.3, 0.25], opacity: 0.3 },
      },
      render: renderLook,
    });
    const got = result.appearance;
    expect(Math.abs((got.cheeks?.flush ?? 0) - 0.55)).toBeLessThan(0.03);
    expect(Math.abs((got.cheeks?.contour ?? 0) - 0.4)).toBeLessThan(0.03);
    expect(Math.abs((got.makeup?.opacity ?? 0) - 0.6)).toBeLessThan(0.03);
    for (const [i, channel] of (got.lash ?? []).entries())
      expect(Math.abs(channel - (look.lash?.[i] ?? 0))).toBeLessThan(0.015);
    for (const [i, channel] of (got.makeup?.color ?? []).entries())
      expect(Math.abs(channel - (look.makeup?.color[i] ?? 0))).toBeLessThan(0.02);
    for (const material of ["skin", "lip", "iris"] as const)
      for (const [i, channel] of got[material].entries())
        expect(Math.abs(channel - (look[material][i] ?? 0))).toBeLessThan(0.015);
    expect(result.passErrors).toHaveLength(5);
    expect(result.passErrors.at(-1)).toBeLessThan(0.003);
  });

  it("keeps the base fit when the initial look has no optional controls", async () => {
    const result = await solveAppearance({ target: render(wanted), patches, initial, render });
    expect(Object.keys(result.appearance).sort()).toEqual(
      ["iris", "keyAzimuth", "keyElevation", "lip", "skin"].sort(),
    );
  });

  it("rejects an out-of-range look control", async () => {
    await expect(
      solveAppearance({
        target: render(wanted),
        patches,
        initial: { ...initial, makeup: { color: [0.4, 0.3, 0.25], opacity: 1.2 } },
        render,
      }),
    ).rejects.toThrow(/out of range/);
  });
});
