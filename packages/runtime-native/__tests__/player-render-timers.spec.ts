import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { expect, it } from "vitest";

it("pumps due tasks on a frozen native render without spending ticks or delayed timers", async () => {
  const host = fileURLToPath(new URL("../src/engine/player/core-host.mjs", import.meta.url));
  const bundle = buildSync({
    entryPoints: [host],
    bundle: true,
    format: "iife",
    define: { "import.meta.env.DEV": "false" },
    write: false,
  }).outputFiles[0];
  if (!bundle) throw new Error("host bundle");
  const events: string[] = [];
  const bridge = {
    describe: () => ({ capabilities: [] }),
    sample: () => ({}),
    renderOnly: () => {
      events.push("draw");
    },
  };
  let tick: ((dt: number) => void) | undefined;
  let present: ((ms: number) => void) | undefined;
  const context = {
    __tnWallMs: () => 12928,
    TN_PLAYTEST_ENDPOINT: "test",
    __tnAudio: { updateAudio() {} },
    __tnHeldCodes: () => [],
    tn: {
      surfaceSize: () => ({ width: 1280, height: 720 }),
      onFrame(callback: (ms: number) => void) {
        present = callback;
      },
      onUpdate(update: (dt: number) => void) {
        tick = update;
      },
    },
    events,
    bridge,
  };
  runInNewContext(bundle.text, context);
  runInNewContext(
    `
    globalThis.__THREENATIVE_PLAYTEST_BRIDGE__=bridge;
    clearTimeout(setTimeout(()=>events.push("cancelled"),0));
    setTimeout(()=>{events.push("due");setTimeout(()=>events.push("next"),0);},0);
    setTimeout(()=>events.push("later"),5);
    setInterval(()=>events.push("repeat"),10);
  `,
    context,
  );
  await bridge.renderOnly();
  expect(events).toEqual(["due", "draw"]);
  await bridge.renderOnly();
  expect(events).toEqual(["due", "draw", "next", "draw"]);
  // After a renderOnly capture, the next frame must use the same monotonic origin.
  runInNewContext("requestAnimationFrame(ms => events.push(String(ms)))", context);
  present?.(8913);
  expect(events.pop()).toBe("12928");
  if (!tick) throw new Error("native tick");
  tick(0.01);
  expect(events.slice(4)).toEqual(["later", "repeat"]);
});
