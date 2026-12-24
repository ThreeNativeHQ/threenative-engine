import { MARKER_HEADER } from "../protocol.js";
import { BackendFullError, errorFromResponse, unsupported } from "./errors.js";

export interface RequestOptions {
  method?: string;
  /** Login JWT, sent as `Authorization: Bearer`. */
  token?: string | null;
  /** JSON body. */
  body?: unknown;
  /** Time limit of the whole call, `HTTP_TIMEOUT_MS` without it. */
  timeoutMs?: number;
}

/** A call without a reply fails with `timeout` after this. */
export const HTTP_TIMEOUT_MS = 10_000;

/** Rejects with `timeout` when `task` takes longer; `task` itself goes on. */
export async function withTimeout<T>(task: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new BackendFullError("timeout", `no reply from ${what} in ${ms} ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([task, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** One JSON request against the HTTP API; every failure is an `BackendFullError`. */
export function request(url: string, options: RequestOptions = {}): Promise<unknown> {
  return withTimeout(send(url, options), options.timeoutMs ?? HTTP_TIMEOUT_MS, url);
}

async function send(url: string, options: RequestOptions): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await globalThis.fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (error) {
    throw new BackendFullError("network", error instanceof Error ? error.message : String(error));
  }
  // Only the light host (`handleBackend`) marks its answers, and it serves no full-host route.
  if (response.headers.has(MARKER_HEADER))
    // A same-origin apiUrl is relative: the base only lets `URL` parse it, the path is the url's own.
    throw unsupported(`${options.method ?? "GET"} ${new URL(url, "http://localhost").pathname}`);
  if (!response.ok) throw await errorFromResponse(response);
  if (response.status === 204) return undefined;
  return await response.json().catch(() => undefined);
}
