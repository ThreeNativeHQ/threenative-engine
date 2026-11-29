import { useUiState } from "@threenative/ui";
import type { GameState } from "../state.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

/** Health per level, the width of one bar segment. */
const LEVEL = 100;

export function Hud() {
  const health = useField("health");
  const maxHealth = useField("maxHealth") ?? LEVEL;
  const glide = useField("glide");
  const gateOpen = useField("gateOpen");
  const savePoint = useField("savePoint") ?? "";
  const deaths = useField("deaths") ?? 0;
  const prompt = useField("prompt") ?? "";
  const message = useField("message") ?? "";
  const result = useField("phase");
  const runTime = useField("runTime") ?? 0;
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (health === undefined || result === undefined) return null;
  const levels = Math.max(1, Math.round(maxHealth / LEVEL));
  return (
    <>
      <section
        id="map-hud"
        className="pointer-events-none absolute left-6 top-5 w-80 text-[10px] uppercase tracking-[0.16em]"
      >
        <div className="rounded bg-black/70 p-3">
          <div className="flex justify-between text-dim">
            <span>health</span>
            <span className="tabular-nums text-text">
              {Math.ceil(health)} / {maxHealth}
            </span>
          </div>
          <div className="mt-1 flex gap-1">
            {Array.from({ length: levels }, (_, level) => {
              const fill = Math.max(0, Math.min(1, (health - level * LEVEL) / LEVEL));
              return (
                <div key={`level-${level + 1}`} className="h-2 flex-1 bg-panel">
                  <div
                    className={`h-2 ${health > 30 ? "bg-red" : "bg-amber"}`}
                    style={{ width: `${Math.round(fill * 100)}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between text-dim">
            <span>
              ability{" "}
              <span className={glide === 1 ? "text-cyan" : ""}>
                {glide === 1 ? "glide" : "none"}
              </span>
            </span>
            <span>gate {gateOpen === 1 ? "open" : "shut"}</span>
          </div>
          <div className="mt-1 flex justify-between text-dim">
            <span>save {savePoint}</span>
            <span>deaths {deaths}</span>
          </div>
        </div>
      </section>
      {prompt !== "" && (
        <div
          id="map-prompt"
          className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 rounded bg-black/70 px-4 py-2 text-xs uppercase tracking-[0.24em] text-text"
        >
          {prompt}
        </div>
      )}
      {message !== "" && (
        <div
          id="map-message"
          className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 rounded bg-black/60 px-4 py-1 text-sm uppercase tracking-[0.3em] text-amber"
        >
          {message}
        </div>
      )}
      {result === "won" && (
        <div
          id="map-result"
          className="pointer-events-none absolute left-1/2 top-1/3 -translate-x-1/2 border border-amber bg-black/80 px-8 py-4 text-center text-lg tracking-[0.4em] text-amber"
        >
          map complete
          <div className="mt-2 text-[10px] tracking-[0.2em] text-dim">
            {runTime.toFixed(0)} s / deaths {deaths}
          </div>
        </div>
      )}
    </>
  );
}
