import { useUiState } from "@threenative/ui";
import type { FighterState, GameState } from "../state.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

const LIFE_MAX = 100;
const WINS_TO_TAKE_MATCH = 2;

/** A life bar that drains toward the centre of the screen, with the round wins under it. */
function LifeBar({
  id,
  name,
  fighter,
  mirrored,
}: { id: string; name: string; fighter: FighterState; mirrored: boolean }) {
  const life = Math.max(0, Math.min(1, fighter.life / LIFE_MAX));
  const low = life <= 0.25;
  return (
    <section id={id} className="w-[38%]">
      <div
        className={`flex items-baseline justify-between text-[11px] uppercase tracking-[0.24em] text-dim ${mirrored ? "flex-row-reverse" : ""}`}
      >
        <span>{name}</span>
        {fighter.combo > 1 && <span className="text-amber">{fighter.combo} hits</span>}
      </div>
      <div
        className={`mt-1 h-5 w-full border border-text/40 bg-black/70 ${mirrored ? "flex justify-start" : "flex justify-end"}`}
      >
        <div
          id={`${id}-life`}
          className={`h-full ${low ? "bg-red" : "bg-amber"}`}
          style={{ width: `${Math.round(life * 100)}%` }}
        />
      </div>
      <div className={`mt-1 flex gap-1.5 ${mirrored ? "justify-start" : "justify-end"}`}>
        {Array.from({ length: WINS_TO_TAKE_MATCH }, (_, win) => (
          <span
            key={`${id}-win-${win + 1}`}
            className={`inline-block h-3 w-3 rotate-45 border border-text/60 ${win < fighter.wins ? "bg-cyan" : "bg-black/60"}`}
          />
        ))}
      </div>
    </section>
  );
}

export function Hud() {
  const p1 = useField("p1");
  const cpu = useField("cpu");
  const result = useField("phase");
  const message = useField("message") ?? "";
  const clock = useField("clock") ?? 0;
  const round = useField("round") ?? 1;
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (p1 === undefined || cpu === undefined || result === undefined) return null;
  return (
    <>
      <div className="pointer-events-none absolute left-6 right-6 top-5 flex items-start justify-between">
        <LifeBar fighter={p1} id="p1-bar" mirrored={false} name="you" />
        <div className="flex flex-col items-center">
          <div
            id="round-clock"
            className="rounded bg-black/70 px-4 text-4xl font-bold tabular-nums text-text"
          >
            {clock}
          </div>
          <div className="mt-1 rounded bg-black/70 px-2 py-0.5 text-[10px] uppercase tracking-[0.24em] text-dim">
            round {round}
          </div>
        </div>
        <LifeBar fighter={cpu} id="cpu-bar" mirrored name="cpu" />
      </div>
      <div className="pointer-events-none absolute bottom-5 right-6 rounded bg-black/70 px-3 py-1 text-right text-[10px] uppercase leading-5 tracking-[0.2em] text-dim">
        D toward · A guard · S crouch · Q E sidestep
        <br />J high · K mid · L low · I launcher · R restart
      </div>
      {message !== "" && result === "playing" && (
        <div
          id="fight-message"
          className="pointer-events-none absolute left-1/2 top-32 -translate-x-1/2 rounded bg-black/70 px-6 py-1 text-4xl uppercase tracking-[0.4em] text-amber"
        >
          {message}
        </div>
      )}
      {result !== "playing" && (
        <div
          id="match-result"
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border bg-black/80 px-10 py-6 text-center text-3xl tracking-[0.4em] ${result === "won" ? "border-amber text-amber" : "border-red text-red"}`}
        >
          {result === "won" ? "you win" : "you lose"}
          <div className="mt-3 text-[11px] tracking-[0.2em] text-dim">
            rounds {p1.wins} - {cpu.wins} / press r for a rematch
          </div>
        </div>
      )}
    </>
  );
}
