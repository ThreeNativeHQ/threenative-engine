export interface ICohortManifest {
  readonly name: string;
  readonly version: string;
}

export function cohortManifests(root?: string): readonly ICohortManifest[];
export function cohortPublished(
  root?: string,
  has?: (name: string, version: string) => boolean,
): boolean;
