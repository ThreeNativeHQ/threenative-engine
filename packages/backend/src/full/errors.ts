// One error type for every SDK failure. `code` is the server's code when the
// server answered (`rate_limited`, `name_taken`, ...).

const STATUS_CODES: Record<number, string> = {
  400: "invalid",
  401: "unauthorized",
  403: "denied",
  404: "not_found",
  409: "conflict",
  429: "rate_limited",
  503: "unavailable",
  504: "timeout",
};

function codeForStatus(status: number): string {
  return STATUS_CODES[status] ?? "internal";
}

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(header);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - Date.now());
}

/**
 * The only error the SDK throws. `code` is from the server envelope when there is one.
 *
 * @situation handle a full-host failure, including TN_BACKEND_UNSUPPORTED on the light host
 * @requires npm i @threenative/backend
 * @example if (error instanceof BackendFullError && error.code === "TN_BACKEND_UNSUPPORTED") showOfflineMode();
 */
export class BackendFullError extends Error {
  readonly code: string;
  /** HTTP status when a server answered. */
  readonly status: number | undefined;
  /** Server `Retry-After` in milliseconds when the response carried one. */
  readonly retryAfterMs: number | undefined;

  constructor(code: string, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = "BackendFullError";
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * The old name of `BackendFullError`.
 *
 * @deprecated Use `BackendFullError`.
 * @situation keep a game compiling that still imports the old name MmoError
 * @requires npm i @threenative/backend
 * @example if (error instanceof MmoError) showOfflineMode();
 */
export const MmoError = BackendFullError;
/** @deprecated Use `BackendFullError`. */
export type MmoError = BackendFullError;

/** A full-host feature called on the ThreeNative Backend light host, which does not serve it. */
export function unsupported(feature: string): BackendFullError {
  return new BackendFullError(
    "TN_BACKEND_UNSUPPORTED",
    `TN_BACKEND_UNSUPPORTED: ${feature} needs the ThreeNative Backend full host; the connected host is the light host`,
  );
}

/** Wraps a transport failure (`TN_NET_*` from `@threenative/core/net`) as an `BackendFullError`. */
export function transportError(error: unknown): BackendFullError {
  const message = error instanceof Error ? error.message : String(error);
  const code = message.startsWith("TN_NET_TIMEOUT") ? "timeout" : "unavailable";
  return new BackendFullError(code, message);
}

/** Reads the shared `{ code, message }` envelope from a failed response. */
export async function errorFromResponse(response: Response): Promise<BackendFullError> {
  const body: unknown = await response.json().catch(() => undefined);
  const envelope =
    typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const code = typeof envelope.code === "string" ? envelope.code : codeForStatus(response.status);
  const message =
    typeof envelope.message === "string"
      ? envelope.message
      : `request failed with ${response.status}`;
  return new BackendFullError(
    code,
    message,
    response.status,
    parseRetryAfter(response.headers.get("retry-after")),
  );
}
