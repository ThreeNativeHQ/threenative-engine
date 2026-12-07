/**
 * Whether three's WebGPU renderer draws this frame, from the drawn frames the GPU has not reported done.
 *
 * The owned engine's gate, ported (`packages/runtime-native/src/engine/renderer/frame_gate.h`): Chromium queues
 * submitted frames without bound, so a page whose rAF outruns the GPU blocks inside a submit until the command
 * buffer drains (measured on the hitch lab, `engine: "threejs"`, uncapped: 40-80 ms main-thread stalls in
 * `CommandBufferHelper::WaitForAvailableEntries`). Declining a frame there keeps the last one on the canvas and
 * the main thread free, the way a display's own pacing would.
 *
 * It reads the age of the oldest unfinished frame against how late the work-done signal normally reaches the page
 * (learned from frames that complete) plus `BEHIND_INTERVALS` of the loop's own interval, and caps the queue at
 * `MAX_FRAMES` whatever the ages say. Until a frame completes the learned delay is zero: the plain age rule.
 */
const BEHIND_INTERVALS = 4;
const MAX_FRAMES = 6;

export class FrameGate {
  #frames: Array<{ serial: number; submittedMs: number }> = [];
  #completed = 0;
  #serial = 0;
  #intervalMs = 1000 / 60;
  #signalDelayMs = 0;
  #lastAttemptMs = -1;
  skips = 0;

  constructor(private readonly workDone: () => Promise<unknown>) {}

  /** Once per frame attempt, before the draw: true declines the frame. */
  decline(nowMs: number): boolean {
    if (this.#lastAttemptMs >= 0 && nowMs > this.#lastAttemptMs)
      this.#intervalMs +=
        0.1 * (Math.min(100, Math.max(1, nowMs - this.#lastAttemptMs)) - this.#intervalMs);
    this.#lastAttemptMs = nowMs;
    this.#learn(nowMs);
    const frames = this.#frames;
    const behind =
      frames.length >= MAX_FRAMES ||
      (frames.length >= 2 &&
        nowMs - (frames[0] as { submittedMs: number }).submittedMs >
          this.#signalDelayMs + BEHIND_INTERVALS * this.#intervalMs);
    if (behind) this.skips += 1;
    return behind;
  }

  /** After a drawn frame's submit. */
  submitted(nowMs: number): void {
    const serial = ++this.#serial;
    this.#frames.push({ serial, submittedMs: nowMs });
    this.workDone().then(
      () => {
        if (serial > this.#completed) this.#completed = serial;
      },
      // A lost device rejects; the frame will never finish, and the cap keeps the queue bounded.
      () => undefined,
    );
  }

  get unfinished(): number {
    return this.#frames.length;
  }

  #learn(nowMs: number): void {
    let delayMs = -1;
    while (
      this.#frames.length > 0 &&
      (this.#frames[0] as { serial: number }).serial <= this.#completed
    )
      delayMs = nowMs - (this.#frames.shift() as { submittedMs: number }).submittedMs;
    if (delayMs < 0) return;
    this.#signalDelayMs += 0.1 * (Math.min(1000, Math.max(0, delayMs)) - this.#signalDelayMs);
  }
}
