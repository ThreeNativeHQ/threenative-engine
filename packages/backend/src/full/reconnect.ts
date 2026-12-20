// Reconnect timing (PRD-080, PRD-087): jittered exponential retries of up to
// 8 s per attempt, at most 5 tries and 60 s.

/** Stop trying once this long has passed without a session. */
export const RECONNECT_WINDOW_MS = 60_000;
/** Longest single retry delay. */
export const RECONNECT_MAX_DELAY_MS = 8_000;
/** Most reconnect attempts before the session fails for good (PRD-087). */
export const RECONNECT_MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 1_000;

/**
 * Retry delay for attempt 1, 2, ...: exponential up to 8 s, jittered over the
 * upper half so clients that dropped together do not retry in lockstep.
 *
 * @situation wait a jittered backoff before reconnecting to the full host
 * @requires npm i @threenative/backend
 * @example setTimeout(retry, reconnectDelay(attempt));
 */
export function reconnectDelay(attempt: number, random: number = Math.random()): number {
  const ceiling = Math.min(RECONNECT_MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1));
  return Math.round(ceiling * (0.5 + random * 0.5));
}

/**
 * Delay for a server retry hint (a queue ticket or `Retry-After`, PRD-103):
 * never before the hint, jittered up to 1.5 x so clients that got the same
 * hint do not retry in lockstep.
 *
 * @situation honor the full host's Retry-After hint with jitter
 * @requires npm i @threenative/backend
 * @example setTimeout(retry, retryAfterDelay(error.retryAfterMs ?? 1000));
 */
export function retryAfterDelay(hintMs: number, random: number = Math.random()): number {
  return Math.round(hintMs * (1 + random * 0.5));
}
