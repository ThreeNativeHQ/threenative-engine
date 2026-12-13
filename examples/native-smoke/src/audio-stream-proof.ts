/**
 * PRD-979 proof: `AudioBus.stream` against the gated origin in `scripts/stream-origin.mjs`.
 *
 * The songs repeat a 10 s pattern whose second k is a 300 + 100k Hz tone. A probe on the mixed
 * output posts the tone it hears to the origin, and the origin withholds everything past the first
 * 64 KiB until that probe hears the opening tone. The game reads the origin's record back and
 * publishes one boolean per claim, so a completed request, a moving clock or silence cannot pass.
 *
 * Configuration is a query string: `?check=play|failures|bounded&source=url|asset|file&song=20&ranges=1`
 * (`&resume=1` adds a background and foreground to `play`, driven by an Android `lifecycle` step)
 * on the page, `globalThis.__THREENATIVE_AUDIO_STREAM__` in a worker, `TN_AUDIO_STREAM` natively.
 *
 * `source=file` reads a plain relative path (`.stream-fixture/`, copied beside a native bundle).
 * Nothing withholds a local file, so its gate is the stream's own read count when the opening
 * tone is heard: at most the first 64 KiB read plus one more. The probe still reports to the origin.
 */
import { AudioBus, type IAudioStream, type ICtx, Scene, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";

declare const __TN_PLAYTEST_ENABLED__: boolean;

export interface IStreamProofState extends Record<string, unknown> {
  check: string;
  phase: string;
  run: string;
  error: string;
  /** AC-1: the opening tone was heard while the origin still withheld the song. */
  toneBeforeGate: boolean;
  /** Milliseconds from prefix delivery (or unlock, whichever is later) to the tone. */
  toneLatencyMs: number;
  bytesAtGate: number;
  /** AC-3: every tone heard follows the last one in song order: no skip, no replay. */
  sequenceContiguous: boolean;
  tonesHeard: number;
  mutedSilent: boolean;
  pausedSilent: boolean;
  starvationRecovered: boolean;
  loopedOnce: boolean;
  stopReleased: boolean;
  /** AC-7 (`resume=1`): the mixer clock stood still while the app was in the background. */
  backgroundSilent: boolean;
  /** AC-7: the tone after foregrounding continues the song where it stopped: no skip, no replay. */
  resumedInOrder: boolean;
  playOk: boolean;
  /** AC-4 cases. */
  stopDuringStartup: boolean;
  deniedRejected: boolean;
  corruptRejected: boolean;
  cutRejected: boolean;
  disposeReleased: boolean;
  failuresOk: boolean;
  /** AC-2 numbers and their verdict. */
  peakEncodedBytes: number;
  peakBufferedSeconds: number;
  peakLiveBytes: number;
  bytesSent: number;
  bytesRead: number;
  framesOut: number;
  boundedOk: boolean;
}

interface IReading {
  readonly t: number;
  readonly k: number | null;
  readonly db: number;
}

interface IOriginStats {
  readonly requests: ReadonlyArray<{ readonly at: number; readonly status: number }>;
  readonly bytesSent: number;
  readonly prefixSentAt: number | null;
  readonly gateOpenedAt: number | null;
  readonly bytesAtGateOpen: number | null;
  readonly active: number;
  readonly closedEarly: number;
  readonly readings: readonly IReading[];
}

const TONE_FLOOR_DB = -60;
/** `source=file`: the first 64 KiB read plus one more read of the stream's 64 KiB buffer. */
const FILE_GATE_BYTES = 2 * 64 * 1024;

function readConfig(): URLSearchParams {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env?.TN_AUDIO_STREAM;
  const global = (globalThis as { __THREENATIVE_AUDIO_STREAM__?: unknown })
    .__THREENATIVE_AUDIO_STREAM__;
  const text =
    env ?? (typeof global === "string" ? global : undefined) ?? globalThis.location?.search ?? "";
  return new URLSearchParams(text);
}

export function newRunId(): string {
  return `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/**
 * Listen to `tap` and post each reading to the origin; open the gate on the first opening tone.
 * Runs in the game on the main thread, and on the page for a worker game (which has no analyser).
 */
export function startToneProbe(
  context: BaseAudioContext,
  tap: AudioNode,
  origin: string,
  run: string,
  onOpen?: () => void,
): () => void {
  const analyser = context.createAnalyser();
  analyser.fftSize = 8192;
  analyser.smoothingTimeConstant = 0;
  tap.connect(analyser);
  const bins = new Float32Array(analyser.frequencyBinCount);
  const binHz = context.sampleRate / analyser.fftSize;
  let batch: IReading[] = [];
  let gateOpened = false;
  let previous: number | null = null;
  const sample = setInterval(() => {
    analyser.getFloatFrequencyData(bins);
    let best = 0;
    for (let bin = Math.floor(250 / binHz); bin < Math.ceil(1300 / binHz); bin += 1)
      if ((bins[bin] as number) > (bins[best] as number) || best === 0) best = bin;
    const hz = best * binHz;
    const db = bins[best] as number;
    const nearest = Math.round((hz - 300) / 100);
    const k =
      db > TONE_FLOOR_DB &&
      nearest >= 0 &&
      nearest <= 9 &&
      Math.abs(hz - (300 + 100 * nearest)) < 25
        ? nearest
        : null;
    batch.push({ db: Math.round(db), k, t: Date.now() });
    // Two readings in a row, so a transition between tones is never mistaken for the opening one.
    if (!gateOpened && k === 0 && previous === 0) {
      gateOpened = true;
      onOpen?.();
      void fetch(`${origin}/gate/${run}/open`, {
        body: JSON.stringify({ heardAt: Date.now() }),
        method: "POST",
      });
    }
    previous = k;
  }, 50);
  const flush = setInterval(() => {
    if (batch.length === 0) return;
    const body = JSON.stringify(batch);
    batch = [];
    void fetch(`${origin}/probe/${run}`, { body, method: "POST" }).catch(() => undefined);
  }, 250);
  return () => {
    clearInterval(sample);
    clearInterval(flush);
    tap.disconnect(analyser);
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function stats(origin: string, run: string): Promise<IOriginStats> {
  const response = await fetch(`${origin}/stats/${run}`, { cache: "no-store" });
  return (await response.json()) as IOriginStats;
}

/** Tones in the order they were heard, each kept only when two readings in a row agree. */
function heardTones(readings: readonly IReading[], from = 0, to = Number.POSITIVE_INFINITY) {
  const tones: Array<{ k: number; t: number }> = [];
  let previous: number | null = null;
  for (const reading of readings) {
    if (reading.t < from || reading.t > to) continue;
    if (reading.k !== null && reading.k === previous && tones.at(-1)?.k !== reading.k)
      tones.push({ k: reading.k, t: reading.t });
    previous = reading.k;
  }
  return tones;
}

function silentBetween(readings: readonly IReading[], from: number, to: number): boolean {
  const inside = readings.filter((reading) => reading.t >= from && reading.t <= to);
  return inside.length >= 5 && inside.every((reading) => reading.k === null);
}

interface IAway {
  readonly hiddenAt: number;
  readonly visibleAt: number;
  /** How far the mixer clock moved while the app was away, in seconds. */
  readonly clockAdvance: number;
}

/**
 * Wait for one background and foreground of the app, driven from outside (a playtest `lifecycle`
 * step), and read the mixer clock across it. A 50 ms tick keeps the last (time, clock) pair: the
 * Android host parks JavaScript while away and delivers `hidden` only on return, so the last tick
 * before `hidden` marks when the app left. A clock that moved while away means the mix played on.
 */
async function awayOnce(
  ctx: ICtx<IStreamProofState>,
  bus: AudioBus,
  config: URLSearchParams,
): Promise<IAway | undefined> {
  if (config.get("resume") !== "1") return undefined;
  const doc = globalThis.document as Document | undefined;
  if (typeof doc?.addEventListener !== "function")
    throw new Error("this runtime has no document visibilitychange to observe a background.");
  const context = bus.listener.context;
  const read = () => ({ clock: context.currentTime, t: Date.now() });
  let last = read();
  const tick = setInterval(() => {
    last = read();
  }, 50);
  let hidden: { t: number; clock: number } | undefined;
  let visible: { t: number; clock: number } | undefined;
  const listener = () => {
    if (doc.hidden) hidden ??= last;
    else if (hidden !== undefined) visible ??= read();
  };
  doc.addEventListener("visibilitychange", listener);
  ctx.state.set({ phase: "background-ready" });
  await waitFor(
    async () => visible,
    (value) => value !== undefined,
    90_000,
  );
  clearInterval(tick);
  doc.removeEventListener("visibilitychange", listener);
  if (hidden === undefined || visible === undefined)
    throw new Error("no background and foreground were observed within 90 s");
  ctx.state.set({ phase: "resumed" });
  await sleep(4_000);
  return { clockAdvance: visible.clock - hidden.clock, hiddenAt: hidden.t, visibleAt: visible.t };
}

/** Silent while away (the clock held), then the song continues in order across the gap. */
function judgeResume(readings: readonly IReading[], away: IAway | undefined) {
  if (away === undefined) return { record: {}, state: {} };
  const awayMs = away.visibleAt - away.hiddenAt;
  const before = heardTones(readings, away.hiddenAt - 4_000, away.hiddenAt);
  const after = heardTones(readings, away.visibleAt, away.visibleAt + 4_000);
  const across = heardTones(readings, away.hiddenAt - 4_000, away.visibleAt + 4_000);
  const silent =
    // A mix that played on would move the clock by the whole time away; allow one tick of slack.
    awayMs >= 500 &&
    away.clockAdvance >= 0 &&
    away.clockAdvance <= Math.min(0.25, awayMs / 2_000) &&
    heardTones(readings, away.hiddenAt + 300, away.visibleAt).length === 0;
  const inOrder =
    before.length >= 2 &&
    after.length >= 3 &&
    across.every(
      (tone, index) => index === 0 || tone.k === ((across[index - 1]?.k ?? -1) + 1) % 10,
    );
  return {
    record: {
      resume: {
        after: after.map((tone) => tone.k).join(""),
        awayMs,
        before: before.map((tone) => tone.k).join(""),
        clockAdvance: Number(away.clockAdvance.toFixed(3)),
      },
    },
    state: { backgroundSilent: silent, resumedInOrder: inOrder },
  };
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, ms: number) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > until) return value;
    await sleep(200);
  }
}

/** Resolves on the first user gesture where `AudioBus` listens for one (window, or a worker's input target). */
function gesture(): Promise<void> {
  const host = globalThis as {
    window?: EventTarget;
    __tnGamePlatform?: { inputTarget?: EventTarget };
  };
  const target = host.window ?? host.__tnGamePlatform?.inputTarget;
  if (target === undefined) return Promise.reject(new Error("no gesture target on this host"));
  return new Promise((resolve) => {
    const events = ["keydown", "pointerdown", "touchstart"] as const;
    const done = () => {
      for (const event of events) target.removeEventListener(event, done);
      resolve();
    };
    for (const event of events) target.addEventListener(event, done);
  });
}

class StreamProof extends Scene<IStreamProofState> {
  static override readonly initialState: IStreamProofState = {
    backgroundSilent: false,
    boundedOk: false,
    bytesAtGate: -1,
    bytesRead: -1,
    bytesSent: -1,
    check: "",
    corruptRejected: false,
    cutRejected: false,
    deniedRejected: false,
    disposeReleased: false,
    error: "",
    failuresOk: false,
    framesOut: 0,
    loopedOnce: false,
    mutedSilent: false,
    pausedSilent: false,
    peakBufferedSeconds: -1,
    peakEncodedBytes: -1,
    peakLiveBytes: -1,
    phase: "boot",
    resumedInOrder: false,
    playOk: false,
    run: "",
    sequenceContiguous: false,
    starvationRecovered: false,
    stopDuringStartup: false,
    stopReleased: false,
    toneBeforeGate: false,
    toneLatencyMs: -1,
    tonesHeard: 0,
  };

  #bus: AudioBus | undefined;
  #stopProbe: (() => void) | undefined;
  #exited = false;

  override enter(ctx: ICtx<IStreamProofState>): void {
    const config = readConfig();
    const check = config.get("check") ?? "play";
    const origin = config.get("origin") ?? "http://127.0.0.1:5184";
    ctx.state.set({ check });
    const run = async () => {
      if (check === "play") await this.#play(ctx, config, origin);
      else if (check === "failures") await this.#failures(ctx, config, origin);
      else if (check === "bounded") await this.#bounded(ctx, config, origin);
      else throw new Error(`unknown check '${check}'`);
    };
    run().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      ctx.state.set({ error: message, phase: "error" });
      console.error(`TN_AUDIO_STREAM_PROOF_FAIL:${message}`);
    });
  }

  override exit(): void {
    this.#exited = true;
    this.#stopProbe?.();
    this.#bus?.dispose();
  }

  #source(config: URLSearchParams, origin: string, run: string, extra: string): string {
    const song = config.get("song") ?? "20";
    if (config.get("source") === "file") {
      // The failure cases read prepared files: missing, one corrupted byte, cut short.
      const fail = /fail=(\w+)/u.exec(extra)?.[1];
      const name =
        fail === undefined ? `song-${song}` : fail === "403" ? "song-missing" : `song-20-${fail}`;
      // `dir`: Android packaging drops dot-directories from APK assets, so it ships them elsewhere.
      return `${config.get("dir") ?? ".stream-fixture"}/${name}.ogg`;
    }
    const query = `run=${run}&ranges=${config.get("ranges") ?? "1"}${extra}`;
    // `asset` is a game-relative path: the page origin proxies it (vite.config.ts), a native host
    // resolves it against its packaged assets.
    return config.get("source") === "asset"
      ? `stream-origin/song/song-${song}.ogg?${query}`
      : `${origin}/song/song-${song}.ogg?${query}`;
  }

  /** A bus with the output probe on it, unless the page already probes (worker). */
  #openBus(
    ctx: ICtx<IStreamProofState>,
    origin: string,
    run: string,
    onOpen?: () => void,
  ): AudioBus {
    const bus = new AudioBus({ camera: ctx.camera });
    this.#bus = bus;
    const context = bus.listener.context as BaseAudioContext & { createAnalyser?: unknown };
    const pageProbes =
      (globalThis as { __THREENATIVE_AUDIO_STREAM_PAGE_PROBE__?: unknown })
        .__THREENATIVE_AUDIO_STREAM_PAGE_PROBE__ === true;
    if (!pageProbes) {
      if (typeof context.createAnalyser !== "function")
        throw new Error("this runtime has no AnalyserNode to observe the mix.");
      this.#stopProbe = startToneProbe(context, bus.listener.getInput(), origin, run, onOpen);
    }
    return bus;
  }

  async #play(ctx: ICtx<IStreamProofState>, config: URLSearchParams, origin: string) {
    const run = config.get("run") ?? newRunId();
    const local = config.get("source") === "file";
    ctx.state.set({ phase: "starting", run });
    const reader = { bytesRead: () => -1 };
    let readAtTone = -1;
    const bus = this.#openBus(ctx, origin, run, () => {
      readAtTone = reader.bytesRead();
    });
    const startedAt = Date.now();
    // Paced at 1.5x the song's 128 kbps, so the forced stall below drains the client and starves it.
    const stream = bus.stream(this.#source(config, origin, run, "&gate=1&rate=24000"), {
      loop: true,
    });
    reader.bytesRead = () => stream.stats.bytesRead;
    // AC-1: the opening tone, while the origin holds everything past the prefix.
    const opened = await waitFor(
      () => stats(origin, run),
      (value) => value.gateOpenedAt !== null,
      30_000,
    );
    const prefixAt = local ? startedAt : opened.prefixSentAt;
    if (opened.gateOpenedAt === null || prefixAt === null)
      throw new Error("the probe never heard the opening tone");
    const bytesAtGate = local ? readAtTone : (opened.bytesAtGateOpen ?? -1);
    const latency = opened.gateOpenedAt - Math.max(prefixAt, this.#unlockedAt(opened));
    const gateHeld = local
      ? bytesAtGate > 0 && bytesAtGate <= FILE_GATE_BYTES
      : bytesAtGate === 65_536;
    ctx.state.set({
      bytesAtGate,
      phase: "gate-open",
      toneBeforeGate: gateHeld && latency <= 5_000,
      toneLatencyMs: latency,
    });

    // AC-3: gain to zero, pause, forced starvation, then one loop boundary.
    await sleep(1_500);
    const muteFrom = Date.now();
    bus.setVolume(0);
    await sleep(1_500);
    const muteTo = Date.now();
    bus.setVolume(1);
    await sleep(1_000);
    const pauseFrom = Date.now();
    bus.pause();
    await sleep(1_500);
    const pauseTo = Date.now();
    bus.resume();
    await sleep(1_000);
    // A local file has no transfer to stall, so starvation is a URL-only claim.
    if (!local) {
      ctx.state.set({ phase: "starving" });
      await fetch(`${origin}/stall/${run}`, {
        body: JSON.stringify({ ms: 12_000 }),
        method: "POST",
      });
      await waitFor(
        async () => stream.stats.starvations,
        (starvations) => starvations > 0,
        15_000,
      );
    }
    const starvedAt = Date.now();
    // Song is 20 s: play past the loop boundary.
    await waitFor(
      async () => stream.stats.loops,
      (loops) => loops > 0,
      40_000,
    );
    await sleep(4_000);
    // AC-7: the scenario sends the app to the background and back while the song plays.
    const away = await awayOnce(ctx, bus, config);
    ctx.state.set({ phase: "stopping" });
    stream.stop();
    await stream.finished;
    const stoppedAt = Date.now();
    await sleep(1_500);
    const final = await stats(origin, run);
    const readings = final.readings;
    // Muting hides the tones that play under it, so contiguity is judged on each side of it.
    // A pause holds the cursor and a starvation must too, so neither may break the sequence.
    const before = heardTones(readings, opened.gateOpenedAt - 5_000, muteFrom);
    const after = heardTones(readings, muteTo + 300);
    const tones = [...before, ...after];
    const contiguous =
      before.length >= 2 &&
      after.length >= 10 &&
      [before, after].every((segment) =>
        segment.every(
          (tone, index) => index === 0 || tone.k === ((segment[index - 1]?.k ?? -1) + 1) % 10,
        ),
      );
    const afterStarve = heardTones(readings, starvedAt);
    const mutedSilent = silentBetween(readings, muteFrom + 300, muteTo);
    const pausedSilent = silentBetween(readings, pauseFrom + 300, pauseTo);
    const starvationRecovered = stream.stats.starvations > 0 && afterStarve.length >= 3;
    const loopedOnce =
      stream.stats.loops >= 1 &&
      (local
        ? stream.stats.requests === 2
        : final.requests.length === 2 &&
          final.requests.every((r) => r.status === 200 || r.status === 206));
    const lateRequests = final.requests.filter((request) => request.at > stoppedAt).length;
    const lateSound = heardTones(readings, stoppedAt + 300).length;
    const stopReleased =
      stream.state === "stopped" && final.active === 0 && lateRequests === 0 && lateSound === 0;
    const resume = judgeResume(readings, away);
    const state = {
      ...resume.state,
      loopedOnce,
      mutedSilent,
      pausedSilent,
      sequenceContiguous: contiguous,
      ...(local ? {} : { starvationRecovered }),
      stopReleased,
      tonesHeard: tones.length,
    };
    const toneBeforeGate = ctx.state.getState().toneBeforeGate;
    const playOk = toneBeforeGate && Object.values(state).every((value) => value !== false);
    console.info(
      `TN_AUDIO_STREAM_PROOF:${JSON.stringify({ ...state, bytesAtGate, latency, playOk, ...resume.record, stats: stream.stats, tones: tones.map((tone) => tone.k).join("") })}`,
    );
    ctx.state.set({ ...state, phase: "done", playOk });
  }

  /**
   * When the context started running: the analyser reads -Infinity dB on a suspended context, so
   * the first finite reading marks the unlock. The origin times its prefix, and the bus may unlock
   * after it; output can only start at the later of the two.
   */
  #unlockedAt(opened: IOriginStats): number {
    const first = opened.readings.find((reading) => reading.db > -200);
    return first?.t ?? 0;
  }

  async #failures(ctx: ICtx<IStreamProofState>, config: URLSearchParams, origin: string) {
    const base = config.get("run") ?? newRunId();
    ctx.state.set({ phase: "failures", run: base });
    const bus = this.#openBus(ctx, origin, base);
    // After each terminal result nothing may sound: one window per case, from 300 ms past it.
    const quiet: Array<[number, number]> = [];
    const terminal = async (stream: IAudioStream) => {
      const error = await stream.finished.then(
        () => undefined,
        (failure: Error) => failure,
      );
      const at = Date.now() + 300;
      quiet.push([at, at + 700]);
      return error;
    };

    const local = config.get("source") === "file";
    // Stop while the start is still waiting on the withheld song (a local file: before any output).
    if (local) {
      // After the scenario's unlock gesture and the first finite probe reading, so the stop races a
      // playable start. A native context runs before the gesture, and a local failure settles in
      // milliseconds: without the gesture wait, this claim was true before the scenario began.
      await gesture();
      await waitFor(
        async () => this.#unlockedAt(await stats(origin, base)),
        (at) => at > 0,
        15_000,
      );
      const stream = bus.stream(this.#source(config, origin, `${base}-stop`, ""));
      await sleep(0);
      stream.stop();
      const error = await terminal(stream);
      ctx.state.set({
        stopDuringStartup:
          error === undefined &&
          stream.state === "stopped" &&
          stream.stats.framesOut === 0 &&
          stream.stats.bytesRead <= FILE_GATE_BYTES,
      });
    } else {
      const run = `${base}-stop`;
      const stream = bus.stream(this.#source(config, origin, run, "&gate=1"));
      await waitFor(
        () => stats(origin, run),
        (value) => value.prefixSentAt !== null,
        10_000,
      );
      await sleep(300);
      stream.stop();
      const error = await terminal(stream);
      await fetch(`${origin}/gate/${run}/open`, { method: "POST" });
      await sleep(1_000);
      const after = await stats(origin, run);
      ctx.state.set({
        stopDuringStartup:
          error === undefined &&
          stream.state === "stopped" &&
          after.active === 0 &&
          after.requests.length === 1 &&
          after.bytesSent < 65_536 * 3,
      });
    }

    const rejects = async (extra: string, pattern: RegExp) => {
      const run = `${base}-${extra.replace(/\W/gu, "")}`;
      const stream = bus.stream(this.#source(config, origin, run, `&gate=0${extra}`), {
        loop: false,
      });
      const error = await terminal(stream);
      const settledAt = Date.now();
      await sleep(1_000);
      const after = await stats(origin, run);
      const ok =
        error !== undefined &&
        pattern.test(error.message) &&
        !error.message.includes("run=") &&
        stream.state === "failed" &&
        (local ||
          (after.active === 0 &&
            after.requests.length === 1 &&
            after.requests.every((request) => request.at <= settledAt)));
      if (!ok) console.warn(`TN_AUDIO_STREAM_CASE:${extra}:${error?.message ?? "resolved"}`);
      return ok;
    };
    // A missing local file is refused by whichever layer sees it first: the native host refuses
    // the read; Vite's dev server answers its HTML fallback, which is not an Ogg stream.
    const denied = local ? /HTTP 404|File read error|not an Ogg stream/u : /HTTP 403/u;
    ctx.state.set({ deniedRejected: await rejects("&fail=403", denied) });
    ctx.state.set({ corruptRejected: await rejects("&fail=corrupt", /checksum|corrupt|decode/iu) });
    ctx.state.set({ cutRejected: await rejects("&fail=cut", /interrupted|truncated/u) });

    // Disposing the bus ends a stream that is mid-transfer (a local file: mid-read, once playing).
    {
      const run = `${base}-dispose`;
      const stream = bus.stream(this.#source(config, origin, run, "&gate=1"));
      if (local)
        await waitFor(
          async () => stream.stats.firstOutputAt,
          (at) => at !== undefined,
          10_000,
        );
      else
        await waitFor(
          () => stats(origin, run),
          (value) => value.prefixSentAt !== null,
          10_000,
        );
      bus.dispose();
      this.#bus = undefined;
      const readAtDispose = stream.stats.bytesRead;
      const error = await terminal(stream);
      await sleep(1_500);
      const after = await stats(origin, run);
      ctx.state.set({
        disposeReleased:
          error === undefined &&
          stream.state === "stopped" &&
          after.active === 0 &&
          (!local || stream.stats.bytesRead === readAtDispose),
      });
    }
    // Late sound: the probe heard nothing once every case had ended.
    const probe = await stats(origin, base);
    const state = ctx.state.getState();
    const failuresOk =
      state.stopDuringStartup &&
      state.deniedRejected &&
      state.corruptRejected &&
      state.cutRejected &&
      state.disposeReleased &&
      quiet.length === 5 &&
      quiet.every(([from, to]) => silentBetween(probe.readings, from, to));
    console.info(`TN_AUDIO_STREAM_FAILURES:${JSON.stringify({ ...state, failuresOk })}`);
    ctx.state.set({ failuresOk, phase: "done" });
  }

  async #bounded(ctx: ICtx<IStreamProofState>, config: URLSearchParams, origin: string) {
    const run = config.get("run") ?? newRunId();
    ctx.state.set({ phase: "bounded", run });
    const bus = this.#openBus(ctx, origin, run);
    const stream = bus.stream(this.#source(config, origin, run, "&gate=0"), { loop: false });
    await waitFor(
      async () => stream.stats.firstOutputAt,
      (at) => at !== undefined,
      30_000,
    );
    const seconds = Number(config.get("seconds") ?? "60");
    await sleep(seconds * 1_000);
    const snapshot = { ...stream.stats };
    const origin1 = await stats(origin, run);
    stream.stop();
    await sleep(1_000);
    const released = (await stats(origin, run)).active === 0;
    // What the stream read: 128 kbps for the played seconds plus the 4 s queue and two reads of
    // slack. The origin's own count also includes loopback socket buffers (megabytes, outside the
    // PRD's caps), so it only has to stay far below an hour-long file.
    const expectedBytes = ((seconds + 4) * 128_000) / 8 + 256 * 1024;
    const transportAllowance = 12 * 1024 * 1024;
    const boundedOk =
      !this.#exited &&
      released &&
      stream.state === "stopped" &&
      snapshot.peakEncodedBytes <= 512 * 1024 &&
      snapshot.peakBufferedSeconds <= 4 &&
      snapshot.bytesRead <= expectedBytes &&
      origin1.bytesSent <= expectedBytes + transportAllowance &&
      heardTones(origin1.readings).length >= seconds / 2;
    const result = {
      boundedOk,
      bytesRead: snapshot.bytesRead,
      bytesSent: origin1.bytesSent,
      framesOut: snapshot.framesOut,
      peakBufferedSeconds: Number(snapshot.peakBufferedSeconds.toFixed(3)),
      peakEncodedBytes: snapshot.peakEncodedBytes,
      peakLiveBytes: snapshot.peakLiveBytes,
    };
    console.info(
      `TN_AUDIO_STREAM_BOUNDED:${JSON.stringify({ ...result, expectedBytes, song: config.get("song") })}`,
    );
    ctx.state.set({ ...result, phase: "done" });
  }
}

export function streamProofGame(canvas?: HTMLCanvasElement) {
  return defineGame<IStreamProofState>({
    ...(canvas === undefined ? {} : { canvas, inputTarget: canvas }),
    plugins: __TN_PLAYTEST_ENABLED__ ? [playtest()] : [],
    renderer: { toneMapping: "none" },
    scenes: { proof: StreamProof },
    start: "proof",
  });
}
