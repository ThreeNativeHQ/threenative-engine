export interface IImportMap {
  readonly imports: Readonly<Record<string, string>>;
}

export function absoluteImportMap(importMap: IImportMap, folderUrl: string): IImportMap;

export function singlePageHtml(options: {
  readonly folderUrl: string;
  readonly importMap: IImportMap;
  readonly css: string;
  readonly js: string;
  readonly title?: string;
  readonly assetsUrl?: string;
}): string;
