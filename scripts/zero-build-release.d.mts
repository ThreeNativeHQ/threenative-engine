export interface IZeroBuildObject {
  key: string;
  file: string;
  type: string;
  cache: string;
}
export declare const CORS_POLICY: {
  rules: { allowed: { origins: string[]; methods: string[] }; maxAgeSeconds: number }[];
};
export declare function releasePlan(
  manifest: {
    version: string;
    entry: string;
    files: { path: string; bytes: number; sha256: string }[];
  },
  stageDir?: string,
): IZeroBuildObject[];
