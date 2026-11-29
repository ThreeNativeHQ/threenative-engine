import { useUiState } from "@threenative/ui";
import type { GameState } from "../state.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

/** The game hour as a clock face, 7:00 to 19:00. */
function clockText(hour: number): string {
  const whole = Math.floor(hour);
  const minutes = Math.floor((hour - whole) * 60);
  return `${whole}:${String(minutes).padStart(2, "0")}`;
}

export function Hud() {
  const hour = useField("hour");
  const countdown = useField("countdown") ?? -1;
  const squad = useField("squad") ?? 0;
  const field = useField("field") ?? 0;
  const idle = useField("idle") ?? 0;
  const eaten = useField("eaten") ?? 0;
  const objectives = useField("objectives") ?? 0;
  const objectivesTotal = useField("objectivesTotal") ?? 0;
  const cargo = useField("cargo") ?? [];
  const prompt = useField("prompt") ?? "";
  const message = useField("message") ?? "";
  const result = useField("phase");
  const saved = useField("saved") ?? 0;
  const stranded = useField("stranded") ?? 0;
  const delivered = useField("delivered") ?? 0;
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (hour === undefined || result === undefined) return null;
  // The sun's progress across the day, 7 to 19.
  const day = Math.max(0, Math.min(1, (hour - 7) / 12));
  return (
    <>
      <section
        id="squad-hud"
        className="pointer-events-none absolute left-6 top-5 w-72 text-[10px] uppercase tracking-[0.16em]"
      >
        <div className="rounded bg-black/70 p-3">
          <div className="flex justify-between text-dim">
            <span>day</span>
            <span id="day-clock" className="tabular-nums text-text">
              {clockText(hour)}
            </span>
          </div>
          <div className="mt-1 h-2 w-full bg-panel">
            <div
              className={`h-2 ${hour < 16 ? "bg-amber" : "bg-red"}`}
              style={{ width: `${day * 100}%` }}
            />
          </div>
          <div className="mt-3 flex justify-between text-dim">
            <span>
              squad <span className="text-text tabular-nums">{squad}</span>
            </span>
            <span>
              field <span className="tabular-nums">{field}</span>
            </span>
            <span>
              idle <span className="tabular-nums">{idle}</span>
            </span>
          </div>
          <div className="mt-1 flex justify-between text-dim">
            <span>
              home {objectives}/{objectivesTotal}
            </span>
            <span>eaten {eaten}</span>
          </div>
          <ul className="mt-2 space-y-0.5 text-dim">
            {cargo
              .filter((row) => row.delivered === 0)
              .map((row) => (
                <li key={row.id} className="flex justify-between">
                  <span>{row.id}</span>
                  <span className={`tabular-nums ${row.carriers >= row.min ? "text-amber" : ""}`}>
                    {row.carriers} / {row.min}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      </section>
      {countdown >= 0 && (
        <div
          id="sunset-countdown"
          className="pointer-events-none absolute right-8 top-6 text-4xl tabular-nums text-red"
        >
          {countdown}
        </div>
      )}
      {prompt !== "" && (
        <div
          id="squad-prompt"
          className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 rounded bg-black/70 px-4 py-2 text-xs uppercase tracking-[0.24em] text-text"
        >
          {prompt}
        </div>
      )}
      {message !== "" && (
        <div
          id="squad-message"
          className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 text-sm uppercase tracking-[0.3em] text-amber"
        >
          {message}
        </div>
      )}
      {result !== "playing" && (
        <div
          id="day-result"
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border bg-black/80 px-8 py-5 text-center text-xl tracking-[0.4em] ${result === "won" ? "border-amber text-amber" : "border-red text-red"}`}
        >
          {result === "won" ? "every load home" : "sunset"}
          <div className="mt-2 text-[10px] tracking-[0.2em] text-dim">
            delivered {delivered} / safe {result === "won" ? field : saved} / left {stranded} /
            eaten {eaten}
          </div>
        </div>
      )}
    </>
  );
}
