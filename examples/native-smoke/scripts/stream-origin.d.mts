export interface IStreamOrigin {
  port: number;
  url: string;
  close(): Promise<void>;
}

export interface IStreamOriginOptions {
  port?: number;
  host?: string;
  dir: string;
}

export function ensureSongs(dir: string): Promise<void>;

export function startStreamOrigin(options: IStreamOriginOptions): Promise<IStreamOrigin>;
