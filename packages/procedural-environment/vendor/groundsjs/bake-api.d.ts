import type { BufferGeometry, Camera, Group, Mesh, Texture, Vector3 } from "three";

/** A node of the donor's shader syntax tree; `op` names its kind and decides the other keys. */
export interface IRecipeNode {
  readonly op: string;
  readonly [key: string]: unknown;
}

export interface IRecipeFunction {
  readonly type: string;
  readonly parameters: readonly {
    readonly mode: "in" | "inout" | "out";
    readonly type: string;
    readonly name: string;
  }[];
  readonly body: readonly IRecipeNode[];
}

export interface IRecipe {
  readonly functions: ReadonlyMap<string, IRecipeFunction>;
  readonly globals: readonly {
    readonly name: string;
    readonly type: string;
    readonly count?: number;
    readonly storage: string;
    readonly value: IRecipeNode | null;
  }[];
  readonly fields: ReadonlyMap<string, string>;
}

export interface IGroundSurface {
  readonly name: string;
  readonly title: string;
  readonly family: string;
  readonly step: { readonly kind: string; readonly material: string; readonly hard: boolean };
  /** Set when the surface reads the donor's gravel or lawn maps. */
  readonly maps?: unknown;
  /** Its shader: the function that paints it, and the helpers that function calls. */
  readonly glsl: string;
  readonly pars?: string;
  /** Metres below the mesh at a point in the surface's own coordinates. */
  readonly depth?: (x: number, z: number) => number;
}

export interface IGroundTextures {
  readonly gravel: Texture;
  readonly gravelNormal: Texture;
  readonly lawn: Texture;
}

export type GroundWeather = Readonly<Record<string, unknown>>;

/** The part of the donor's options a bake passes. A preset spreads its own on top. */
export interface IGroundSurfaceOptions {
  readonly layers?: readonly (string | Readonly<Record<string, unknown>>)[];
  readonly size?: readonly [number, number];
  readonly centre?: readonly [number, number];
  readonly quality?: "high" | "medium" | "low";
  readonly textures?: IGroundTextures;
  readonly weather?: GroundWeather;
  readonly wetness?: number;
  readonly wear?: unknown;
  readonly sun?: Vector3;
  readonly [key: string]: unknown;
}

export interface IGroundLayer {
  readonly surface: IGroundSurface;
  readonly cos: number;
  readonly sin: number;
  readonly scale: number;
}

export interface IGround {
  readonly group: Group;
  readonly mesh: Mesh;
  readonly layers: readonly IGroundLayer[];
  update(camera: Camera): void;
  dispose(): void;
}

export function createSurfaces(options: IGroundSurfaceOptions): IGround;
export function createLitter(
  options: IGroundSurfaceOptions & {
    readonly bedType: string;
    readonly seed?: number;
    readonly density?: number;
  },
): IGround;
export function createStoneField(
  options: Omit<IGroundSurfaceOptions, "layers" | "centre"> & { readonly pattern: string },
): IGround;
export function getSurface(name: string): IGroundSurface;
export function surfaceNames(): string[];
export const groundPresets: Readonly<Record<string, IGroundSurfaceOptions>>;
export const HASH_GLSL: string;
export function swellNoise(x: number, z: number, salt: number): number;
export function hash4(i: number, j: number, salt: number): readonly number[];
export function readRecipe(
  source: string,
  defines?: Readonly<Record<string, string | number>>,
): IRecipe;
/** World coordinates in a layer's own turned and scaled frame. */
export function toLayer(layer: IGroundLayer, x: number, z: number): [number, number];
export function setLitterRange(geometry: BufferGeometry, count: number): void;
export const growthModes: readonly string[];
