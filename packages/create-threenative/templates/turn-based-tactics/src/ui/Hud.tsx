import { useUiState } from "@threenative/ui";
import type { GameState, UnitCard } from "../state.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

/** Time units the pool starts a turn with (`rules.ts`), the scale of every bar. */
const POOL = 39;

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  return (
    <div className="h-1.5 w-full bg-panel">
      <div
        className={`h-1.5 ${tone}`}
        style={{ width: `${Math.max(0, Math.min(100, (value / max) * 100))}%` }}
      />
    </div>
  );
}

function Card({ unit }: { unit: UnitCard }) {
  return (
    <div
      className={`mb-2 w-60 border bg-black/70 p-2 ${unit.selected === 1 ? "border-amber" : "border-line"} ${unit.alive === 1 ? "" : "opacity-40"}`}
      data-unit={unit.id}
    >
      <div className="flex justify-between">
        <span className={unit.selected === 1 ? "text-amber" : "text-text"}>{unit.name}</span>
        <span className="text-dim">
          {unit.stance}
          {unit.overwatch === 1 ? " / overwatch" : ""}
        </span>
      </div>
      <div className="mt-1 flex justify-between text-dim">
        <span>time units</span>
        <span className="tabular-nums">{unit.tu}</span>
      </div>
      <Bar value={unit.tu} max={POOL} tone="bg-cyan" />
      <div className="mt-1 flex justify-between text-dim">
        <span>health</span>
        <span className="tabular-nums">{unit.hp}</span>
      </div>
      <Bar value={unit.hp} max={100} tone={unit.hp > 30 ? "bg-amber" : "bg-red"} />
    </div>
  );
}

export function Hud() {
  const turn = useField("turn");
  const round = useField("round") ?? 1;
  const squad = useField("squad") ?? [];
  const phase = useField("phase");
  const pathCost = useField("pathCost") ?? -1;
  const affordable = useField("pathAffordable") ?? 0;
  const aimTarget = useField("aimTarget") ?? "";
  const aimExposure = useField("aimExposure") ?? 0;
  const aimHitChance = useField("aimHitChance") ?? -1;
  const prompt = useField("prompt") ?? "";
  const message = useField("message") ?? "";
  const hostiles = useField("hostilesVisible") ?? 0;
  const shots = useField("shots") ?? 0;
  const kills = useField("kills") ?? 0;
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (turn === undefined || phase === undefined) return null;
  return (
    <>
      <section className="pointer-events-none absolute left-6 top-5 text-[10px] uppercase tracking-[0.16em]">
        <div
          id="turn-banner"
          className={`mb-3 inline-block border bg-black/70 px-3 py-1 text-sm tracking-[0.3em] ${turn === "squad" ? "border-cyan text-cyan" : "border-red text-red"}`}
        >
          {turn === "squad" ? "your turn" : "enemy turn"}
          <span className="ml-3 text-dim tabular-nums">round {round}</span>
        </div>
        {squad.map((unit) => (
          <Card key={unit.id} unit={unit} />
        ))}
      </section>
      <section className="pointer-events-none absolute right-6 top-5 w-56 bg-black/70 p-3 text-[10px] uppercase tracking-[0.16em]">
        <div className="flex justify-between text-dim">
          <span>move</span>
          <span id="path-cost" className={affordable === 1 ? "text-text" : "text-red"}>
            {pathCost < 0 ? "no path" : `${pathCost} tu`}
          </span>
        </div>
        <div className="mt-1 flex justify-between text-dim">
          <span>target</span>
          <span className="text-text">{aimTarget === "" ? "none" : aimTarget}</span>
        </div>
        <div className="mt-1 flex justify-between text-dim">
          <span>exposed</span>
          <span id="aim-exposure" className="tabular-nums text-text">
            {aimTarget === "" ? "-" : `${Math.round(aimExposure * 100)}%`}
          </span>
        </div>
        <div className="mt-1 flex justify-between text-dim">
          <span>hit chance</span>
          <span id="aim-hit" className="tabular-nums text-text">
            {aimHitChance < 0 ? "-" : `${Math.round(aimHitChance * 100)}%`}
          </span>
        </div>
        <div className="mt-2 flex justify-between text-dim">
          <span>enemies seen {hostiles}</span>
          <span>
            shots {shots} / kills {kills}
          </span>
        </div>
      </section>
      {prompt !== "" && (
        <div className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded bg-black/70 px-4 py-2 text-[10px] uppercase tracking-[0.2em] text-text">
          {prompt}
        </div>
      )}
      {message !== "" && (
        <div className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 text-sm uppercase tracking-[0.3em] text-amber">
          {message}
        </div>
      )}
      {phase !== "playing" && (
        <div
          id="mission-result"
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border bg-black/80 px-8 py-5 text-center text-xl tracking-[0.4em] ${phase === "won" ? "border-amber text-amber" : "border-red text-red"}`}
        >
          {phase === "won" ? "mission complete" : "mission failed"}
          <div className="mt-2 text-[10px] tracking-[0.2em] text-dim">
            round {round} / shots {shots} / kills {kills}
          </div>
        </div>
      )}
    </>
  );
}
