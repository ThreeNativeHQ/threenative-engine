import { useUiState } from "@threenative/ui";
import type { GameState } from "../state.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

export function Hud() {
  const health = useField("health") ?? 0;
  const lives = useField("lives") ?? 0;
  const shards = useField("shards") ?? 0;
  const shardsTotal = useField("shardsTotal") ?? 0;
  const gravity = useField("gravity") ?? "";
  const prompt = useField("prompt") ?? "";
  const message = useField("message") ?? "";
  const result = useField("phase");
  const time = useField("time") ?? 0;
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (result === undefined) return null;
  return (
    <>
      <section
        id="planet-hud"
        className="pointer-events-none absolute left-6 top-5 w-64 rounded bg-black/70 p-3 text-[10px] uppercase tracking-[0.16em] text-dim"
      >
        <div className="flex justify-between">
          <span>health</span>
          <span>lives {lives}</span>
        </div>
        <div className="mt-1 flex gap-1">
          {[0, 1, 2].map((slot) => (
            <div
              key={`health-${slot}`}
              className={`h-2 flex-1 ${slot < health ? "bg-cyan" : "bg-panel"}`}
            />
          ))}
        </div>
        <div className="mt-2 flex justify-between">
          <span className="text-amber">
            shards {shards}/{shardsTotal}
          </span>
          <span>{gravity === "" ? "no gravity" : `gravity ${gravity}`}</span>
        </div>
      </section>
      {prompt !== "" && (
        <div
          id="planet-prompt"
          className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 rounded bg-black/70 px-4 py-2 text-xs uppercase tracking-[0.24em] text-text"
        >
          {prompt}
        </div>
      )}
      {message !== "" && (
        <div
          id="planet-message"
          className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 text-sm uppercase tracking-[0.3em] text-amber"
        >
          {message}
        </div>
      )}
      {result !== "playing" && (
        <div
          id="run-result"
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border bg-black/80 px-8 py-5 text-center text-xl tracking-[0.4em] ${result === "won" ? "border-amber text-amber" : "border-red text-red"}`}
        >
          {result === "won" ? "all shards home" : "out of lives"}
          <div className="mt-2 text-[10px] tracking-[0.2em] text-dim">
            shards {shards}/{shardsTotal} / {time.toFixed(0)} s
          </div>
        </div>
      )}
    </>
  );
}
