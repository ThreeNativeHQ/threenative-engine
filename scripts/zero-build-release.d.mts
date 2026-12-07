import type { IVerifiedZeroBuild } from "../packages/core/scripts/build-zero-build.mjs";

export interface IZeroBuildObject {
  key: string;
  file: string;
  type: string;
  cache: string;
  immutable: boolean;
  sha256?: string;
}
export interface IZeroBuildStore {
  get(key: string): Promise<Uint8Array | undefined>;
  createOnly(object: IZeroBuildObject): Promise<"created" | "exists">;
  put(object: IZeroBuildObject): Promise<void>;
}
export declare const WRITE_ONCE_PREREQUISITE: string;
export declare const CORS_POLICY: {
  rules: { allowed: { origins: string[]; methods: string[] }; maxAgeSeconds: number }[];
};
export declare function parseReleaseArgs(argv: readonly string[]): {
  mode: "dry-run" | "local" | "upload";
  bucket?: string;
  gateReport?: string;
};
export declare function releasePlan(version: string, stageDir?: string): IZeroBuildObject[];
export declare function stage(options?: {
  artifactDir?: string;
  stageDir?: string;
  version?: string;
  three?: string;
}): { verified: IVerifiedZeroBuild; plan: (IZeroBuildObject & { sha256: string })[] };
export declare function uploadRefusals(options: {
  verified: IVerifiedZeroBuild;
  bucket?: string;
  report?: unknown;
  env?: Record<string, string | undefined>;
}): string[];
export declare function publishObjects(
  store: IZeroBuildStore,
  plan: readonly (IZeroBuildObject & { sha256: string })[],
): Promise<{ key: string; action: "created" | "skipped" | "moved" }[]>;
export declare function withLocalLock<T>(dir: string, run: () => T | Promise<T>): Promise<T>;
export declare function wranglerLocalStore(
  bucket: string,
  persistTo: string,
  wrangler?: string[],
): IZeroBuildStore;
