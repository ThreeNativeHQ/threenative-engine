export interface IImportMap {
  imports: Record<string, string>;
}
export declare function absoluteImportMap(importMap: IImportMap, folderUrl: string): IImportMap;
export declare function singlePageHtml(options: {
  folderUrl: string;
  importMap: IImportMap;
  css: string;
  js: string;
  title?: string;
  assetsUrl?: string;
}): string;
