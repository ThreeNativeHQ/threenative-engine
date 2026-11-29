import { useUiState } from "@threenative/ui";
import type { GameState } from "../state.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

export function Hud() {
  const hp = useField("hp");
  const maxHp = useField("maxHp") ?? 1;
  const floor = useField("floor") ?? 1;
  const bestFloor = useField("bestFloor") ?? 1;
  const turn = useField("turn") ?? 0;
  const herbs = useField("herbs") ?? 0;
  const blades = useField("blades") ?? 0;
  const charms = useField("charms") ?? 0;
  const attack = useField("attack") ?? 0;
  const kills = useField("kills") ?? 0;
  const runs = useField("runs") ?? 0;
  const message = useField("message") ?? "";
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (hp === undefined) return null;
  return (
    <>
      <section
        id="run-hud"
        className="pointer-events-none absolute left-6 top-5 w-80 text-[10px] uppercase tracking-[0.16em]"
      >
        <div className="rounded bg-black/70 p-3">
          <div className="flex justify-between text-dim">
            <span>floor</span>
            <span className="tabular-nums text-text">
              {floor} <span className="text-dim">best {bestFloor}</span>
            </span>
          </div>
          <div className="mt-2 flex justify-between text-dim">
            <span>health</span>
            <span className="tabular-nums text-text">
              {hp} / {maxHp}
            </span>
          </div>
          <div className="mt-1 h-2 bg-panel">
            <div
              className={`h-2 ${hp > maxHp * 0.3 ? "bg-red" : "bg-amber"}`}
              style={{ width: `${Math.round((hp / maxHp) * 100)}%` }}
            />
          </div>
          <div className="mt-2 flex justify-between text-dim">
            <span>
              herb <span className="text-text">{herbs}</span>
            </span>
            <span>
              blade <span className="text-text">{blades}</span>
            </span>
            <span>
              charm <span className="text-text">{charms}</span>
            </span>
            <span>
              atk <span className="text-text">{attack}</span>
            </span>
          </div>
          <div className="mt-1 flex justify-between text-dim">
            <span>turn {turn}</span>
            <span>kills {kills}</span>
            <span>run {runs + 1}</span>
          </div>
        </div>
      </section>
      {message !== "" && (
        <div
          id="run-message"
          className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 rounded bg-black/60 px-4 py-1 text-sm uppercase tracking-[0.3em] text-amber"
        >
          {message}
        </div>
      )}
    </>
  );
}
