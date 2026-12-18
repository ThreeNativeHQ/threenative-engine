import { normalStep } from "../normal.js";

type Rgb = readonly [number, number, number];

export interface IAppearanceCheeks {
  /** Blush strength from 0 to 1. */
  readonly flush: number;
  /** Shade depth under the zygoma from 0 to 1. */
  readonly contour: number;
}

export interface IAppearanceMakeup {
  /** Eye shadow color in linear RGB. */
  readonly color: Rgb;
  /** Coverage from 0 to 1 of the shadow and the renderer's liner. */
  readonly opacity: number;
}

export interface IAppearance {
  readonly keyAzimuth: number;
  readonly keyElevation: number;
  readonly skin: Rgb;
  readonly lip: Rgb;
  readonly iris: Rgb;
  readonly cheeks?: IAppearanceCheeks;
  readonly lash?: Rgb;
  readonly makeup?: IAppearanceMakeup;
}

interface IAppearanceFrame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

interface IPortraitPatch {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface IAppearanceOptions {
  readonly target: IAppearanceFrame;
  readonly patches: readonly IPortraitPatch[];
  readonly initial: IAppearance;
  readonly render: (appearance: IAppearance) => IAppearanceFrame | Promise<IAppearanceFrame>;
}

const channels = [0, 1, 2] as const;
const boundsOf = (i: number): readonly [number, number] =>
  i === 0 ? [-180, 180] : i === 1 ? [-30, 80] : [0, 1];

function pack(look: IAppearance) {
  const { cheeks, lash, makeup } = look;
  return [
    look.keyAzimuth,
    look.keyElevation,
    ...look.skin,
    ...look.lip,
    ...look.iris,
    ...(cheeks ? [cheeks.flush, cheeks.contour] : []),
    ...(lash ?? []),
    ...(makeup ? [...makeup.color, makeup.opacity] : []),
  ];
}

function measure(
  frame: IAppearanceFrame,
  width: number,
  height: number,
  patches: readonly IPortraitPatch[],
) {
  if (
    frame.width !== width ||
    frame.height !== height ||
    !(frame.data instanceof Uint8Array || frame.data instanceof Uint8ClampedArray) ||
    frame.data.length !== width * height * 4
  ) {
    throw new Error("Photometry frames must share the same RGBA8 dimensions");
  }
  const values = [];
  for (const { x, y, radius } of patches) {
    const samples: [number[], number[], number[]] = [[], [], []];
    for (let row = y - radius; row <= y + radius; row++) {
      for (let col = x - radius; col <= x + radius; col++) {
        const i = (row * width + col) * 4;
        if ((frame.data[i + 3] as number) < 200) continue;
        for (const c of channels) samples[c].push(frame.data[i + c] as number);
      }
    }
    if (samples[0].length < 0.85 * (2 * radius + 1) ** 2) return undefined;
    for (const sample of samples) {
      sample.sort((a, b) => a - b);
      values.push((sample[Math.floor((sample.length - 1) / 2)] as number) / 255);
    }
  }
  return Float64Array.from(values);
}

/** Unpacks `values` with the optional controls that `shape` has. */
function appearanceOf(values: Float64Array, shape: IAppearance): IAppearance {
  let i = 2;
  const next = () => values[i++] as number;
  const rgb = (): Rgb => [next(), next(), next()];
  const look: IAppearance = {
    keyAzimuth: (((((values[0] as number) + 180) % 360) + 360) % 360) - 180,
    keyElevation: values[1] as number,
    skin: rgb(),
    lip: rgb(),
    iris: rgb(),
  };
  const cheeks = shape.cheeks ? { flush: next(), contour: next() } : undefined;
  const lash = shape.lash ? rgb() : undefined;
  const makeup = shape.makeup ? { color: rgb(), opacity: next() } : undefined;
  return {
    ...look,
    ...(cheeks && { cheeks }),
    ...(lash && { lash }),
    ...(makeup && { makeup }),
  };
}

function bounded(i: number, value: number) {
  if (i === 0) return value;
  const [min, max] = boundsOf(i);
  return Math.min(max, Math.max(min, value));
}

function squaredError(residual: Float64Array) {
  return residual.reduce((sum, value) => sum + value ** 2, 0) / residual.length;
}

/**
 * Fit a studio key direction and skin, lip, iris, cheek, lash and makeup colors in five
 * render-feedback passes.
 * @situation Match a registered front portrait using an offscreen renderer.
 * @constraint Frames use matching top-left RGBA8 pixels and the same display transform. Supply
 * fixed visible patches over both cheeks, other skin, lip and iris, with exposure, camera and
 * light powers held fixed. Colors are linear RGB. Azimuth turns from +Z toward +X in degrees
 * and elevation rises toward +Y. Each pass renders probes and scores trial updates. The cheek,
 * lash and makeup controls join the fit only when `initial` has them; add patches that see each
 * one. Makeup opacity separates from its color only where the renderer also lays a known liner
 * color at the same opacity.
 * @requires npm i @threenative/metahuman
 * @example const match = await solveAppearance({ target, patches, initial, render });
 */
export async function solveAppearance({ target, patches, initial, render }: IAppearanceOptions) {
  const { width, height } = target;
  const fixed = patches.map(({ x, y, radius }) => ({ x, y, radius }));
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    fixed.length < 4 ||
    fixed.some(
      ({ x, y, radius }) =>
        ![x, y, radius].every(Number.isSafeInteger) ||
        radius < 0 ||
        x - radius < 0 ||
        y - radius < 0 ||
        x + radius >= width ||
        y + radius >= height,
    )
  ) {
    throw new Error("Photometry needs at least four in-frame portrait patches");
  }
  let values = Float64Array.from(pack(initial));
  if (
    [initial.skin, initial.lip, initial.iris, initial.lash, initial.makeup?.color].some(
      (rgb) => rgb && rgb.length !== 3,
    ) ||
    values.some((value, i) => {
      const [min, max] = boundsOf(i);
      return !(value >= min && value <= max);
    })
  ) {
    throw new Error("Photometry initial light or colors are out of range");
  }
  const goal = measure(target, width, height, fixed);
  if (!goal) throw new Error("Photometry target patches must be visible");

