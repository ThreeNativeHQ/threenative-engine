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
  thirdParty: IZeroBuildThirdParty[];
}
export interface IZeroBuildThirdParty {
  name: string;
  version: string;
  license: string;
  licenseFiles: string[];
  sha256: string;
}
export declare const ZERO_BUILD_NOTICES: string;
export declare function bundledThirdParty(
  inputs: Record<string, unknown>,
  cwd?: string,
): (Omit<IZeroBuildThirdParty, "sha256"> & { text: string })[];
export declare function renderNotices(
  version: string,
  packages: readonly { name: string; version: string; license: string; text: string }[],
  intro?: readonly string[],
): string;
export declare function noticeProblems(
  manifest: unknown,
  noticesText: string | undefined,
): string[];
export declare function buildZeroBuild(options?: { outdir?: string }): Promise<IZeroBuildManifest>;
export declare const ZERO_BUILD_MANIFEST: string;
export declare const THREE_PATCH_MARKER: string;
export declare function sha256Of(bytes: Uint8Array | string): string;
export declare function installedThreeVersion(): string;
export declare function artifactVersion(): string;
export declare const ARTIFACT_PACKAGE_ROOT: string;
export declare const ARTIFACT_PACKAGE_NAME: string;
export interface IVerifiedZeroBuild {
  sha256: string;
  bytes: number;
  version: string;
  three: string;
}
export declare function verifyZeroBuildArtifact(
  dir: string,
  expected?: { version?: string; three?: string; sha256?: string },
): IVerifiedZeroBuild;
