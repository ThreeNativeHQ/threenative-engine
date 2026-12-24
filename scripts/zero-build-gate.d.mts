export declare const ALL_MODES: readonly string[];
export declare const REPORT_SCHEMA: string;
export declare const FAILURE_PROBES: readonly string[];
export declare const STUB: RegExp;
export interface IGateExpected {
  sha256: string;
  version: string;
  three: string;
}
export interface IGateOptions {
  url?: string;
  modes: string[];
  out: string;
  artifactDir: string;
  expectSha256?: string;
  expectVersion?: string;
  guideMarkdown?: string;
}
export declare function guideExample(markdown?: string): string;
export declare function parseModes(value: string | undefined): string[];
export declare function parseGateArgs(argv: readonly string[]): IGateOptions;
export declare function qualificationOf(
  modes: readonly string[],
  published: boolean,
): "release" | "published" | "diagnostic";
export declare function requestAllowed(
  url: string,
  allowedOrigins: ReadonlySet<string>,
  fileUrl?: string,
): boolean;
export declare function hardwareAdapter(adapter: unknown): boolean;
/** True when the box stood more than 10 pixels higher after a tap than before it. */
export declare function jumped(
  moved: { readonly pixels: number; readonly y?: number },
  jump: { readonly pixels: number; readonly y?: number },
): boolean;
export declare function threeRevision(version: string): string;
export declare function armProblems(
  arm: unknown,
  expected: IGateExpected,
  qualification?: string,
): string[];
export declare function failureProblems(probe: unknown): string[];
export declare function validateGateReport(
  report: unknown,
  expected: IGateExpected,
  qualification?: "release" | "published" | "diagnostic",
): string[];
export declare function runGate(options: IGateOptions): Promise<unknown>;
