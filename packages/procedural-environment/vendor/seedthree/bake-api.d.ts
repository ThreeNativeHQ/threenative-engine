import type { LOD, Object3D, Texture } from "three";

export interface ISeedThreeControlSchemaEntry {
  readonly key?: string;
  readonly path?: string;
  readonly name: string;
  readonly group: string;
  readonly type?: string;
  readonly default: number | boolean | string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: Record<string, number | boolean | string>;
}

export interface ISeedThreeSchema {
  readonly species: string;
  readonly name: string;
  readonly latin: string | null;
  readonly biome: string | null;
  readonly foliageType: string;
  readonly cactus: boolean;
  readonly generator: string;
  readonly shape: readonly ISeedThreeControlSchemaEntry[];
  readonly advanced: readonly ISeedThreeControlSchemaEntry[];
  readonly global: readonly ISeedThreeControlSchemaEntry[];
  readonly lod: readonly { readonly key: string; readonly name: string; readonly default: number | boolean; readonly min?: number; readonly max?: number; readonly step?: number; readonly type?: string; readonly temperateOnly?: boolean }[];
  readonly textures: readonly { readonly key: string; readonly name: string }[];
}

export interface ISeedThreeFruitSpec {
  readonly mesh: string;
  readonly material?: string;
  readonly atlas?: boolean;
  readonly placement?: string;
}

export interface ISeedThreeSpeciesConfig {
  readonly name: string;
  readonly latin?: string;
  readonly biome?: string;
  readonly foliageType?: string;
  readonly cactus?: boolean;
  readonly bark: string;
  readonly leaf: string;
  readonly corkBark?: string;
  readonly thatchBark?: string;
  readonly headBark?: string;
  readonly bloomMesh?: string;
  readonly fruit?: (ISeedThreeFruitSpec & Readonly<Record<string, unknown>>) | false;
  readonly foliage?: { readonly bunchMesh?: string; readonly bunchMaterial?: string; readonly bunchCount?: number; readonly [key: string]: unknown } | false;
  readonly controls?: readonly unknown[];
  readonly tileWorldSize?: number;
}

export interface ILoadTexOptions {
  readonly srgb?: boolean;
  readonly linear?: boolean;
}

export interface ISeedThreeBuildAssetsOptions {
  readonly species: string;
  readonly loadTexture: (path: string, options?: ILoadTexOptions) => Promise<Texture | null>;
  readonly loadModel: (path: string) => Promise<{ readonly scene: Object3D }>;
  readonly assetsDir?: string;
  readonly sunLight?: { readonly direction?: readonly number[]; readonly color?: readonly number[]; readonly intensity?: number };
  readonly coverageMips?: boolean;
}

export interface ISeedThreeGenerateOptions {
  readonly species: string;
  readonly seed?: number;
  readonly controls?: Record<string, unknown>;
  readonly lod?: Record<string, unknown>;
  readonly assets?: Record<string, unknown>;
  readonly placeholders?: boolean;
}

export interface ISeedThreeGenerateResult {
  readonly group: LOD;
  readonly stats?: Record<string, unknown>;
  readonly species?: ISeedThreeSpeciesConfig;
  readonly controls?: Record<string, unknown>;
}

export const SPECIES: Record<string, ISeedThreeSpeciesConfig>;
export const CROWN_SHAPES: readonly string[];
export function listSpecies(): { key: string; name: string; latin: string | null; biome: string | null; foliageType: string; cactus: boolean; generator: string }[];
export function getSchema(species: string): ISeedThreeSchema;
export function defaultControls(species: string): Record<string, unknown>;
export function buildAssets(options: ISeedThreeBuildAssetsOptions): Promise<Record<string, any>>;
export function generate(options: ISeedThreeGenerateOptions): ISeedThreeGenerateResult;
export function toPreset(species: string, seed: number, controls: Record<string, unknown>): unknown;
export function fromPreset(preset: unknown): { species: string; seed: number; controls: Record<string, unknown> };
export function statsOf(group: Object3D): Record<string, unknown>;

export interface IPlainMaterial {
  name?: string;
  color: {
    r: number;
    g: number;
    b: number;
    set(value: unknown): unknown;
    setRGB(r: number, g: number, b: number): unknown;
    copy(value: unknown): unknown;
    multiplyScalar(value: number): unknown;
  };
  emissive?: { set(value: unknown): unknown };
  emissiveIntensity?: number;
  roughness: number;
  metalness: number;
  normalScale?: { set(x: number, y: number): unknown; copy(value: unknown): unknown };
  side: number;
  alphaTest: number;
  transparent: boolean;
  opacity: number;
  userData: Record<string, any>;
  setValues(values: Record<string, unknown>): void;
}
export function engineMaterials(): (material: any, mesh?: any, context?: any) => IPlainMaterial;
export function exportGLB(group: Object3D, options?: Record<string, unknown>): Promise<Uint8Array | ArrayBuffer>;
export function switchDistances(options?: Record<string, unknown>): Record<string, unknown>;
export function prepareFruitGeometry(geometry: any): any;
export function makeFruitMaterial(material: any): any;
export function prepareBlooms(model: { scene: Group }): Record<string, any> | null;
export function applyCoverageMips(texture: Texture, options?: Record<string, unknown>): void;
