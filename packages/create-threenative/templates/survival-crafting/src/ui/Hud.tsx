import { useUiState } from "@threenative/ui";
import type { GameState } from "../state.js";
import { HOTBAR_SLOTS, MAIN_SLOTS, WEAR_RANGE } from "../systems/inventory.js";

/** One field of the published state; each read re-renders only when its own value changes. */
function useField<K extends keyof GameState>(key: K): GameState[K] | undefined {
  return useUiState<GameState, GameState[K]>((state) => state[key]);
}

const MAX_BREATH = 10;

/** A pack slot from the published string: `name:count`, or `name:1:wear` for a tool. */
function parseSlot(text: string): { name: string; count: number; wear: number } | undefined {
  if (text === "") return undefined;
  const [name = "", count = "0", wear = "0"] = text.split(":");
  return { count: Number(count), name, wear: Number(wear) };
}

function clockLabel(clock: number): string {
  const hours = (clock / 24000) * 24;
  const h = Math.floor(hours);
  const m = Math.floor((hours - h) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function Slot({ text, selected }: { text: string; selected: boolean }) {
  const slot = parseSlot(text);
  const tool = slot !== undefined && slot.wear > 0;
  return (
    <div
      className={`flex h-14 w-14 flex-col justify-between border p-1 text-[9px] uppercase ${
        selected ? "border-amber bg-black/80" : "border-line bg-black/60"
      }`}
    >
      <span className="truncate text-text">{slot?.name ?? ""}</span>
      <span className="flex justify-between text-dim">
        <span>{slot !== undefined && slot.count > 1 ? slot.count : ""}</span>
        <span>{tool ? `${Math.round(100 - (slot.wear / WEAR_RANGE) * 100)}%` : ""}</span>
      </span>
    </div>
  );
}

export function Hud() {
  const health = useField("health");
  const maxHealth = useField("maxHealth") ?? 20;
  const breath = useField("breath") ?? MAX_BREATH;
  const pack = useField("pack") ?? "";
  const slot = useField("slot") ?? 0;
  const craftOpen = useField("craftOpen") ?? 0;
  const grid = useField("grid") ?? ",,,,,,,,";
  const cursor = useField("gridCursor") ?? 0;
  const craftResult = useField("craftResult") ?? "";
  const clock = useField("clock") ?? 0;
  const day = useField("day") ?? 1;
  const night = useField("night") ?? 0;
  const hostiles = useField("hostiles") ?? 0;
  const digProgress = useField("digProgress") ?? 0;
  const prompt = useField("prompt") ?? "";
  const message = useField("message") ?? "";
  const result = useField("phase");
  const runTime = useField("runTime") ?? 0;
  const deaths = useField("deaths") ?? 0;
  // Nothing to draw until the game publishes its first snapshot, a few milliseconds in.
  if (health === undefined || result === undefined) return null;
  const slots = pack.split(",");
  const page = Math.floor(slot / HOTBAR_SLOTS);
  const firstSlot = page * HOTBAR_SLOTS;
  const cells = grid.split(",");
  return (
    <>
      <section
        id="vitals"
        className="pointer-events-none absolute left-6 top-5 w-72 text-[10px] uppercase tracking-[0.16em]"
      >
        <div className="rounded bg-black/70 p-3">
          <div className="flex justify-between text-dim">
            <span>health</span>
            <span className="tabular-nums text-text">
              {Math.ceil(health)} / {maxHealth}
            </span>
          </div>
          <div className="mt-1 h-2 bg-panel">
            <div
              className={`h-2 ${health > 6 ? "bg-red" : "bg-amber"}`}
              style={{ width: `${Math.round((health / maxHealth) * 100)}%` }}
            />
          </div>
          {breath < MAX_BREATH && (
            <div className="mt-2 flex gap-1" id="breath">
              {Array.from({ length: MAX_BREATH }, (_, point) => (
                <div
                  key={`breath-${point + 1}`}
                  className={`h-2 flex-1 rounded-full ${point < breath ? "bg-cyan" : "bg-panel"}`}
                />
              ))}
            </div>
          )}
          <div className="mt-2 flex justify-between text-dim">
            <span>
              day {day}{" "}
              <span className={night === 1 ? "text-amber" : "text-text"}>{clockLabel(clock)}</span>
            </span>
            <span>{night === 1 ? `night, ${hostiles} about` : "day"}</span>
          </div>
          <div className="mt-1 flex justify-between text-dim">
            <span>deaths {deaths}</span>
          </div>
        </div>
      </section>
      <section
        id="hotbar"
        className="pointer-events-none absolute bottom-6 left-1/2 flex -translate-x-1/2 gap-1"
      >
        {page > 0 && (
          <span className="absolute -top-5 left-0 rounded bg-black/70 px-2 text-[10px] text-text">
            Pack {page + 1} / {MAIN_SLOTS / HOTBAR_SLOTS}
          </span>
        )}
        {Array.from({ length: HOTBAR_SLOTS }, (_, offset) => {
          const index = firstSlot + offset;
          return (
            <Slot key={`slot-${index + 1}`} text={slots[index] ?? ""} selected={index === slot} />
          );
        })}
      </section>
      {digProgress > 0 && (
        <div className="pointer-events-none absolute bottom-28 left-1/2 h-1 w-40 -translate-x-1/2 bg-panel">
          <div className="h-1 bg-amber" style={{ width: `${Math.round(digProgress * 100)}%` }} />
        </div>
      )}
      {craftOpen === 1 && (
        <section
          id="craft"
          className="pointer-events-none absolute right-6 top-5 rounded bg-black/80 p-3 text-[10px] uppercase tracking-[0.16em]"
        >
          <div className="text-dim">recipe grid</div>
          <div className="mt-2 grid grid-cols-3 gap-1">
            {cells.slice(0, 9).map((name, index) => (
              <div
                key={`cell-${index + 1}`}
                className={`flex h-12 w-12 items-center justify-center border text-center text-[9px] ${
                  index === cursor ? "border-amber" : "border-line"
                }`}
              >
                {name}
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between">
            <span className="text-dim">makes</span>
            <span className="text-text">
              {craftResult === "" ? "nothing" : craftResult.replace(":", " x")}
            </span>
          </div>
          <div className="mt-2 text-dim">arrows move, E put or take, Enter make, C close</div>
        </section>
      )}
      {prompt !== "" && (
        <div
          id="prompt"
          className="pointer-events-none absolute bottom-32 left-1/2 -translate-x-1/2 rounded bg-black/70 px-4 py-2 text-xs uppercase tracking-[0.24em] text-text"
        >
          {prompt}
        </div>
      )}
      {message !== "" && (
        <div
          id="message"
          className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 rounded bg-black/60 px-4 py-1 text-sm uppercase tracking-[0.3em] text-amber"
        >
          {message}
        </div>
      )}
      {result === "won" && (
        <div
          id="result"
          className="pointer-events-none absolute left-1/2 top-1/3 -translate-x-1/2 border border-amber bg-black/80 px-8 py-4 text-center text-lg tracking-[0.4em] text-amber"
        >
          ore found
          <div className="mt-2 text-[10px] tracking-[0.2em] text-dim">
            {runTime.toFixed(0)} s / deaths {deaths}
          </div>
        </div>
      )}
    </>
  );
}
