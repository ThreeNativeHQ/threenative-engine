export declare const ZERO_BUILD_DIR: string;
export declare const ZERO_BUILD_ENTRY: string;
export declare const NODE_ONLY_PACKAGES: readonly string[];
export declare function graphViolations(inputs: Record<string, unknown>): string[];
export interface IZeroBuildManifest {
  name: string;
  version: string;
  entry: string;
  three: string;
  threePatched: boolean;
  files: { path: string; bytes: number; sha256: string }[];
}
export declare function buildZeroBuild(options?: { outdir?: string }): Promise<IZeroBuildManifest>;
