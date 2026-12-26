// Bundle this entry with esbuild for the desktop player and Chromium. A silent
// buffer exercises real scheduling and voice stealing without emitting sound.
import { PerspectiveCamera } from "three";
import { InputMap } from "../../core/src/input.js";
import { AudioBus, audioRuntimeSnapshot } from "../../core/src/audio.js";

async function replay() {
  const input = new InputMap({ tap: { keys: ["KeyK"] } }, window, window, () => []);
  const bus = new AudioBus({ camera: new PerspectiveCamera(), maxVoices: 2 });
  const context = bus.listener.context;
  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  let submissionMs = 0;
  const starts = [];
  const stops = [];
  const original = context.createBufferSource;
  const own = Object.hasOwn(context, "createBufferSource");
  context.createBufferSource = () => {
    const source = original.call(context);
    for (const [method, times] of [
      ["start", starts],
      ["stop", stops],
    ]) {
      const submit = source[method].bind(source);
      source[method] = (...args) => {
        const start = performance.now();
        const result = submit(...args);
        submissionMs += performance.now() - start;
        times.push(args[0] ?? 0);
        return result;
      };
    }
    return source;
  };
  const emit = (type, fields) => window.dispatchEvent(Object.assign(new Event(type), fields));
  const key = { code: "KeyK" };
  const pointer = { pointerId: 7, clientX: 20, clientY: 30, buttons: 1 };
  let callbacks = 0;
  let callbackMs = 0;
  const once = () => {
    const start = performance.now();
    window.removeEventListener("keydown", once);
    callbacks++;
    callbackMs += performance.now() - start;
  };
  try {
    await bus.unlock();
    const actions = [];
    const tick = () => {
      input.tick();
      if (input.justPressed("tap")) actions.push("pressed");
      if (input.justReleased("tap")) actions.push("released");
    };
    const frame = performance.now();
    window.addEventListener("keydown", once);
    emit("keydown", key);
    emit("keydown", { ...key, repeat: true });
    emit("keyup", key);
    emit("pointerdown", pointer);
    for (let i = 0; i < 16; i++) emit("pointermove", { ...pointer, clientX: 20 + i });
    emit("pointerup", { ...pointer, buttons: 0 });
    tick();
    const edges = input.raw.pointerEdges
      .get(7)
      ?.map((e) => e.type)
      .join(",");
    if (!input.justPressed("tap") || input.pressed("tap") || edges !== "down,up" || callbacks !== 1)
      throw Error(
        `input burst mismatch ${JSON.stringify({ edges, callbacks, tap: input.justPressed("tap") })}`,
      );
    tick();
    if (!input.justReleased("tap") || input.raw.pointerEdges.size) throw Error("release mismatch");
    emit("keydown", key);
    emit("blur", {});
    tick();
    if (input.pressed("tap") || actions.join(",") !== "pressed,released")
      throw Error("blur mismatch");
    const audioStart = performance.now();
    const first = bus.play(buffer, { cue: "first" });
    bus.play(buffer, { cue: "second", fade: 0.01 });
    bus.play(buffer, { cue: "third" });
    if (first.isPlaying || bus.voices !== 2) throw Error("voice ceiling mismatch");
    bus.pause();
    bus.resume();
    bus.stop();
    const end = performance.now();
    const cues = audioRuntimeSnapshot().recentCues.slice(-3);
    if (bus.voices || cues.map((c) => c.cue).join(",") !== "first,second,third")
      throw Error("cue mismatch");
    // The stolen source gets both a scheduled fade stop and a teardown stop.
    if (
      starts.length !== 5 ||
      stops.length !== 6 ||
      !starts.every(Number.isFinite) ||
      !stops.every(Number.isFinite)
    )
      throw Error(`device submission mismatch ${JSON.stringify({ starts, stops })}`);
    return {
      actions,
      edges,
      callbacks,
      callbackMs,
      inputMs: audioStart - frame - callbackMs,
      audioMs: end - audioStart - submissionMs,
      submissionMs,
      starts,
      stops,
      frameMs: end - frame,
      cues,
    };
  } finally {
    if (own) context.createBufferSource = original;
    else Reflect.deleteProperty(context, "createBufferSource");
    window.removeEventListener("keydown", once);
    input.dispose();
    bus.dispose();
  }
}

globalThis.platformReplay = replay();
if (typeof process !== "undefined" && process.exit) {
  globalThis.platformReplay.then(
    (result) => {
      console.log(`TN_PLATFORM_REPLAY:${JSON.stringify(result)}`);
      setTimeout(() => process.exit(0), 0);
    },
    (error) => {
      console.error(String(error), error.stack);
      setTimeout(() => process.exit(1), 0);
    },
  );
}