  const residualAt = async (candidate: Float64Array) => {
    const sampled = measure(await render(appearanceOf(candidate, initial)), width, height, fixed);
    return sampled?.map((value, i) => value - (goal[i] as number));
  };

  let residual = await residualAt(values);
  if (!residual) throw new Error("Photometry initial render patches must be visible");
  let error = squaredError(residual);
  const initialError = Math.sqrt(error);
  const passErrors = [];
  const weights = new Float64Array(residual.length).fill(1);
  for (let pass = 0; pass < 5; pass++) {
    const columns = [];
    for (let i = 0; i < values.length; i++) {
      const current = values[i] as number;
      const step = i < 2 ? 4 : 0.04;
      const probe = values.slice();
      const forward = bounded(i, current + step);
      const backward = bounded(i, current - step);
      probe[i] = forward - current >= current - backward ? forward : backward;
      const measured = await residualAt(probe);
      const delta = (probe[i] as number) - current;
      columns.push(
        residual.map((base, j) => (measured ? ((measured[j] as number) - base) / delta : 0)),
      );
    }
    const step = normalStep(columns, residual, weights);
    for (const gain of [1, 0.5, 0.25]) {
      const trial = values.map((value, i) => bounded(i, value + gain * (step[i] as number)));
      const measured = await residualAt(trial);
      if (!measured) continue;
      const trialError = squaredError(measured);
      if (trialError >= error) continue;
      values = trial;
      residual = measured;
      error = trialError;
      break;
    }
    passErrors.push(Math.sqrt(error));
  }
  return { appearance: appearanceOf(values, initial), initialError, passErrors };
}
