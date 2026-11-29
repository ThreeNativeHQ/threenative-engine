import { useUiState } from "@threenative/ui";
import type { GameState } from "../state.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

/** A portal slot's chip: filled in its colour once placed, an outline while empty. */
function PortalChip({ placed, colour, label }: { placed: boolean; colour: string; label: string }) {
  return (
    <span
      className="inline-flex items-center gap-2"
      style={{ color: placed ? colour : "var(--color-dim)" }}
    >
      <span
        className="inline-block h-4 w-2.5 rounded-full border-2"
        style={{ backgroundColor: placed ? colour : "transparent", borderColor: colour }}
      />
      {label}
    </span>
  );
}

export function Hud() {
  const phase = useField("phase");
  const portal1 = useField("portal1") === 1;
  const portal2 = useField("portal2") === 1;
  const carrying = useField("carrying") === 1;
  const pressed = useField("buttonPressed") === 1;
  const door = useField("doorOpen") ?? 0;
  const resets = useField("resets") ?? 0;
  const prompt = useField("prompt") ?? "";
  const message = useField("message") ?? "";
  const time = useField("time") ?? 0;
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (phase === undefined) return null;
  return (
    <>
      <section
        id="chamber-hud"
        className="pointer-events-none absolute left-6 top-5 w-64 rounded bg-black/70 p-3 text-[10px] uppercase tracking-[0.16em] text-text"
      >
        <div className="flex justify-between">
          <PortalChip placed={portal1} colour="#2a8cf0" label="portal 1" />
          <PortalChip placed={portal2} colour="#f08a24" label="portal 2" />
        </div>
        <div className="mt-2 flex justify-between text-dim">
          <span>cube {carrying ? "carried" : "down"}</span>
          <span>button {pressed ? "held" : "up"}</span>
        </div>
        <div className="mt-2 text-dim">
          exit door
          <span className="ml-2 inline-block h-1.5 w-28 bg-panel align-middle">
            <span
              className="block h-1.5 bg-amber"
              style={{ width: `${Math.round(door * 100)}%` }}
            />
          </span>
        </div>
        <div className="mt-2 text-dim">falls {resets}</div>
      </section>
      {/* The crosshair: the centre of the screen is where a portal shot goes. */}
      {phase !== "won" && (
        <div
          id="crosshair"
          className="pointer-events-none absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-text"
        />
      )}
      {prompt !== "" && (
        <div
          id="chamber-prompt"
          className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 rounded bg-black/70 px-4 py-2 text-xs uppercase tracking-[0.24em] text-text"
        >
          {prompt}
        </div>
      )}
      {message !== "" && (
        <div
          id="chamber-message"
          className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 rounded bg-black/70 px-4 py-1 text-sm uppercase tracking-[0.3em] text-amber"
        >
          {message}
        </div>
      )}
      {phase === "won" && (
        <div
          id="chamber-result"
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border border-amber bg-black/80 px-8 py-5 text-center text-xl tracking-[0.4em] text-amber"
        >
          chamber solved
          <div className="mt-2 text-[10px] tracking-[0.2em] text-dim">
            falls {resets} / {time.toFixed(0)} s / R restart
          </div>
        </div>
      )}
    </>
  );
}
